const DEFAULT_CONFIG = {
  enabled: false,
  localEngineUrl: 'http://127.0.0.1:47820',
  ipcToken: '',
  controlPlaneUrl: '',
  profile: 'max_speed',
  forwardCookies: false,
  preventDuplicates: true,
  recentHandoffs: [],
  pendingHandoffs: [],
  engineConnected: false,
  lastError: '',
};

const BLOCKED_HOSTS = new Set([
  'localhost',
  'localhost.localdomain',
  'metadata.google.internal',
  'metadata',
  'instance-data',
]);

function isPrivateOrLoopbackHost(hostname) {
  const lower = (hostname || '').toLowerCase();
  if (!lower || BLOCKED_HOSTS.has(lower) || lower.endsWith('.local') || lower.endsWith('.internal')) {
    return true;
  }
  if (lower === '::1' || lower === '::' || lower === '[::1]') return true;
  const m = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(lower);
  if (!m) return false;
  const nums = m.slice(1).map(Number);
  if (nums.some((n) => n < 0 || n > 255)) return true;
  const [a, b] = nums;
  return (
    a === 0 ||
    a === 10 ||
    a === 127 ||
    (a === 169 && b === 254) ||
    (a === 172 && b >= 16 && b <= 31) ||
    (a === 192 && b === 168) ||
    (a === 100 && b >= 64 && b <= 127) ||
    a >= 224
  );
}

function isSafeDownloadUrl(raw) {
  try {
    const u = new URL(raw);
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return false;
    if (u.username || u.password) return false;
    if (isPrivateOrLoopbackHost(u.hostname)) return false;
    return true;
  } catch {
    return false;
  }
}

function isSafeLocalIpcUrl(raw) {
  try {
    const u = new URL((raw || '').trim());
    const h = u.hostname.toLowerCase();
    return (u.protocol === 'http:' || u.protocol === 'https:') && (h === '127.0.0.1' || h === 'localhost');
  } catch {
    return false;
  }
}

function redactUrlForDisplay(raw) {
  try {
    const u = new URL(raw);
    u.username = '';
    u.password = '';
    for (const key of Array.from(u.searchParams.keys())) {
      const lower = key.toLowerCase();
      if (lower.includes('token') || lower.includes('sig') || lower.includes('auth') || lower.includes('key') || lower.includes('secret')) {
        u.searchParams.set(key, '[REDACTED]');
      }
    }
    return u.toString();
  } catch {
    return '[invalid-url]';
  }
}

async function getConfig() {
  const stored = await chrome.storage.local.get(DEFAULT_CONFIG);
  return { ...DEFAULT_CONFIG, ...stored };
}

async function updateStatusBadge(connected, pendingCount, enabled) {
  try {
    if (!enabled) {
      await chrome.action.setBadgeText({ text: '' });
      return;
    }
    if (!connected && pendingCount > 0) {
      await chrome.action.setBadgeText({ text: String(pendingCount) });
      await chrome.action.setBadgeBackgroundColor({ color: '#d97706' });
      return;
    }
    await chrome.action.setBadgeText({ text: connected ? 'ON' : 'OFF' });
    await chrome.action.setBadgeBackgroundColor({ color: connected ? '#2563eb' : '#64748b' });
  } catch {
    // ignore action badge errors in tests
  }
}

async function checkEngineHealth(cfg) {
  const engineUrl = (cfg.localEngineUrl || 'http://127.0.0.1:47820').replace(/\/$/, '');
  if (!isSafeLocalIpcUrl(engineUrl)) {
    await chrome.storage.local.set({ engineConnected: false, lastError: 'Local IPC URL must target 127.0.0.1 or localhost.' });
    return false;
  }
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 1800);
    const res = await fetch(`${engineUrl}/health`, { signal: controller.signal });
    clearTimeout(timer);
    const ok = res.ok;
    await chrome.storage.local.set({
      engineConnected: ok,
      ...(ok ? { lastError: '' } : { lastError: `Local engine health returned HTTP ${res.status}` }),
    });
    return ok;
  } catch {
    await chrome.storage.local.set({
      engineConnected: false,
    });
    return false;
  }
}

async function buildAuthorizedCookieHeader(url, cfg) {
  if (!cfg.forwardCookies || !chrome.cookies) return undefined;
  try {
    const hasPerm = await chrome.permissions.contains({ permissions: ['cookies'] });
    if (!hasPerm) return undefined;
    const list = await chrome.cookies.getAll({ url });
    if (!Array.isArray(list) || list.length === 0) return undefined;
    return list.map((c) => `${c.name}=${c.value}`).join('; ');
  } catch {
    return undefined;
  }
}

async function checkDuplicateInEngine(engineUrl, ipcToken, targetUrl) {
  try {
    const res = await fetch(`${engineUrl}/jobs`, {
      headers: { Authorization: `Bearer ${ipcToken}` },
    });
    if (!res.ok) return null;
    const data = await res.json();
    const jobs = Array.isArray(data.jobs) ? data.jobs : [];
    return (
      jobs.find(
        (j) =>
          j &&
          j.url === targetUrl &&
          ['queued', 'probing', 'downloading', 'paused', 'verifying'].includes(j.status)
      ) || null
    );
  } catch {
    return null;
  }
}

async function enqueuePendingHandoff(item) {
  const cfg = await getConfig();
  const pending = Array.isArray(cfg.pendingHandoffs) ? [...cfg.pendingHandoffs] : [];
  if (!pending.some((p) => p.url === item.url)) {
    pending.push(item);
    await chrome.storage.local.set({ pendingHandoffs: pending.slice(-20) });
  }
  await updateStatusBadge(false, pending.length, cfg.enabled);
}

async function flushPendingHandoffs() {
  const cfg = await getConfig();
  const pending = Array.isArray(cfg.pendingHandoffs) ? cfg.pendingHandoffs : [];
  const alive = await checkEngineHealth(cfg);
  await updateStatusBadge(alive, pending.length, cfg.enabled);
  if (!alive || pending.length === 0 || !cfg.ipcToken) return;

  const remaining = [];
  for (const item of pending) {
    const result = await dispatchDownload(item.url, item.filename, {
      referrer: item.referrer,
      queueOnFailure: false,
    });
    if (!result.ok) {
      remaining.push(item);
    }
  }
  await chrome.storage.local.set({ pendingHandoffs: remaining });
  await updateStatusBadge(true, remaining.length, cfg.enabled);
}

async function dispatchDownload(url, rawFilename, opts = {}) {
  const cfg = await getConfig();
  if (!isSafeDownloadUrl(url)) {
    const msg = 'Blocked invalid or internal download URL.';
    await chrome.storage.local.set({ lastError: msg });
    return { ok: false, error: msg };
  }

  const engineUrl = (cfg.localEngineUrl || 'http://127.0.0.1:47820').replace(/\/$/, '');
  const now = Date.now();
  const recent = Array.isArray(cfg.recentHandoffs)
    ? cfg.recentHandoffs.filter((entry) => now - entry.ts < 8000)
    : [];

  if (cfg.preventDuplicates && recent.some((entry) => entry.url === url)) {
    return { ok: true, deduplicated: true };
  }

  if (cfg.ipcToken && isSafeLocalIpcUrl(engineUrl)) {
    try {
      if (cfg.preventDuplicates) {
        const dup = await checkDuplicateInEngine(engineUrl, cfg.ipcToken, url);
        if (dup) {
          return { ok: true, deduplicated: true };
        }
      }

      const parsed = new URL(url);
      const fallbackName = decodeURIComponent(parsed.pathname.split('/').pop() || '') || 'download.bin';
      const cookieHeader = await buildAuthorizedCookieHeader(url, cfg);
      const extraHeaders = {};
      if (cookieHeader) extraHeaders.Cookie = cookieHeader;
      if (opts.referrer && isSafeDownloadUrl(opts.referrer)) extraHeaders.Referer = opts.referrer;

      const res = await fetch(`${engineUrl}/jobs`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${cfg.ipcToken}`,
        },
        body: JSON.stringify({
          url,
          filename: (rawFilename || fallbackName).split('/').pop().split('\\').pop(),
          profile: cfg.profile || 'max_speed',
          source: 'browser_extension',
          headers: Object.keys(extraHeaders).length > 0 ? extraHeaders : undefined,
        }),
      });

      if (res.ok) {
        const nextRecent = [...recent, { url, displayUrl: redactUrlForDisplay(url), ts: now }].slice(-25);
        await chrome.storage.local.set({
          engineConnected: true,
          lastError: '',
          recentHandoffs: nextRecent,
        });
        await updateStatusBadge(true, (cfg.pendingHandoffs || []).length, cfg.enabled);
        return { ok: true };
      }

      const errData = await res.json().catch(() => ({}));
      const errMsg = errData.error || `TurboFetch Desktop rejected request (HTTP ${res.status})`;
      await chrome.storage.local.set({ lastError: errMsg });
      if (res.status === 401 || res.status === 403 || res.status === 400) {
        return { ok: false, error: errMsg };
      }
    } catch {
      await chrome.storage.local.set({
        engineConnected: false,
        lastError: 'TurboFetch Desktop is offline or unreachable on localhost IPC.',
      });
      await updateStatusBadge(false, (cfg.pendingHandoffs || []).length, cfg.enabled);
    }
  } else if (!cfg.ipcToken && !cfg.controlPlaneUrl) {
    const msg = 'Configure a Local IPC Token or Web Control Plane URL in the extension popup.';
    await chrome.storage.local.set({ lastError: msg });
    return { ok: false, error: msg };
  }

  if (cfg.controlPlaneUrl && isSafeDownloadUrl(cfg.controlPlaneUrl)) {
    const handoff = new URL(cfg.controlPlaneUrl);
    handoff.searchParams.set('capture', url);
    await chrome.tabs.create({ url: handoff.toString() });
    await chrome.storage.local.set({ lastError: '' });
    return { ok: true, viaControlPlane: true };
  }

  if (opts.queueOnFailure !== false && cfg.ipcToken) {
    await enqueuePendingHandoff({
      url,
      filename: rawFilename || '',
      referrer: opts.referrer || '',
      ts: now,
    });
  }

  return { ok: false, error: 'TurboFetch Desktop is not running; ordinary browser download preserved.' };
}

chrome.runtime.onInstalled.addListener(() => {
  chrome.contextMenus.create({
    id: 'turbofetch-download-link',
    title: 'Download with TURBOFETCH',
    contexts: ['link', 'video', 'audio'],
  });
  chrome.alarms?.create?.('turbofetch-reconnect', { periodInMinutes: 0.5 });
});

chrome.runtime.onStartup?.addListener?.(() => {
  chrome.alarms?.create?.('turbofetch-reconnect', { periodInMinutes: 0.5 });
  void flushPendingHandoffs();
});

chrome.alarms?.onAlarm?.addListener?.((alarm) => {
  if (alarm.name === 'turbofetch-reconnect') {
    void flushPendingHandoffs();
  }
});

chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
  if (msg?.type === 'turbofetch.health') {
    void getConfig().then(async (cfg) => {
      const ok = await checkEngineHealth(cfg);
      await updateStatusBadge(ok, (cfg.pendingHandoffs || []).length, cfg.enabled);
      sendResponse({ connected: ok });
    });
    return true;
  }
  if (msg?.type === 'turbofetch.flushPending') {
    void flushPendingHandoffs().then(() => sendResponse({ ok: true }));
    return true;
  }
  if (msg?.type === 'turbofetch.clearPending') {
    void chrome.storage.local.set({ pendingHandoffs: [], lastError: '' }).then(() => sendResponse({ ok: true }));
    return true;
  }
  return false;
});

chrome.contextMenus.onClicked.addListener(async (info) => {
  const targetUrl = info.linkUrl || info.srcUrl;
  if (!targetUrl || !isSafeDownloadUrl(targetUrl)) {
    await chrome.storage.local.set({ lastError: 'Selected link is not a valid public http(s) URL.' });
    return;
  }
  await dispatchDownload(targetUrl, '', { referrer: info.pageUrl, queueOnFailure: true });
});

chrome.downloads.onCreated.addListener(async (item) => {
  const cfg = await getConfig();
  if (!cfg.enabled) return;

  // Resolve redirected finalUrl when available without breaking non-HTTP or local blob downloads
  const targetUrl = item.finalUrl || item.url;
  if (!targetUrl || !isSafeDownloadUrl(targetUrl)) return;

  const result = await dispatchDownload(targetUrl, item.filename || '', {
    referrer: item.referrer || '',
    queueOnFailure: false, // Preserve normal browser download when desktop app is closed
  });

  if (result.ok) {
    try {
      await chrome.downloads.cancel(item.id);
      await chrome.downloads.erase({ id: item.id });
    } catch {
      // ignore if already finished
    }
  }
});

if (typeof globalThis !== 'undefined' && typeof module !== 'undefined' && module.exports) {
  module.exports = {
    isSafeDownloadUrl,
    isSafeLocalIpcUrl,
    redactUrlForDisplay,
    dispatchDownload,
    flushPendingHandoffs,
    checkEngineHealth,
  };
}

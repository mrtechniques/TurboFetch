const DEFAULT_CONFIG = {
  enabled: false,
  localEngineUrl: 'http://127.0.0.1:47820',
  ipcToken: '',
  controlPlaneUrl: '',
  profile: 'max_speed',
};

function isSafeHttpUrl(raw) {
  try {
    const u = new URL(raw);
    return u.protocol === 'http:' || u.protocol === 'https:';
  } catch {
    return false;
  }
}

async function getConfig() {
  const stored = await chrome.storage.local.get(DEFAULT_CONFIG);
  return { ...DEFAULT_CONFIG, ...stored };
}

chrome.runtime.onInstalled.addListener(() => {
  chrome.contextMenus.create({
    id: 'turbofetch-download-link',
    title: 'Download with TURBOFETCH',
    contexts: ['link', 'video', 'audio'],
  });
});

chrome.contextMenus.onClicked.addListener(async (info) => {
  const targetUrl = info.linkUrl || info.srcUrl;
  if (!targetUrl || !isSafeHttpUrl(targetUrl)) return;
  await dispatchDownload(targetUrl, '');
});

chrome.downloads.onCreated.addListener(async (item) => {
  const cfg = await getConfig();
  if (!cfg.enabled) return;

  const targetUrl = item.finalUrl || item.url;
  if (!targetUrl || !isSafeHttpUrl(targetUrl)) return;

  // Cancel native browser download only if interception succeeds
  const sent = await dispatchDownload(targetUrl, item.filename || '');
  if (sent) {
    try {
      await chrome.downloads.cancel(item.id);
      await chrome.downloads.erase({ id: item.id });
    } catch {
      // ignore if already finished
    }
  }
});

async function dispatchDownload(url, rawFilename) {
  const cfg = await getConfig();
  const engineUrl = (cfg.localEngineUrl || 'http://127.0.0.1:47820').replace(/\/$/, '');

  // Try direct localhost Python IPC first when configured with IPC token
  if (cfg.ipcToken && (engineUrl.startsWith('http://127.0.0.1') || engineUrl.startsWith('http://localhost'))) {
    try {
      const parsed = new URL(url);
      const fallbackName = parsed.pathname.split('/').pop() || 'download.bin';
      const res = await fetch(`${engineUrl}/jobs`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${cfg.ipcToken}`,
        },
        body: JSON.stringify({
          url,
          filename: rawFilename || fallbackName,
          destination_dir: '~/Downloads/TurboFetch',
          profile: cfg.profile || 'max_speed',
        }),
      });
      if (res.ok) return true;
    } catch {
      // Fall through to Web Control Plane ?capture= handoff
    }
  }

  if (cfg.controlPlaneUrl && isSafeHttpUrl(cfg.controlPlaneUrl)) {
    const handoff = new URL(cfg.controlPlaneUrl);
    handoff.searchParams.set('capture', url);
    await chrome.tabs.create({ url: handoff.toString() });
    return true;
  }

  return false;
}

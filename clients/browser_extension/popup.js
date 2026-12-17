const DEFAULTS = {
  enabled: false,
  localEngineUrl: 'http://127.0.0.1:47820',
  ipcToken: '',
  controlPlaneUrl: '',
  preventDuplicates: true,
  forwardCookies: false,
  pendingHandoffs: [],
  engineConnected: false,
  lastError: '',
};

async function renderState() {
  const cfg = await chrome.storage.local.get(DEFAULTS);
  document.getElementById('enabled').checked = Boolean(cfg.enabled);
  document.getElementById('preventDuplicates').checked = cfg.preventDuplicates !== false;
  document.getElementById('forwardCookies').checked = Boolean(cfg.forwardCookies);
  document.getElementById('localEngineUrl').value = cfg.localEngineUrl || DEFAULTS.localEngineUrl;
  document.getElementById('ipcToken').value = cfg.ipcToken || '';
  document.getElementById('controlPlaneUrl').value = cfg.controlPlaneUrl || '';

  const engineStatus = document.getElementById('engineStatus');
  engineStatus.textContent = cfg.engineConnected ? 'Desktop Ready' : 'Desktop Offline';
  engineStatus.className = cfg.engineConnected ? 'ok' : 'off';

  const errorBox = document.getElementById('errorBox');
  if (cfg.lastError) {
    errorBox.textContent = cfg.lastError;
    errorBox.style.display = 'block';
  } else {
    errorBox.style.display = 'none';
  }

  const pending = Array.isArray(cfg.pendingHandoffs) ? cfg.pendingHandoffs : [];
  const pendingBox = document.getElementById('pendingBox');
  if (pending.length > 0) {
    document.getElementById('pendingText').textContent = `${pending.length} queued handoff(s) waiting for Desktop reconnection.`;
    pendingBox.style.display = 'block';
  } else {
    pendingBox.style.display = 'none';
  }
}

document.addEventListener('DOMContentLoaded', async () => {
  await renderState();
  chrome.runtime.sendMessage({ type: 'turbofetch.health' }, () => {
    void renderState();
  });

  document.getElementById('forwardCookies').addEventListener('change', async (e) => {
    if (e.target.checked && chrome.permissions?.request) {
      const granted = await chrome.permissions.request({ permissions: ['cookies'] });
      if (!granted) {
        e.target.checked = false;
        const errBox = document.getElementById('errorBox');
        errBox.textContent = 'Cookie permission was denied by the browser.';
        errBox.style.display = 'block';
      }
    }
  });

  document.getElementById('save').addEventListener('click', async () => {
    await chrome.storage.local.set({
      enabled: document.getElementById('enabled').checked,
      preventDuplicates: document.getElementById('preventDuplicates').checked,
      forwardCookies: document.getElementById('forwardCookies').checked,
      localEngineUrl: document.getElementById('localEngineUrl').value.trim() || DEFAULTS.localEngineUrl,
      ipcToken: document.getElementById('ipcToken').value.trim(),
      controlPlaneUrl: document.getElementById('controlPlaneUrl').value.trim(),
      lastError: '',
    });
    chrome.runtime.sendMessage({ type: 'turbofetch.health' }, () => {
      void renderState();
    });
    const st = document.getElementById('status');
    st.textContent = 'Preferences saved.';
    setTimeout(() => {
      st.textContent = '';
    }, 2000);
  });

  document.getElementById('reconnect').addEventListener('click', () => {
    chrome.runtime.sendMessage({ type: 'turbofetch.flushPending' }, () => {
      void renderState();
    });
  });

  document.getElementById('retryPending').addEventListener('click', () => {
    chrome.runtime.sendMessage({ type: 'turbofetch.flushPending' }, () => {
      void renderState();
    });
  });

  document.getElementById('clearPending').addEventListener('click', () => {
    chrome.runtime.sendMessage({ type: 'turbofetch.clearPending' }, () => {
      void renderState();
    });
  });
});

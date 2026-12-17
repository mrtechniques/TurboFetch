const DEFAULTS = {
  enabled: false,
  localEngineUrl: 'http://127.0.0.1:47820',
  ipcToken: '',
  controlPlaneUrl: '',
};

document.addEventListener('DOMContentLoaded', async () => {
  const cfg = await chrome.storage.local.get(DEFAULTS);
  document.getElementById('enabled').checked = Boolean(cfg.enabled);
  document.getElementById('localEngineUrl').value = cfg.localEngineUrl || DEFAULTS.localEngineUrl;
  document.getElementById('ipcToken').value = cfg.ipcToken || '';
  document.getElementById('controlPlaneUrl').value = cfg.controlPlaneUrl || '';

  document.getElementById('save').addEventListener('click', async () => {
    await chrome.storage.local.set({
      enabled: document.getElementById('enabled').checked,
      localEngineUrl: document.getElementById('localEngineUrl').value.trim() || DEFAULTS.localEngineUrl,
      ipcToken: document.getElementById('ipcToken').value.trim(),
      controlPlaneUrl: document.getElementById('controlPlaneUrl').value.trim(),
    });
    const st = document.getElementById('status');
    st.textContent = 'Preferences saved.';
    setTimeout(() => {
      st.textContent = '';
    }, 2000);
  });
});

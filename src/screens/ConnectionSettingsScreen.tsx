import React, { useState } from 'react';
import { CheckCircle2, RefreshCw } from 'lucide-react';
import { apiClient } from '../services/apiClient';
import {
  checkLocalPythonEngine,
  getLocalIpcToken,
  setLocalIpcToken,
  type LocalEngineHealth,
} from '../services/localEngineClient';
import { DownloadConfigurationPanel } from '../components/downloads/DownloadConfigurationPanel';
import type { AppSettings, DownloadConfigValues } from '../types/turbofetch';

interface ConnectionSettingsScreenProps {
  settings: AppSettings;
  localEngineHealth: LocalEngineHealth;
  onUpdated: (settings: AppSettings) => void;
  onRefreshLocalEngine: (health: LocalEngineHealth) => void;
}

export function ConnectionSettingsScreen({
  settings,
  localEngineHealth,
  onUpdated,
  onRefreshLocalEngine,
}: ConnectionSettingsScreenProps) {
  const [config, setConfig] = useState<DownloadConfigValues>({
    profile: settings.default_profile,
    chunk_mode: settings.chunk_mode || 'automatic',
    requested_chunks: settings.manual_chunk_count || 8,
    chunk_size_mode: settings.chunk_size_mode || 'automatic',
    manual_chunk_size_kb: settings.manual_chunk_size_kb || 1024,
    max_concurrent_downloads: settings.max_concurrent_downloads || 3,
    max_retries: settings.max_retries ?? 5,
    connection_timeout_seconds: settings.connection_timeout_seconds ?? 15,
    speed_limit_kbps: settings.speed_limit_kbps ?? 0,
    auto_adjust_connections: Boolean(settings.auto_adjust_connections ?? 1),
  });
  const [autoRetry, setAutoRetry] = useState(Boolean(settings.auto_retry));
  const [retryDelay, setRetryDelay] = useState(settings.retry_delay_seconds);
  const [localEngineUrl, setLocalEngineUrl] = useState(settings.local_engine_url);
  const [centralServerUrl, setCentralServerUrl] = useState(settings.central_server_url);
  const [ipcToken, setIpcToken] = useState(() => getLocalIpcToken());
  const [saving, setSaving] = useState(false);
  const [testing, setTesting] = useState(false);
  const [savedNotice, setSavedNotice] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setSavedNotice(false);
    setError(null);
    setLocalIpcToken(ipcToken);
    try {
      const res = await apiClient.updateSettings({
        default_profile: config.profile,
        chunk_mode: config.chunk_mode,
        manual_chunk_count: config.requested_chunks,
        chunk_size_mode: config.chunk_size_mode,
        manual_chunk_size_kb: config.manual_chunk_size_kb,
        max_concurrent_downloads: config.max_concurrent_downloads,
        speed_limit_kbps: config.speed_limit_kbps,
        auto_retry: autoRetry,
        max_retries: config.max_retries,
        retry_delay_seconds: retryDelay,
        connection_timeout_seconds: config.connection_timeout_seconds,
        auto_adjust_connections: config.auto_adjust_connections,
        local_engine_url: localEngineUrl,
        central_server_url: centralServerUrl,
      });
      onUpdated(res.settings);
      if (localEngineHealth.reachable) {
        const headers: Record<string, string> = { 'Content-Type': 'application/json' };
        if (ipcToken.trim()) headers.Authorization = `Bearer ${ipcToken.trim()}`;
        await fetch(`${localEngineUrl.replace(/\/$/, '')}/settings`, {
          method: 'PATCH',
          headers,
          body: JSON.stringify({ max_concurrent_downloads: config.max_concurrent_downloads }),
        }).catch(() => {});
      }
      setSavedNotice(true);
      setTimeout(() => setSavedNotice(false), 2000);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save connection settings');
    } finally {
      setSaving(false);
    }
  };

  const handleTestEngine = async () => {
    setTesting(true);
    setLocalIpcToken(ipcToken);
    const health = await checkLocalPythonEngine(localEngineUrl);
    onRefreshLocalEngine(health);
    setTesting(false);
  };

  return (
    <div className="max-w-4xl space-y-6">
      <section className="bg-[var(--tf-surface)] border border-[var(--tf-border)] rounded-xl p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div className="space-y-1">
          <h2 className="text-base font-semibold text-[var(--tf-text)]">
            Local Python Engine IPC Bridge
          </h2>
          <p className="text-xs text-[var(--tf-text-secondary)]">
            Run <code className="text-[var(--tf-accent)]">TURBOFETCH_IPC_TOKEN=... python3 -m turbofetch_core.ipc_server</code> locally to enable authenticated 1–64 connection Range transfers.
          </p>
          <div className="text-xs font-mono pt-1 text-[var(--tf-text-secondary)]">
            Status:{' '}
            <span
              className={
                localEngineHealth.reachable
                  ? 'text-emerald-600 dark:text-emerald-400 font-medium'
                  : 'text-amber-600 dark:text-amber-400 font-medium'
              }
            >
              {localEngineHealth.reachable
                ? `Connected (${localEngineHealth.engine || 'turbofetch-core'})`
                : 'Not reachable on loopback'}
            </span>
          </div>
        </div>
        <button
          type="button"
          onClick={handleTestEngine}
          disabled={testing}
          className="inline-flex items-center gap-2 px-4 py-2 bg-[var(--tf-bg-secondary)] hover:bg-[var(--tf-surface-hover)] border border-[var(--tf-border)] text-[var(--tf-accent)] text-xs font-medium rounded-lg whitespace-nowrap shrink-0"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${testing ? 'animate-spin' : ''}`} />
          <span>{testing ? 'Probing...' : 'Test Local Engine'}</span>
        </button>
      </section>

      <form
        onSubmit={handleSave}
        className="bg-[var(--tf-surface)] border border-[var(--tf-border)] rounded-xl p-6 space-y-6"
      >
        <DownloadConfigurationPanel value={config} onChange={setConfig} />

        <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
          <div className="space-y-2">
            <label htmlFor="cs-delay" className="block text-sm font-medium text-[var(--tf-text)]">
              Base Retry Backoff Delay (sec)
            </label>
            <input
              id="cs-delay"
              type="number"
              min={1}
              max={120}
              value={retryDelay}
              onChange={(e) => setRetryDelay(Number(e.target.value))}
              className="w-full px-3.5 py-2.5 tf-input rounded-lg text-sm font-mono tabular-nums"
            />
          </div>

          <div className="space-y-2">
            <label htmlFor="cs-local" className="block text-sm font-medium text-[var(--tf-text)]">
              Local Engine Loopback Endpoint
            </label>
            <input
              id="cs-local"
              type="url"
              value={localEngineUrl}
              onChange={(e) => setLocalEngineUrl(e.target.value)}
              className="w-full px-3.5 py-2.5 tf-input rounded-lg text-sm font-mono"
            />
          </div>

          <div className="space-y-2">
            <label htmlFor="cs-ipc-token" className="block text-sm font-medium text-[var(--tf-text)]">
              Local IPC Bearer Token (Memory Only)
            </label>
            <input
              id="cs-ipc-token"
              type="password"
              value={ipcToken}
              onChange={(e) => setIpcToken(e.target.value)}
              placeholder="Matches TURBOFETCH_IPC_TOKEN"
              className="w-full px-3.5 py-2.5 tf-input rounded-lg text-sm font-mono"
            />
          </div>

          <div className="space-y-2">
            <label htmlFor="cs-central" className="block text-sm font-medium text-[var(--tf-text)]">
              Central Sync Server (Instabox.sh VPS)
            </label>
            <input
              id="cs-central"
              type="url"
              value={centralServerUrl}
              onChange={(e) => setCentralServerUrl(e.target.value)}
              className="w-full px-3.5 py-2.5 tf-input rounded-lg text-sm font-mono"
            />
          </div>
        </div>

        <label className="flex items-center gap-3 text-sm text-[var(--tf-text)] cursor-pointer">
          <input
            type="checkbox"
            checked={autoRetry}
            onChange={(e) => setAutoRetry(e.target.checked)}
            className="w-4 h-4 accent-[var(--tf-accent)] rounded"
          />
          <span>Automatically retry interrupted chunks and honor HTTP 429/503 Retry-After headers</span>
        </label>

        {error && (
          <div className="p-3 rounded-lg bg-[var(--tf-error-soft)] border border-red-300 dark:border-red-500/40 text-xs text-red-700 dark:text-red-200">
            {error}
          </div>
        )}

        <div className="flex items-center justify-between pt-4 border-t border-[var(--tf-border)]">
          <div className="text-xs text-emerald-600 dark:text-emerald-400 flex items-center gap-1.5">
            {savedNotice && (
              <>
                <CheckCircle2 className="w-4 h-4" />
                <span>Connection & chunk configuration defaults saved to SQLite</span>
              </>
            )}
          </div>
          <button
            type="submit"
            disabled={saving}
            className="px-5 py-2.5 bg-[var(--tf-accent)] hover:bg-[var(--tf-accent-hover)] text-white text-sm font-medium rounded-lg transition-colors whitespace-nowrap"
          >
            {saving ? 'Saving...' : 'Save Connection Settings'}
          </button>
        </div>
      </form>
    </div>
  );
}

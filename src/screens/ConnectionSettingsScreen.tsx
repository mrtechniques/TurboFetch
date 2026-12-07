import React, { useState } from 'react';
import { CheckCircle2, RefreshCw } from 'lucide-react';
import { apiClient } from '../services/apiClient';
import { checkLocalPythonEngine, type LocalEngineHealth } from '../services/localEngineClient';
import type { AppSettings } from '../types/turbofetch';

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
  const [maxConcurrent, setMaxConcurrent] = useState(settings.max_concurrent_downloads);
  const [speedLimitKbps, setSpeedLimitKbps] = useState(settings.speed_limit_kbps);
  const [autoRetry, setAutoRetry] = useState(Boolean(settings.auto_retry));
  const [maxRetries, setMaxRetries] = useState(settings.max_retries);
  const [retryDelay, setRetryDelay] = useState(settings.retry_delay_seconds);
  const [localEngineUrl, setLocalEngineUrl] = useState(settings.local_engine_url);
  const [centralServerUrl, setCentralServerUrl] = useState(settings.central_server_url);
  const [saving, setSaving] = useState(false);
  const [testing, setTesting] = useState(false);
  const [savedNotice, setSavedNotice] = useState(false);

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setSavedNotice(false);
    try {
      const res = await apiClient.updateSettings({
        max_concurrent_downloads: maxConcurrent,
        speed_limit_kbps: speedLimitKbps,
        auto_retry: autoRetry,
        max_retries: maxRetries,
        retry_delay_seconds: retryDelay,
        local_engine_url: localEngineUrl,
        central_server_url: centralServerUrl,
      });
      onUpdated(res.settings);
      setSavedNotice(true);
      setTimeout(() => setSavedNotice(false), 2000);
    } finally {
      setSaving(false);
    }
  };

  const handleTestEngine = async () => {
    setTesting(true);
    const health = await checkLocalPythonEngine(localEngineUrl);
    onRefreshLocalEngine(health);
    setTesting(false);
  };

  return (
    <div className="max-w-4xl space-y-6">
      <section className="bg-[#101A30] border border-[#1E2E4E] rounded-xl p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div className="space-y-1">
          <h2 className="font-display text-base font-semibold text-slate-100">
            Local Python Engine IPC Bridge
          </h2>
          <p className="text-xs text-slate-400">
            Run <code className="text-cyan-300">python3 -m turbofetch_core.ipc_server</code> locally on your device to enable native 4–64 connection Range transfers.
          </p>
          <div className="text-xs font-mono pt-1">
            Status:{' '}
            <span className={localEngineHealth.reachable ? 'text-emerald-400' : 'text-amber-300'}>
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
          className="inline-flex items-center gap-2 px-4 py-2 bg-[#152544] hover:bg-[#1B3057] border border-[#253B66] text-cyan-300 text-xs font-medium rounded-lg whitespace-nowrap shrink-0"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${testing ? 'animate-spin' : ''}`} />
          <span>{testing ? 'Probing...' : 'Test Local Engine'}</span>
        </button>
      </section>

      <form
        onSubmit={handleSave}
        className="bg-[#101A30] border border-[#1E2E4E] rounded-xl p-6 space-y-6"
      >
        <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
          <div className="space-y-2">
            <label htmlFor="cs-concurrent" className="block text-sm font-medium text-slate-200">
              Max Concurrent Queue Jobs
            </label>
            <input
              id="cs-concurrent"
              type="number"
              min={1}
              max={12}
              value={maxConcurrent}
              onChange={(e) => setMaxConcurrent(Number(e.target.value))}
              className="w-full px-3.5 py-2.5 bg-[#070D1A] border border-[#1E2E4E] rounded-lg text-sm font-mono tabular-nums text-slate-100 focus:outline-none focus:border-cyan-400"
            />
          </div>

          <div className="space-y-2">
            <label htmlFor="cs-limit" className="block text-sm font-medium text-slate-200">
              Global Speed Limit (KB/s, 0 = Unlimited)
            </label>
            <input
              id="cs-limit"
              type="number"
              min={0}
              step={128}
              value={speedLimitKbps}
              onChange={(e) => setSpeedLimitKbps(Number(e.target.value))}
              className="w-full px-3.5 py-2.5 bg-[#070D1A] border border-[#1E2E4E] rounded-lg text-sm font-mono tabular-nums text-slate-100 focus:outline-none focus:border-cyan-400"
            />
          </div>

          <div className="space-y-2">
            <label htmlFor="cs-retries" className="block text-sm font-medium text-slate-200">
              Max Automatic Retries per Chunk
            </label>
            <input
              id="cs-retries"
              type="number"
              min={0}
              max={20}
              value={maxRetries}
              onChange={(e) => setMaxRetries(Number(e.target.value))}
              className="w-full px-3.5 py-2.5 bg-[#070D1A] border border-[#1E2E4E] rounded-lg text-sm font-mono tabular-nums text-slate-100 focus:outline-none focus:border-cyan-400"
            />
          </div>

          <div className="space-y-2">
            <label htmlFor="cs-delay" className="block text-sm font-medium text-slate-200">
              Base Retry Backoff Delay (seconds)
            </label>
            <input
              id="cs-delay"
              type="number"
              min={1}
              max={120}
              value={retryDelay}
              onChange={(e) => setRetryDelay(Number(e.target.value))}
              className="w-full px-3.5 py-2.5 bg-[#070D1A] border border-[#1E2E4E] rounded-lg text-sm font-mono tabular-nums text-slate-100 focus:outline-none focus:border-cyan-400"
            />
          </div>

          <div className="space-y-2">
            <label htmlFor="cs-local" className="block text-sm font-medium text-slate-200">
              Local Engine Loopback Endpoint
            </label>
            <input
              id="cs-local"
              type="url"
              value={localEngineUrl}
              onChange={(e) => setLocalEngineUrl(e.target.value)}
              className="w-full px-3.5 py-2.5 bg-[#070D1A] border border-[#1E2E4E] rounded-lg text-sm font-mono text-slate-100 focus:outline-none focus:border-cyan-400"
            />
          </div>

          <div className="space-y-2">
            <label htmlFor="cs-central" className="block text-sm font-medium text-slate-200">
              Central Sync Server (Instabox.sh VPS)
            </label>
            <input
              id="cs-central"
              type="url"
              value={centralServerUrl}
              onChange={(e) => setCentralServerUrl(e.target.value)}
              className="w-full px-3.5 py-2.5 bg-[#070D1A] border border-[#1E2E4E] rounded-lg text-sm font-mono text-slate-100 focus:outline-none focus:border-cyan-400"
            />
          </div>
        </div>

        <label className="flex items-center gap-3 text-sm text-slate-200 cursor-pointer">
          <input
            type="checkbox"
            checked={autoRetry}
            onChange={(e) => setAutoRetry(e.target.checked)}
            className="w-4 h-4 accent-cyan-400 rounded"
          />
          <span>Automatically retry interrupted chunks and honor HTTP 429/503 Retry-After headers</span>
        </label>

        <div className="flex items-center justify-between pt-4 border-t border-[#1E2E4E]">
          <div className="text-xs text-emerald-400 flex items-center gap-1.5">
            {savedNotice && (
              <>
                <CheckCircle2 className="w-4 h-4" />
                <span>Connection settings saved to SQLite</span>
              </>
            )}
          </div>
          <button
            type="submit"
            disabled={saving}
            className="px-5 py-2.5 bg-blue-600 hover:bg-blue-500 text-white text-sm font-medium rounded-lg transition-colors whitespace-nowrap"
          >
            {saving ? 'Saving...' : 'Save Connection Settings'}
          </button>
        </div>
      </form>
    </div>
  );
}

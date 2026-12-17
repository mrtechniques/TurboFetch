import React, { useState } from 'react';
import { Copy, Globe, KeyRound, Laptop, Plus, RefreshCw, Smartphone, Trash2 } from 'lucide-react';
import { apiClient } from '../services/apiClient';
import { formatTimestamp, type AppSettings, type DeviceRecord } from '../types/turbofetch';

interface DeviceManagementScreenProps {
  devices: DeviceRecord[];
  settings?: AppSettings;
  onRefresh: () => void;
}

export function DeviceManagementScreen({
  devices,
  settings,
  onRefresh,
}: DeviceManagementScreenProps) {
  const [name, setName] = useState('');
  const [platform, setPlatform] = useState<'windows' | 'android' | 'web'>('windows');
  const [engineVersion, setEngineVersion] = useState('1.0.0');
  const [creating, setCreating] = useState(false);
  const [issuedToken, setIssuedToken] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [syncPathsOptIn, setSyncPathsOptIn] = useState(Boolean(settings?.sync_device_paths));
  const [snapshotJson, setSnapshotJson] = useState('');
  const [syncStatus, setSyncStatus] = useState<string | null>(null);

  const handleRegister = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim()) return;
    setCreating(true);
    setError(null);
    try {
      const res = await apiClient.registerDevice({
        name: name.trim(),
        platform,
        engine_version: engineVersion.trim() || '1.0.0',
      });
      setIssuedToken(res.issuedTokenOnce);
      setName('');
      onRefresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Device registration failed');
    } finally {
      setCreating(false);
    }
  };

  const handleDelete = async (id: string) => {
    try {
      await apiClient.deleteDevice(id);
      onRefresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to revoke device');
    }
  };

  const handleCopyToken = async () => {
    if (!issuedToken) return;
    await navigator.clipboard.writeText(issuedToken);
    setCopied(true);
    setTimeout(() => setCopied(false), 1500);
  };

  return (
    <div className="max-w-5xl space-y-6">
      <form
        onSubmit={handleRegister}
        className="bg-[var(--tf-surface)] border border-[var(--tf-border)] rounded-xl p-5 space-y-4"
      >
        <div>
          <h2 className="text-base font-semibold text-[var(--tf-text)]">
            Pair New Client Device
          </h2>
          <p className="text-xs text-[var(--tf-text-secondary)] mt-0.5">
            Issues a device-specific Bearer token stored as a SHA-256 hash on the control server.
          </p>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
          <input
            type="text"
            required
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="e.g. Workstation Windows 11"
            className="px-3.5 py-2.5 tf-input rounded-lg text-sm"
          />
          <select
            value={platform}
            onChange={(e) => setPlatform(e.target.value as 'windows' | 'android' | 'web')}
            className="px-3.5 py-2.5 tf-input rounded-lg text-sm"
          >
            <option value="windows">Windows Desktop (Flutter + Python)</option>
            <option value="android">Android Mobile (Flutter + Kotlin)</option>
            <option value="web">Web Console</option>
          </select>
          <div className="flex gap-2">
            <input
              type="text"
              value={engineVersion}
              onChange={(e) => setEngineVersion(e.target.value)}
              placeholder="1.0.0"
              className="w-24 px-3 py-2.5 tf-input rounded-lg text-sm font-mono"
            />
            <button
              type="submit"
              disabled={creating}
              className="flex-1 inline-flex items-center justify-center gap-1.5 px-4 py-2.5 bg-[var(--tf-accent)] hover:bg-[var(--tf-accent-hover)] text-white text-sm font-medium rounded-lg whitespace-nowrap"
            >
              <Plus className="w-4 h-4" />
              <span>{creating ? 'Pairing...' : 'Issue Token'}</span>
            </button>
          </div>
        </div>

        {error && <div className="text-xs text-red-600 dark:text-red-400">{error}</div>}

        {issuedToken && (
          <div className="p-4 rounded-lg bg-[var(--tf-accent-soft)] border border-[var(--tf-accent)] space-y-2">
            <div className="flex items-center gap-2 text-xs font-medium text-[var(--tf-accent-text)]">
              <KeyRound className="w-4 h-4" />
              <span>One-time Device Bearer Token (copy now — only SHA-256 hash is retained)</span>
            </div>
            <div className="flex items-center justify-between gap-3">
              <code className="text-xs font-mono text-[var(--tf-text)] break-all">{issuedToken}</code>
              <button
                type="button"
                onClick={handleCopyToken}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-[var(--tf-surface)] border border-[var(--tf-border)] text-[var(--tf-accent)] text-xs font-medium rounded-md whitespace-nowrap shrink-0"
              >
                <Copy className="w-3.5 h-3.5" />
                <span>{copied ? 'Copied' : 'Copy Token'}</span>
              </button>
            </div>
          </div>
        )}
      </form>

      <section className="bg-[var(--tf-surface)] border border-[var(--tf-border)] rounded-xl divide-y divide-[var(--tf-border)]">
        {devices.map((dev) => {
          const Icon =
            dev.platform === 'windows' ? Laptop : dev.platform === 'android' ? Smartphone : Globe;
          return (
            <div
              key={dev.id}
              className="p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4"
            >
              <div className="flex items-start gap-3.5 min-w-0">
                <div className="w-9 h-9 rounded-lg bg-[var(--tf-bg-secondary)] border border-[var(--tf-border)] flex items-center justify-center shrink-0">
                  <Icon className="w-4 h-4 text-[var(--tf-accent)]" />
                </div>
                <div className="min-w-0">
                  <div className="text-sm font-semibold text-[var(--tf-text)] truncate">
                    {dev.name}
                  </div>
                  <div className="text-xs text-[var(--tf-text-secondary)] font-mono mt-0.5 flex flex-wrap items-center gap-2">
                    <span className="capitalize">{dev.platform}</span>
                    <span aria-hidden="true">·</span>
                    <span>Engine {dev.engine_version}</span>
                    <span aria-hidden="true">·</span>
                    <span>Prefix {dev.token_prefix}…</span>
                    <span aria-hidden="true">·</span>
                    <span>Last seen {formatTimestamp(dev.last_seen_at)}</span>
                  </div>
                </div>
              </div>

              <div className="flex items-center gap-3 shrink-0">
                <span
                  className={`text-xs font-mono ${
                    dev.status === 'connected'
                      ? 'text-emerald-600 dark:text-emerald-400 font-medium'
                      : 'text-[var(--tf-text-secondary)]'
                  }`}
                >
                  {dev.status}
                </span>
                {dev.id !== 'dev-web-console' && (
                  <button
                    type="button"
                    onClick={() => handleDelete(dev.id)}
                    className="p-2 text-[var(--tf-text-secondary)] hover:text-red-600 dark:hover:text-red-400 bg-[var(--tf-bg-secondary)] border border-[var(--tf-border)] rounded-lg"
                    title="Revoke device token"
                    aria-label={`Revoke ${dev.name}`}
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>
            </div>
          );
        })}
      </section>
      <section className="bg-[var(--tf-surface)] border border-[var(--tf-border)] rounded-xl p-5 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
          <div>
            <h2 className="text-base font-semibold text-[var(--tf-text)]">
              Multi-Device Snapshot Sync & Conflict Protection
            </h2>
            <p className="text-xs text-[var(--tf-text-secondary)] mt-0.5">
              Syncs queue priorities, bandwidth schedules, and organization rules safely using <code className="text-[var(--tf-text)]">updated_at</code> timestamp guards. Device-local storage paths stay isolated unless explicitly opted in.
            </p>
          </div>
          <label className="flex items-center gap-2 text-xs text-[var(--tf-text)] cursor-pointer shrink-0">
            <input
              type="checkbox"
              checked={syncPathsOptIn}
              onChange={(e) => {
                const next = e.target.checked;
                setSyncPathsOptIn(next);
                void apiClient.updateSettings({ sync_device_paths: next }).then(() => onRefresh());
              }}
              className="w-4 h-4 accent-[var(--tf-accent)] rounded"
            />
            <span>Include device download paths</span>
          </label>
        </div>

        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            onClick={() => {
              void apiClient
                .getSyncSnapshot(syncPathsOptIn)
                .then((snap) => {
                  setSnapshotJson(JSON.stringify(snap, null, 2));
                  setSyncStatus(`Exported snapshot (${snap.jobs.length} jobs)`);
                })
                .catch((err) =>
                  setSyncStatus(err instanceof Error ? err.message : 'Export failed')
                );
            }}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[var(--tf-bg-secondary)] border border-[var(--tf-border)] text-xs font-medium text-[var(--tf-text)] hover:bg-[var(--tf-surface-hover)]"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            <span>Export Portable Snapshot</span>
          </button>
          <button
            type="button"
            disabled={!snapshotJson.trim()}
            onClick={() => {
              try {
                const parsed = JSON.parse(snapshotJson);
                void apiClient
                  .mergeSyncSnapshot(parsed)
                  .then((res) => {
                    setSyncStatus(
                      `Merged: ${res.mergedJobs} job(s), settings updated=${res.settingsApplied}${res.settingsConflictReason ? ` (${res.settingsConflictReason})` : ''}`
                    );
                    onRefresh();
                  })
                  .catch((err) =>
                    setSyncStatus(err instanceof Error ? err.message : 'Merge failed')
                  );
              } catch {
                setSyncStatus('Invalid snapshot JSON payload');
              }
            }}
            className="px-3 py-1.5 rounded-lg bg-[var(--tf-accent)] hover:bg-[var(--tf-accent-hover)] text-white text-xs font-medium disabled:opacity-50"
          >
            Merge Incoming Snapshot
          </button>
        </div>

        <textarea
          rows={5}
          value={snapshotJson}
          onChange={(e) => setSnapshotJson(e.target.value)}
          placeholder="Export or paste a TurboFetch device sync snapshot JSON payload here..."
          className="w-full p-3 tf-input rounded-lg text-xs font-mono"
        />

        {syncStatus && <div className="text-xs text-[var(--tf-accent)]">{syncStatus}</div>}
      </section>
    </div>
  );
}

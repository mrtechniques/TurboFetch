import React, { useMemo, useState } from 'react';
import { Activity, CheckCircle2, Clock, Plus, Smartphone, Trash2, Wifi } from 'lucide-react';
import {
  formatSpeed,
  type AppSettings,
  type BandwidthAllocationMode,
  type BandwidthScheduleRule,
  type BandwidthTelemetryRecord,
  type DownloadJob,
} from '../types/turbofetch';
import { apiClient } from '../services/apiClient';
import {
  updateLocalPythonEngineConfig,
  updateLocalPythonSettings,
} from '../services/localEngineClient';

interface BandwidthSettingsScreenProps {
  settings: AppSettings;
  jobs: DownloadJob[];
  bandwidthHistory: BandwidthTelemetryRecord[];
  localEngineReachable: boolean;
  onUpdated: (settings: AppSettings) => void;
  onRefresh: () => void;
}

type SpeedUnit = 'KB/s' | 'MB/s' | 'GB/s';

const DAY_LABELS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];

function kbpsToUnit(kbps: number): { value: number; unit: SpeedUnit } {
  if (kbps <= 0) return { value: 0, unit: 'MB/s' };
  if (kbps >= 1024 * 1024 && kbps % (1024 * 1024) === 0) {
    return { value: kbps / (1024 * 1024), unit: 'GB/s' };
  }
  if (kbps >= 1024) {
    return { value: Number((kbps / 1024).toFixed(2)), unit: 'MB/s' };
  }
  return { value: kbps, unit: 'KB/s' };
}

function unitToKbps(val: number, unit: SpeedUnit): number {
  if (!val || val <= 0) return 0;
  if (unit === 'GB/s') return Math.round(val * 1024 * 1024);
  if (unit === 'MB/s') return Math.round(val * 1024);
  return Math.round(val);
}

export function BandwidthSettingsScreen({
  settings,
  jobs,
  bandwidthHistory,
  localEngineReachable,
  onUpdated,
  onRefresh,
}: BandwidthSettingsScreenProps) {
  const initial = kbpsToUnit(settings.speed_limit_kbps || 0);
  const [unlimited, setUnlimited] = useState((settings.speed_limit_kbps || 0) === 0);
  const [limitVal, setLimitVal] = useState<number>(initial.value || 10);
  const [limitUnit, setLimitUnit] = useState<SpeedUnit>(initial.unit);
  const [allocationMode, setAllocationMode] = useState<BandwidthAllocationMode>(
    settings.bandwidth_allocation_mode || 'priority'
  );

  const [schedules, setSchedules] = useState<BandwidthScheduleRule[]>(() => {
    try {
      const parsed = JSON.parse(settings.bandwidth_schedules_json || '[]');
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return [];
    }
  });

  const [androidWifiOnly, setAndroidWifiOnly] = useState(Boolean(settings.android_wifi_only));
  const [androidAllowMobile, setAndroidAllowMobile] = useState(Boolean(settings.android_allow_mobile_data ?? 1));
  const [androidPauseMetered, setAndroidPauseMetered] = useState(Boolean(settings.android_pause_on_metered));
  const [androidBackground, setAndroidBackground] = useState(Boolean(settings.android_background_execution ?? 1));

  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const activeDownloading = useMemo(
    () => jobs.filter((j) => j.status === 'downloading'),
    [jobs]
  );
  const liveTotalBps = activeDownloading.reduce((acc, j) => acc + (j.speed_bps || 0), 0);
  const configuredKbps = unlimited ? 0 : unitToKbps(limitVal, limitUnit);
  const configuredBps = configuredKbps * 1024;
  const utilizationPct =
    configuredBps > 0 ? Math.min(100, Math.round((liveTotalBps / configuredBps) * 100)) : 0;

  const maxHistBps = Math.max(
    1024,
    configuredBps,
    ...bandwidthHistory.map((s) => s.total_speed_bps || 0)
  );

  const handleAddRule = () => {
    setSchedules((prev) => [
      ...prev,
      {
        id: `rule_${Date.now()}`,
        name: 'Work Hours Cap',
        enabled: true,
        days: [0, 1, 2, 3, 4],
        start_hhmm: '09:00',
        end_hhmm: '17:00',
        action: 'limit',
        limit_kbps: 2048,
      },
    ]);
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setSaved(false);
    setError(null);
    const speedKbps = unlimited ? 0 : unitToKbps(limitVal, limitUnit);
    try {
      const res = await apiClient.updateSettings({
        speed_limit_kbps: speedKbps,
        bandwidth_allocation_mode: allocationMode,
        bandwidth_schedules: schedules,
        android_wifi_only: androidWifiOnly,
        android_allow_mobile_data: androidAllowMobile,
        android_pause_on_metered: androidPauseMetered,
        android_background_execution: androidBackground,
      });
      if (localEngineReachable && settings.local_engine_url) {
        await updateLocalPythonSettings(settings.local_engine_url, {
          speed_limit_kbps: speedKbps,
          bandwidth_allocation_mode: allocationMode,
          bandwidth_schedules: schedules,
        });
      }
      onUpdated(res.settings);
      setSaved(true);
      setTimeout(() => setSaved(false), 2000);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save bandwidth configuration');
    } finally {
      setSaving(false);
    }
  };

  const handlePerJobLimit = async (jobId: string, kbps: number) => {
    await apiClient.updateJobConfig(jobId, { speed_limit_kbps: Math.max(0, kbps) });
    if (localEngineReachable && settings.local_engine_url) {
      await updateLocalPythonEngineConfig(settings.local_engine_url, jobId, {
        speed_limit_kbps: Math.max(0, kbps),
      });
    }
    onRefresh();
  };

  return (
    <form onSubmit={handleSave} className="max-w-5xl space-y-6">
      {/* Live Utilization & Global Cap */}
      <section className="bg-[var(--tf-surface)] border border-[var(--tf-border)] rounded-xl p-6 space-y-5">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
          <div>
            <h2 className="text-base font-semibold text-[var(--tf-text)]">Global Bandwidth Ceiling</h2>
            <p className="text-xs text-[var(--tf-text-secondary)] mt-0.5">
              Enforced via sub-second async token buckets in Python Core and Browser Single-Stream transfers.
            </p>
          </div>
          <div className="flex items-center gap-2 text-xs font-mono tabular-nums text-[var(--tf-text)]">
            <Activity className="w-4 h-4 text-[var(--tf-accent)]" />
            <span>Live: {formatSpeed(liveTotalBps)}</span>
            {configuredBps > 0 && (
              <span className="text-[var(--tf-text-secondary)]">/ {formatSpeed(configuredBps)}</span>
            )}
          </div>
        </div>

        {configuredBps > 0 && (
          <div className="space-y-1.5">
            <div className="h-2 rounded-full bg-[var(--tf-bg-secondary)] border border-[var(--tf-border)] overflow-hidden">
              <div
                className="h-full bg-[var(--tf-accent)] transition-all duration-300"
                style={{ width: `${utilizationPct}%` }}
              />
            </div>
            <div className="flex justify-between text-[11px] font-mono tabular-nums text-[var(--tf-text-secondary)]">
              <span>Cap Utilization: {utilizationPct}%</span>
              <span>Active Transfers: {activeDownloading.length}</span>
            </div>
          </div>
        )}

        <div className="grid grid-cols-1 md:grid-cols-2 gap-5 pt-2 border-t border-[var(--tf-border)]">
          <div className="space-y-3">
            <label className="flex items-center gap-2.5 text-sm font-medium text-[var(--tf-text)] cursor-pointer">
              <input
                type="checkbox"
                checked={unlimited}
                onChange={(e) => setUnlimited(e.target.checked)}
                className="w-4 h-4 accent-[var(--tf-accent)] rounded"
              />
              <span>Unlimited global bandwidth</span>
            </label>

            {!unlimited && (
              <div className="flex items-center gap-2">
                <input
                  type="number"
                  min={1}
                  step="0.5"
                  value={limitVal}
                  onChange={(e) => setLimitVal(Math.max(1, Number(e.target.value) || 1))}
                  aria-label="Global speed limit value"
                  className="w-32 px-3 py-2 tf-input rounded-lg text-sm font-mono"
                />
                <select
                  value={limitUnit}
                  onChange={(e) => setLimitUnit(e.target.value as SpeedUnit)}
                  aria-label="Global speed limit unit"
                  className="px-3 py-2 tf-input rounded-lg text-sm"
                >
                  <option value="KB/s">KB/s</option>
                  <option value="MB/s">MB/s</option>
                  <option value="GB/s">GB/s</option>
                </select>
                <span className="text-xs font-mono text-[var(--tf-text-secondary)]">
                  ({unitToKbps(limitVal, limitUnit).toLocaleString()} KB/s)
                </span>
              </div>
            )}
          </div>

          <div className="space-y-2">
            <div className="text-xs font-medium text-[var(--tf-text)]">
              Bandwidth Allocation Across Concurrent Transfers
            </div>
            <div className="grid grid-cols-2 gap-2.5">
              {(['priority', 'equal'] as const).map((mode) => (
                <button
                  key={mode}
                  type="button"
                  onClick={() => setAllocationMode(mode)}
                  className={`p-3 rounded-lg border text-left transition-colors ${
                    allocationMode === mode
                      ? 'border-[var(--tf-accent)] bg-[var(--tf-accent-soft)]'
                      : 'border-[var(--tf-border)] bg-[var(--tf-bg-secondary)]'
                  }`}
                >
                  <div className="text-xs font-semibold text-[var(--tf-text)] capitalize">
                    {mode === 'priority' ? 'Priority-Based' : 'Equal Split'}
                  </div>
                  <div className="text-[11px] text-[var(--tf-text-secondary)] mt-0.5">
                    {mode === 'priority'
                      ? '3:2:1 weight with dynamic slack reuse'
                      : 'Equal share with idle headroom reallocation'}
                  </div>
                </button>
              ))}
            </div>
          </div>
        </div>
      </section>

      {/* Per-Download Caps & Historical Usage */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <section className="bg-[var(--tf-surface)] border border-[var(--tf-border)] rounded-xl p-5 space-y-3">
          <h3 className="text-sm font-semibold text-[var(--tf-text)]">
            Active Per-Download Speed Caps
          </h3>
          {activeDownloading.length === 0 ? (
            <p className="text-xs text-[var(--tf-text-secondary)] py-6 text-center">
              Start a download to adjust per-transfer bandwidth limits in real time.
            </p>
          ) : (
            <div className="divide-y divide-[var(--tf-border)]">
              {activeDownloading.map((job) => (
                <div key={job.id} className="py-2.5 flex items-center justify-between gap-3">
                  <div className="min-w-0">
                    <div className="text-xs font-medium text-[var(--tf-text)] truncate">{job.filename}</div>
                    <div className="text-[11px] font-mono text-[var(--tf-text-secondary)]">
                      {formatSpeed(job.speed_bps)} · priority: {job.priority || 'normal'}
                    </div>
                  </div>
                  <div className="flex items-center gap-1.5 shrink-0">
                    <input
                      type="number"
                      min={0}
                      defaultValue={job.speed_limit_kbps || 0}
                      onBlur={(e) => void handlePerJobLimit(job.id, Number(e.target.value) || 0)}
                      aria-label={`Speed limit KB/s for ${job.filename}`}
                      className="w-24 px-2 py-1 tf-input rounded text-xs font-mono"
                    />
                    <span className="text-[11px] text-[var(--tf-text-secondary)]">KB/s</span>
                  </div>
                </div>
              ))}
            </div>
          )}
        </section>

        <section className="bg-[var(--tf-surface)] border border-[var(--tf-border)] rounded-xl p-5 space-y-3">
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-semibold text-[var(--tf-text)]">Historical Bandwidth Telemetry</h3>
            <span className="text-[11px] font-mono text-[var(--tf-text-secondary)]">
              {bandwidthHistory.length} samples
            </span>
          </div>
          {bandwidthHistory.length === 0 ? (
            <p className="text-xs text-[var(--tf-text-secondary)] py-6 text-center">
              Throughput samples are recorded automatically during active transfers.
            </p>
          ) : (
            <div className="h-28 flex items-end gap-1 pt-2 border-b border-[var(--tf-border)]">
              {bandwidthHistory.slice(-40).map((sample) => {
                const h = Math.max(4, Math.round((sample.total_speed_bps / maxHistBps) * 100));
                return (
                  <div
                    key={sample.id}
                    title={`${formatSpeed(sample.total_speed_bps)} (${sample.active_downloads} active)`}
                    className="flex-1 bg-[var(--tf-accent)]/80 hover:bg-[var(--tf-accent)] rounded-t-xs transition-all"
                    style={{ height: `${h}%` }}
                  />
                );
              })}
            </div>
          )}
        </section>
      </div>

      {/* Scheduled Bandwidth Rules (Local Timezone) */}
      <section className="bg-[var(--tf-surface)] border border-[var(--tf-border)] rounded-xl p-6 space-y-4">
        <div className="flex items-center justify-between gap-3">
          <div className="flex items-start gap-2.5">
            <Clock className="w-4 h-4 text-[var(--tf-accent)] mt-0.5 shrink-0" />
            <div>
              <h3 className="text-sm font-semibold text-[var(--tf-text)]">
                Scheduled Bandwidth Rules (Device Local Time)
              </h3>
              <p className="text-xs text-[var(--tf-text-secondary)]">
                Automatically throttle, remove caps, or pause the queue during configured hours and weekdays.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={handleAddRule}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-[var(--tf-border)] bg-[var(--tf-bg-secondary)] hover:bg-[var(--tf-surface-hover)] text-xs font-medium text-[var(--tf-text)]"
          >
            <Plus className="w-3.5 h-3.5" />
            <span>Add Rule</span>
          </button>
        </div>

        {schedules.length === 0 ? (
          <p className="text-xs text-[var(--tf-text-secondary)] py-3">
            No scheduled bandwidth rules configured. Global cap applies 24/7.
          </p>
        ) : (
          <div className="space-y-3">
            {schedules.map((rule, idx) => (
              <div
                key={rule.id}
                className="p-4 rounded-xl bg-[var(--tf-bg-secondary)] border border-[var(--tf-border)] space-y-3"
              >
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div className="flex items-center gap-2.5">
                    <input
                      type="checkbox"
                      checked={rule.enabled}
                      onChange={(e) =>
                        setSchedules((prev) =>
                          prev.map((r, i) => (i === idx ? { ...r, enabled: e.target.checked } : r))
                        )
                      }
                      className="w-4 h-4 accent-[var(--tf-accent)] rounded"
                    />
                    <input
                      type="text"
                      value={rule.name}
                      onChange={(e) =>
                        setSchedules((prev) =>
                          prev.map((r, i) => (i === idx ? { ...r, name: e.target.value } : r))
                        )
                      }
                      className="px-2.5 py-1 tf-input rounded text-xs font-medium"
                    />
                  </div>
                  <div className="flex items-center gap-2">
                    <input
                      type="time"
                      value={rule.start_hhmm}
                      onChange={(e) =>
                        setSchedules((prev) =>
                          prev.map((r, i) => (i === idx ? { ...r, start_hhmm: e.target.value } : r))
                        )
                      }
                      className="px-2 py-1 tf-input rounded text-xs font-mono"
                    />
                    <span className="text-xs text-[var(--tf-text-secondary)]">to</span>
                    <input
                      type="time"
                      value={rule.end_hhmm}
                      onChange={(e) =>
                        setSchedules((prev) =>
                          prev.map((r, i) => (i === idx ? { ...r, end_hhmm: e.target.value } : r))
                        )
                      }
                      className="px-2 py-1 tf-input rounded text-xs font-mono"
                    />
                    <select
                      value={rule.action}
                      onChange={(e) =>
                        setSchedules((prev) =>
                          prev.map((r, i) =>
                            i === idx
                              ? { ...r, action: e.target.value as BandwidthScheduleRule['action'] }
                              : r
                          )
                        )
                      }
                      className="px-2.5 py-1 tf-input rounded text-xs"
                    >
                      <option value="limit">Cap Speed</option>
                      <option value="unlimited">Unlimited</option>
                      <option value="pause_queue">Pause Queue</option>
                    </select>
                    {rule.action === 'limit' && (
                      <div className="flex items-center gap-1">
                        <input
                          type="number"
                          min={64}
                          value={rule.limit_kbps}
                          onChange={(e) =>
                            setSchedules((prev) =>
                              prev.map((r, i) =>
                                i === idx ? { ...r, limit_kbps: Math.max(64, Number(e.target.value) || 64) } : r
                              )
                            )
                          }
                          className="w-20 px-2 py-1 tf-input rounded text-xs font-mono"
                        />
                        <span className="text-[11px] text-[var(--tf-text-secondary)]">KB/s</span>
                      </div>
                    )}
                    <button
                      type="button"
                      onClick={() => setSchedules((prev) => prev.filter((_, i) => i !== idx))}
                      className="p-1.5 text-[var(--tf-text-secondary)] hover:text-red-600 dark:hover:text-red-400"
                      aria-label="Delete rule"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {DAY_LABELS.map((label, dayIdx) => {
                    const active = rule.days.includes(dayIdx);
                    return (
                      <button
                        key={label}
                        type="button"
                        onClick={() =>
                          setSchedules((prev) =>
                            prev.map((r, i) =>
                              i === idx
                                ? {
                                    ...r,
                                    days: active
                                      ? r.days.filter((d) => d !== dayIdx)
                                      : [...r.days, dayIdx].sort(),
                                  }
                                : r
                            )
                          )
                        }
                        className={`px-2 py-0.5 rounded text-[11px] font-medium border ${
                          active
                            ? 'bg-[var(--tf-accent)] border-[var(--tf-accent)] text-white'
                            : 'bg-[var(--tf-surface)] border-[var(--tf-border)] text-[var(--tf-text-secondary)]'
                        }`}
                      >
                        {label}
                      </button>
                    );
                  })}
                </div>
              </div>
            ))}
          </div>
        )}
      </section>

      {/* Mobile / Android Network Policies */}
      <section className="bg-[var(--tf-surface)] border border-[var(--tf-border)] rounded-xl p-6 space-y-4">
        <div className="flex items-start gap-2.5">
          <Smartphone className="w-4 h-4 text-[var(--tf-accent)] mt-0.5 shrink-0" />
          <div>
            <h3 className="text-sm font-semibold text-[var(--tf-text)]">
              Android Mobile Network & Metered Preferences
            </h3>
            <p className="text-xs text-[var(--tf-text-secondary)]">
              Synced to paired Android clients and enforced by <code className="text-[var(--tf-text)]">TurboFetchForegroundService</code> via <code className="text-[var(--tf-text)]">ConnectivityManager</code>.
            </p>
          </div>
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-sm text-[var(--tf-text)]">
          <label className="flex items-center gap-2.5 cursor-pointer">
            <input
              type="checkbox"
              checked={androidWifiOnly}
              onChange={(e) => setAndroidWifiOnly(e.target.checked)}
              className="w-4 h-4 accent-[var(--tf-accent)] rounded"
            />
            <span className="flex items-center gap-1.5 text-xs">
              <Wifi className="w-3.5 h-3.5 text-[var(--tf-accent)]" />
              Wi-Fi only downloads (pause cellular)
            </span>
          </label>
          <label className="flex items-center gap-2.5 cursor-pointer">
            <input
              type="checkbox"
              checked={androidAllowMobile}
              onChange={(e) => setAndroidAllowMobile(e.target.checked)}
              className="w-4 h-4 accent-[var(--tf-accent)] rounded"
            />
            <span className="text-xs">Allow mobile data fallback when Wi-Fi drops</span>
          </label>
          <label className="flex items-center gap-2.5 cursor-pointer">
            <input
              type="checkbox"
              checked={androidPauseMetered}
              onChange={(e) => setAndroidPauseMetered(e.target.checked)}
              className="w-4 h-4 accent-[var(--tf-accent)] rounded"
            />
            <span className="text-xs">Pause automatically on metered connections</span>
          </label>
          <label className="flex items-center gap-2.5 cursor-pointer">
            <input
              type="checkbox"
              checked={androidBackground}
              onChange={(e) => setAndroidBackground(e.target.checked)}
              className="w-4 h-4 accent-[var(--tf-accent)] rounded"
            />
            <span className="text-xs">Allow Android ForegroundService background transfers</span>
          </label>
        </div>
      </section>

      {error && (
        <div className="p-3 rounded-lg bg-[var(--tf-error-soft)] border border-red-300 dark:border-red-500/40 text-xs text-red-700 dark:text-red-200">
          {error}
        </div>
      )}

      <div className="flex items-center justify-between">
        <div className="text-xs text-emerald-600 dark:text-emerald-400 flex items-center gap-1.5">
          {saved && (
            <>
              <CheckCircle2 className="w-4 h-4" />
              <span>Bandwidth settings saved and synced</span>
            </>
          )}
        </div>
        <button
          type="submit"
          disabled={saving}
          className="px-5 py-2.5 bg-[var(--tf-accent)] hover:bg-[var(--tf-accent-hover)] text-white text-sm font-medium rounded-lg whitespace-nowrap"
        >
          {saving ? 'Saving...' : 'Save Bandwidth Settings'}
        </button>
      </div>
    </form>
  );
}

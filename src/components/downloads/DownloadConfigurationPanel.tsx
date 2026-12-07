import React, { useState } from 'react';
import { ChevronDown, ChevronRight, Gauge, Info, Sliders, Zap } from 'lucide-react';
import type { ChunkMode, ChunkSizeMode, DownloadConfigValues } from '../../types/turbofetch';

const MANUAL_PRESETS = [1, 2, 4, 8, 16, 32, 48, 64] as const;

interface DownloadConfigurationLiveMetrics {
  activeConnections: number;
  effectiveChunks: number;
  completedChunks: number;
  totalChunks: number;
  fileProgressPercent: number;
}

interface DownloadConfigurationPanelProps {
  value: DownloadConfigValues;
  onChange: (next: DownloadConfigValues) => void;
  constraintNotice?: string | null;
  liveMetrics?: DownloadConfigurationLiveMetrics;
  isActiveTransfer?: boolean;
  hideMaxConcurrent?: boolean;
  compact?: boolean;
}

export function DownloadConfigurationPanel({
  value,
  onChange,
  constraintNotice,
  liveMetrics,
  isActiveTransfer = false,
  hideMaxConcurrent = false,
  compact = false,
}: DownloadConfigurationPanelProps) {
  const [showAdvanced, setShowAdvanced] = useState(false);

  const update = (patch: Partial<DownloadConfigValues>) => {
    onChange({ ...value, ...patch });
  };

  const handleManualCount = (raw: number) => {
    const clamped = Math.min(64, Math.max(1, Math.round(raw) || 1));
    update({ chunk_mode: 'manual', requested_chunks: clamped });
  };

  return (
    <div className="bg-[var(--tf-bg-secondary)] border border-[var(--tf-border)] rounded-xl p-4 sm:p-5 space-y-4">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <Sliders className="w-4 h-4 text-[var(--tf-accent)] shrink-0" />
          <h3 className="text-sm font-semibold text-[var(--tf-text)]">
            Download Configuration
          </h3>
        </div>
        <span className="text-xs font-mono text-[var(--tf-text-secondary)]">
          {value.chunk_mode === 'automatic'
            ? value.profile === 'max_speed'
              ? 'Automatic · 4–64 connections'
              : 'Automatic · 4–16 connections'
            : `Manual · ${value.requested_chunks} connections`}
        </span>
      </div>

      {liveMetrics && (
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 text-xs font-mono tabular-nums p-3 rounded-lg bg-[var(--tf-surface)] border border-[var(--tf-border)]">
          <div>
            <div className="text-[var(--tf-text-secondary)]">Current Chunks</div>
            <div className="text-[var(--tf-text)] font-medium mt-0.5">{liveMetrics.effectiveChunks} allocated</div>
          </div>
          <div>
            <div className="text-[var(--tf-text-secondary)]">Active Connections</div>
            <div className="text-[var(--tf-accent)] font-medium mt-0.5">{liveMetrics.activeConnections} running</div>
          </div>
          <div>
            <div className="text-[var(--tf-text-secondary)]">Chunk Progress</div>
            <div className="text-[var(--tf-text)] font-medium mt-0.5">
              {liveMetrics.completedChunks}/{liveMetrics.totalChunks} done
            </div>
          </div>
          <div>
            <div className="text-[var(--tf-text-secondary)]">Total File Progress</div>
            <div className="text-emerald-600 dark:text-emerald-400 font-medium mt-0.5">
              {liveMetrics.fileProgressPercent}%
            </div>
          </div>
        </div>
      )}

      {isActiveTransfer && (
        <div className="p-3 rounded-lg bg-[var(--tf-accent-soft)] border border-[var(--tf-border)] text-xs text-[var(--tf-accent-text)] flex items-start gap-2">
          <Info className="w-4 h-4 text-[var(--tf-accent)] shrink-0 mt-0.5" />
          <span>
            Active transfer safety: changing settings updates concurrency limits, retries, and speed limits without altering existing chunk boundaries or invalidating completed chunks.
          </span>
        </div>
      )}

      {constraintNotice && (
        <div className="p-3 rounded-lg bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-700/50 text-xs text-amber-800 dark:text-amber-200 flex items-start gap-2">
          <Info className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5" />
          <span>{constraintNotice}</span>
        </div>
      )}

      {/* Profile Selector */}
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
        <button
          type="button"
          onClick={() =>
            update({
              profile: 'max_speed',
              requested_chunks: value.chunk_mode === 'automatic' ? 8 : value.requested_chunks,
            })
          }
          className={`p-3.5 rounded-lg border text-left transition-colors ${
            value.profile === 'max_speed'
              ? 'bg-[var(--tf-surface)] border-[var(--tf-accent)] ring-1 ring-[var(--tf-accent)]'
              : 'bg-[var(--tf-surface)] border-[var(--tf-border)] hover:border-gray-300 dark:hover:border-gray-600'
          }`}
        >
          <div className="flex items-center justify-between">
            <span className="inline-flex items-center gap-2 text-xs font-semibold text-[var(--tf-text)]">
              <Zap className="w-3.5 h-3.5 text-[var(--tf-accent)]" />
              Maximum Speed
            </span>
            <span className="font-mono text-xs text-[var(--tf-accent-text)]">4–64 conn</span>
          </div>
          {!compact && (
            <p className="mt-1 text-xs text-[var(--tf-text-secondary)]">
              Throughput-oriented scheduling with adaptive scaling up to 64 connections.
            </p>
          )}
        </button>

        <button
          type="button"
          onClick={() =>
            update({
              profile: 'balanced',
              requested_chunks: value.chunk_mode === 'automatic' ? 4 : value.requested_chunks,
            })
          }
          className={`p-3.5 rounded-lg border text-left transition-colors ${
            value.profile === 'balanced'
              ? 'bg-[var(--tf-surface)] border-[var(--tf-accent)] ring-1 ring-[var(--tf-accent)]'
              : 'bg-[var(--tf-surface)] border-[var(--tf-border)] hover:border-gray-300 dark:hover:border-gray-600'
          }`}
        >
          <div className="flex items-center justify-between">
            <span className="inline-flex items-center gap-2 text-xs font-semibold text-[var(--tf-text)]">
              <Gauge className="w-3.5 h-3.5 text-[var(--tf-accent)]" />
              Balanced
            </span>
            <span className="font-mono text-xs text-[var(--tf-accent-text)]">4–16 conn</span>
          </div>
          {!compact && (
            <p className="mt-1 text-xs text-[var(--tf-text-secondary)]">
              Lower CPU and memory overhead for mobile and background queues.
            </p>
          )}
        </button>
      </div>

      {/* Chunk Control Mode */}
      <div className="space-y-3 pt-1">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
          <span className="text-xs font-medium text-[var(--tf-text)]">Chunk Control Mode</span>
          <div className="inline-flex p-1 bg-[var(--tf-surface)] border border-[var(--tf-border)] rounded-lg w-fit">
            {(['automatic', 'manual'] as ChunkMode[]).map((mode) => (
              <button
                key={mode}
                type="button"
                onClick={() => update({ chunk_mode: mode })}
                className={`px-3 py-1 text-xs font-medium rounded-md capitalize transition-colors whitespace-nowrap ${
                  value.chunk_mode === mode
                    ? 'bg-[var(--tf-accent-soft)] text-[var(--tf-accent-text)]'
                    : 'text-[var(--tf-text-secondary)] hover:text-[var(--tf-text)]'
                }`}
              >
                {mode} Mode
              </button>
            ))}
          </div>
        </div>

        {value.chunk_mode === 'automatic' ? (
          <p className="text-xs text-[var(--tf-text-secondary)] bg-[var(--tf-surface)] border border-[var(--tf-border)] rounded-lg px-3.5 py-2.5">
            Engine automatically determines chunk count ({value.profile === 'max_speed' ? '4–64' : '4–16'} connections), scaling dynamically with RTT, server Range capability, CPU/memory headroom, and HTTP 429/503 backoff.
          </p>
        ) : (
          <div className="p-3.5 bg-[var(--tf-surface)] border border-[var(--tf-border)] rounded-lg space-y-3">
            <div className="flex items-center justify-between gap-4">
              <label htmlFor="manual-chunks-num" className="text-xs font-medium text-[var(--tf-text)]">
                Chunk / Connection Count (1–64)
              </label>
              <input
                id="manual-chunks-num"
                type="number"
                min={1}
                max={64}
                value={value.requested_chunks}
                onChange={(e) => handleManualCount(Number(e.target.value))}
                className="w-20 px-2.5 py-1.5 tf-input rounded-md text-xs font-mono tabular-nums text-right"
              />
            </div>

            <input
              type="range"
              min={1}
              max={64}
              value={value.requested_chunks}
              onChange={(e) => handleManualCount(Number(e.target.value))}
              aria-label="Manual chunk count slider"
              className="w-full accent-[var(--tf-accent)] cursor-pointer"
            />

            <div className="flex flex-wrap items-center gap-1.5">
              <span className="text-xs text-[var(--tf-text-secondary)] mr-1">Presets:</span>
              {MANUAL_PRESETS.map((preset) => (
                <button
                  key={preset}
                  type="button"
                  onClick={() => handleManualCount(preset)}
                  className={`px-2.5 py-1 text-xs font-mono tabular-nums rounded-md border transition-colors ${
                    value.requested_chunks === preset
                      ? 'bg-[var(--tf-accent-soft)] border-[var(--tf-accent)] text-[var(--tf-accent-text)] font-semibold'
                      : 'bg-[var(--tf-bg-secondary)] border-[var(--tf-border)] text-[var(--tf-text-secondary)] hover:text-[var(--tf-text)]'
                  }`}
                >
                  {preset}
                </button>
              ))}
            </div>
          </div>
        )}
      </div>

      {/* Collapsible Optional Advanced Configuration */}
      <div className="pt-2 border-t border-[var(--tf-border)]">
        <button
          type="button"
          onClick={() => setShowAdvanced(!showAdvanced)}
          className="inline-flex items-center gap-1.5 text-xs font-medium text-[var(--tf-text-secondary)] hover:text-[var(--tf-text)] py-1"
        >
          {showAdvanced ? <ChevronDown className="w-4 h-4" /> : <ChevronRight className="w-4 h-4" />}
          <span>Advanced Engine Configuration (Optional)</span>
        </button>

        {showAdvanced && (
          <div className="mt-3 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3.5 pt-2">
            <div className="space-y-1.5">
              <label className="block text-xs text-[var(--tf-text-secondary)]">Chunk Size Strategy</label>
              <select
                value={value.chunk_size_mode}
                onChange={(e) => update({ chunk_size_mode: e.target.value as ChunkSizeMode })}
                className="w-full px-3 py-2 tf-input rounded-lg text-xs"
              >
                <option value="automatic">Automatic (Adaptive)</option>
                <option value="manual">Manual Size (KiB)</option>
              </select>
            </div>

            {value.chunk_size_mode === 'manual' && (
              <div className="space-y-1.5">
                <label className="block text-xs text-[var(--tf-text-secondary)]">Manual Chunk Size (KiB)</label>
                <input
                  type="number"
                  min={64}
                  max={65536}
                  step={64}
                  value={value.manual_chunk_size_kb}
                  onChange={(e) =>
                    update({ manual_chunk_size_kb: Math.max(64, Math.min(65536, Number(e.target.value) || 1024)) })
                  }
                  className="w-full px-3 py-2 tf-input rounded-lg text-xs font-mono tabular-nums"
                />
              </div>
            )}

            {!hideMaxConcurrent && (
              <div className="space-y-1.5">
                <label className="block text-xs text-[var(--tf-text-secondary)]">Max Simultaneous Downloads</label>
                <input
                  type="number"
                  min={1}
                  max={12}
                  value={value.max_concurrent_downloads}
                  onChange={(e) =>
                    update({ max_concurrent_downloads: Math.max(1, Math.min(12, Number(e.target.value) || 3)) })
                  }
                  className="w-full px-3 py-2 tf-input rounded-lg text-xs font-mono tabular-nums"
                />
              </div>
            )}

            <div className="space-y-1.5">
              <label className="block text-xs text-[var(--tf-text-secondary)]">Retry Count</label>
              <input
                type="number"
                min={0}
                max={20}
                value={value.max_retries}
                onChange={(e) =>
                  update({ max_retries: Math.max(0, Math.min(20, Number(e.target.value) || 0)) })
                }
                className="w-full px-3 py-2 tf-input rounded-lg text-xs font-mono tabular-nums"
              />
            </div>

            <div className="space-y-1.5">
              <label className="block text-xs text-[var(--tf-text-secondary)]">Connection Timeout (sec)</label>
              <input
                type="number"
                min={5}
                max={120}
                value={value.connection_timeout_seconds}
                onChange={(e) =>
                  update({
                    connection_timeout_seconds: Math.max(5, Math.min(120, Number(e.target.value) || 15)),
                  })
                }
                className="w-full px-3 py-2 tf-input rounded-lg text-xs font-mono tabular-nums"
              />
            </div>

            <div className="space-y-1.5">
              <label className="block text-xs text-[var(--tf-text-secondary)]">Speed Limit (KB/s, 0 = Unlimited)</label>
              <input
                type="number"
                min={0}
                step={128}
                value={value.speed_limit_kbps}
                onChange={(e) => update({ speed_limit_kbps: Math.max(0, Number(e.target.value) || 0) })}
                className="w-full px-3 py-2 tf-input rounded-lg text-xs font-mono tabular-nums"
              />
            </div>

            <label className="sm:col-span-2 lg:col-span-3 flex items-center gap-2.5 text-xs text-[var(--tf-text)] cursor-pointer pt-1">
              <input
                type="checkbox"
                checked={value.auto_adjust_connections}
                onChange={(e) => update({ auto_adjust_connections: e.target.checked })}
                className="w-4 h-4 accent-[var(--tf-accent)] rounded"
              />
              <span>Enable automatic connection adjustment (scales down on HTTP 429/503 or resource pressure)</span>
            </label>
          </div>
        )}
      </div>
    </div>
  );
}

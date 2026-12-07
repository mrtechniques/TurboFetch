import React, { useState } from 'react';
import { ChevronDown, ChevronRight, Gauge, Info, Sliders, Zap } from 'lucide-react';
import type { ChunkMode, ChunkSizeMode, DownloadConfigValues, DownloadProfileId } from '../../types/turbofetch';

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
    <div className="bg-[#0B1325] border border-[#1E2E4E] rounded-xl p-4 sm:p-5 space-y-4">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <Sliders className="w-4 h-4 text-cyan-400 shrink-0" />
          <h3 className="font-display text-sm font-semibold text-slate-100">
            Download Configuration
          </h3>
        </div>
        <span className="text-xs font-mono text-slate-400">
          {value.chunk_mode === 'automatic'
            ? value.profile === 'max_speed'
              ? 'Automatic · 4–64 connections'
              : 'Automatic · 4–16 connections'
            : `Manual · ${value.requested_chunks} connections`}
        </span>
      </div>

      {liveMetrics && (
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 text-xs font-mono tabular-nums p-3 rounded-lg bg-[#070D1A] border border-[#1E2E4E]">
          <div>
            <div className="text-slate-500">Current Chunks</div>
            <div className="text-slate-100 mt-0.5">{liveMetrics.effectiveChunks} allocated</div>
          </div>
          <div>
            <div className="text-slate-500">Active Connections</div>
            <div className="text-cyan-300 mt-0.5">{liveMetrics.activeConnections} running</div>
          </div>
          <div>
            <div className="text-slate-500">Chunk Progress</div>
            <div className="text-slate-100 mt-0.5">
              {liveMetrics.completedChunks}/{liveMetrics.totalChunks} done
            </div>
          </div>
          <div>
            <div className="text-slate-500">Total File Progress</div>
            <div className="text-emerald-400 mt-0.5">{liveMetrics.fileProgressPercent}%</div>
          </div>
        </div>
      )}

      {isActiveTransfer && (
        <div className="p-3 rounded-lg bg-[#070D1A] border border-cyan-500/30 text-xs text-cyan-200 flex items-start gap-2">
          <Info className="w-4 h-4 text-cyan-400 shrink-0 mt-0.5" />
          <span>
            Active transfer safety: changing settings updates concurrency limits, retries, and speed limits without altering existing chunk boundaries or invalidating completed chunks.
          </span>
        </div>
      )}

      {constraintNotice && (
        <div className="p-3 rounded-lg bg-amber-950/30 border border-amber-500/40 text-xs text-amber-200 flex items-start gap-2">
          <Info className="w-4 h-4 text-amber-400 shrink-0 mt-0.5" />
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
              ? 'bg-[#152544] border-cyan-400/60'
              : 'bg-[#070D1A] border-[#1E2E4E] hover:border-slate-600'
          }`}
        >
          <div className="flex items-center justify-between">
            <span className="inline-flex items-center gap-2 text-xs font-semibold text-slate-100">
              <Zap className="w-3.5 h-3.5 text-cyan-400" />
              Maximum Speed
            </span>
            <span className="font-mono text-xs text-cyan-300">4–64 conn</span>
          </div>
          {!compact && (
            <p className="mt-1 text-xs text-slate-400">
              Throughput-oriented scheduling with aggressive adaptive scaling.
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
              ? 'bg-[#152544] border-cyan-400/60'
              : 'bg-[#070D1A] border-[#1E2E4E] hover:border-slate-600'
          }`}
        >
          <div className="flex items-center justify-between">
            <span className="inline-flex items-center gap-2 text-xs font-semibold text-slate-100">
              <Gauge className="w-3.5 h-3.5 text-blue-400" />
              Balanced
            </span>
            <span className="font-mono text-xs text-blue-300">4–16 conn</span>
          </div>
          {!compact && (
            <p className="mt-1 text-xs text-slate-400">
              Lower CPU and memory overhead for mobile and background tasks.
            </p>
          )}
        </button>
      </div>

      {/* Chunk Control Mode */}
      <div className="space-y-3 pt-1">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
          <span className="text-xs font-medium text-slate-200">Chunk Control Mode</span>
          <div className="inline-flex p-1 bg-[#070D1A] border border-[#1E2E4E] rounded-lg w-fit">
            {(['automatic', 'manual'] as ChunkMode[]).map((mode) => (
              <button
                key={mode}
                type="button"
                onClick={() => update({ chunk_mode: mode })}
                className={`px-3 py-1.5 text-xs font-medium rounded-md capitalize transition-colors whitespace-nowrap ${
                  value.chunk_mode === mode
                    ? 'bg-[#152544] text-cyan-300'
                    : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                {mode} Mode
              </button>
            ))}
          </div>
        </div>

        {value.chunk_mode === 'automatic' ? (
          <p className="text-xs text-slate-400 bg-[#070D1A] border border-[#1E2E4E] rounded-lg px-3.5 py-2.5">
            Engine automatically determines chunk count ({value.profile === 'max_speed' ? '4–64' : '4–16'} connections), scaling dynamically with RTT, server Range capability, CPU/memory headroom, and HTTP 429/503 backoff.
          </p>
        ) : (
          <div className="p-3.5 bg-[#070D1A] border border-[#1E2E4E] rounded-lg space-y-3">
            <div className="flex items-center justify-between gap-4">
              <label htmlFor="manual-chunks-num" className="text-xs font-medium text-slate-200">
                Chunk / Connection Count (1–64)
              </label>
              <input
                id="manual-chunks-num"
                type="number"
                min={1}
                max={64}
                value={value.requested_chunks}
                onChange={(e) => handleManualCount(Number(e.target.value))}
                className="w-20 px-2.5 py-1.5 bg-[#101A30] border border-[#1E2E4E] rounded-md text-xs font-mono tabular-nums text-cyan-300 text-right focus:outline-none focus:border-cyan-400"
              />
            </div>

            <input
              type="range"
              min={1}
              max={64}
              value={value.requested_chunks}
              onChange={(e) => handleManualCount(Number(e.target.value))}
              aria-label="Manual chunk count slider"
              className="w-full accent-cyan-400 cursor-pointer"
            />

            <div className="flex flex-wrap items-center gap-1.5">
              <span className="text-xs text-slate-400 mr-1">Presets:</span>
              {MANUAL_PRESETS.map((preset) => (
                <button
                  key={preset}
                  type="button"
                  onClick={() => handleManualCount(preset)}
                  className={`px-2.5 py-1 text-xs font-mono tabular-nums rounded-md border transition-colors ${
                    value.requested_chunks === preset
                      ? 'bg-[#152544] border-cyan-400/60 text-cyan-300'
                      : 'bg-[#101A30] border-[#1E2E4E] text-slate-300 hover:border-slate-500'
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
      <div className="pt-1 border-t border-[#1E2E4E]">
        <button
          type="button"
          onClick={() => setShowAdvanced(!showAdvanced)}
          className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-300 hover:text-cyan-300 py-1"
        >
          {showAdvanced ? <ChevronDown className="w-4 h-4" /> : <ChevronRight className="w-4 h-4" />}
          <span>Advanced Engine Configuration (Optional)</span>
        </button>

        {showAdvanced && (
          <div className="mt-3 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3.5 pt-2">
            <div className="space-y-1.5">
              <label className="block text-xs text-slate-400">Chunk Size Strategy</label>
              <select
                value={value.chunk_size_mode}
                onChange={(e) => update({ chunk_size_mode: e.target.value as ChunkSizeMode })}
                className="w-full px-3 py-2 bg-[#070D1A] border border-[#1E2E4E] rounded-lg text-xs text-slate-100 focus:outline-none focus:border-cyan-400"
              >
                <option value="automatic">Automatic (Adaptive)</option>
                <option value="manual">Manual Size (KiB)</option>
              </select>
            </div>

            {value.chunk_size_mode === 'manual' && (
              <div className="space-y-1.5">
                <label className="block text-xs text-slate-400">Manual Chunk Size (KiB)</label>
                <input
                  type="number"
                  min={64}
                  max={65536}
                  step={64}
                  value={value.manual_chunk_size_kb}
                  onChange={(e) =>
                    update({ manual_chunk_size_kb: Math.max(64, Math.min(65536, Number(e.target.value) || 1024)) })
                  }
                  className="w-full px-3 py-2 bg-[#070D1A] border border-[#1E2E4E] rounded-lg text-xs font-mono tabular-nums text-slate-100 focus:outline-none focus:border-cyan-400"
                />
              </div>
            )}

            {!hideMaxConcurrent && (
              <div className="space-y-1.5">
                <label className="block text-xs text-slate-400">Max Simultaneous Downloads</label>
                <input
                  type="number"
                  min={1}
                  max={12}
                  value={value.max_concurrent_downloads}
                  onChange={(e) =>
                    update({ max_concurrent_downloads: Math.max(1, Math.min(12, Number(e.target.value) || 3)) })
                  }
                  className="w-full px-3 py-2 bg-[#070D1A] border border-[#1E2E4E] rounded-lg text-xs font-mono tabular-nums text-slate-100 focus:outline-none focus:border-cyan-400"
                />
              </div>
            )}

            <div className="space-y-1.5">
              <label className="block text-xs text-slate-400">Retry Count</label>
              <input
                type="number"
                min={0}
                max={20}
                value={value.max_retries}
                onChange={(e) =>
                  update({ max_retries: Math.max(0, Math.min(20, Number(e.target.value) || 0)) })
                }
                className="w-full px-3 py-2 bg-[#070D1A] border border-[#1E2E4E] rounded-lg text-xs font-mono tabular-nums text-slate-100 focus:outline-none focus:border-cyan-400"
              />
            </div>

            <div className="space-y-1.5">
              <label className="block text-xs text-slate-400">Connection Timeout (sec)</label>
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
                className="w-full px-3 py-2 bg-[#070D1A] border border-[#1E2E4E] rounded-lg text-xs font-mono tabular-nums text-slate-100 focus:outline-none focus:border-cyan-400"
              />
            </div>

            <div className="space-y-1.5">
              <label className="block text-xs text-slate-400">Speed Limit (KB/s, 0 = Unlimited)</label>
              <input
                type="number"
                min={0}
                step={128}
                value={value.speed_limit_kbps}
                onChange={(e) => update({ speed_limit_kbps: Math.max(0, Number(e.target.value) || 0) })}
                className="w-full px-3 py-2 bg-[#070D1A] border border-[#1E2E4E] rounded-lg text-xs font-mono tabular-nums text-slate-100 focus:outline-none focus:border-cyan-400"
              />
            </div>

            <label className="sm:col-span-2 lg:col-span-3 flex items-center gap-2.5 text-xs text-slate-300 cursor-pointer pt-1">
              <input
                type="checkbox"
                checked={value.auto_adjust_connections}
                onChange={(e) => update({ auto_adjust_connections: e.target.checked })}
                className="w-4 h-4 accent-cyan-400 rounded"
              />
              <span>Enable automatic connection adjustment (scales down on HTTP 429/503 or resource pressure)</span>
            </label>
          </div>
        )}
      </div>
    </div>
  );
}

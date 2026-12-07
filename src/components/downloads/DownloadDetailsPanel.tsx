import React, { useState } from 'react';
import {
  formatBytes,
  formatDuration,
  formatEta,
  formatSpeed,
  formatTimestamp,
  type ChunkRecord,
  type DownloadConfigValues,
  type DownloadEventRecord,
  type DownloadJob,
  type SpeedSampleRecord,
} from '../../types/turbofetch';
import { apiClient } from '../../services/apiClient';
import { ChunkMonitorPanel } from './ChunkMonitorPanel';
import { DownloadConfigurationPanel } from './DownloadConfigurationPanel';

interface DownloadDetailsPanelProps {
  job: DownloadJob;
  chunks: ChunkRecord[];
  events: DownloadEventRecord[];
  samples: SpeedSampleRecord[];
  onRefresh: () => void;
}

export function DownloadDetailsPanel({
  job,
  chunks,
  events,
  samples,
  onRefresh,
}: DownloadDetailsPanelProps) {
  const [config, setConfig] = useState<DownloadConfigValues>({
    profile: job.profile,
    chunk_mode: job.chunk_mode || 'automatic',
    requested_chunks: job.requested_chunks || 8,
    chunk_size_mode: job.chunk_size_mode || 'automatic',
    manual_chunk_size_kb: job.manual_chunk_size_kb || 1024,
    max_concurrent_downloads: 3,
    max_retries: job.max_retries ?? 5,
    connection_timeout_seconds: job.connection_timeout_seconds ?? 15,
    speed_limit_kbps: job.speed_limit_kbps ?? 0,
    auto_adjust_connections: Boolean(job.auto_adjust_connections ?? 1),
  });
  const [savingConfig, setSavingConfig] = useState(false);

  const remainingBytes =
    job.total_bytes && job.total_bytes > 0
      ? Math.max(0, job.total_bytes - job.downloaded_bytes)
      : null;

  const pct =
    job.total_bytes && job.total_bytes > 0
      ? Math.min(100, Math.round((job.downloaded_bytes / job.total_bytes) * 100))
      : job.status === 'completed'
        ? 100
        : 0;

  const handleSaveConfig = async () => {
    setSavingConfig(true);
    try {
      await apiClient.updateJobConfig(job.id, {
        profile: config.profile,
        chunk_mode: config.chunk_mode,
        requested_chunks: config.requested_chunks,
        chunk_size_mode: config.chunk_size_mode,
        manual_chunk_size_kb: config.manual_chunk_size_kb,
        max_retries: config.max_retries,
        connection_timeout_seconds: config.connection_timeout_seconds,
        speed_limit_kbps: config.speed_limit_kbps,
        auto_adjust_connections: config.auto_adjust_connections,
      });
      onRefresh();
    } finally {
      setSavingConfig(false);
    }
  };

  const handleRetryFailedChunks = async () => {
    await apiClient.retryFailedChunks(job.id);
    onRefresh();
  };

  // Real SVG speed graph from persisted download_speed_samples
  const maxSampleSpeed = Math.max(1024, ...samples.map((s) => s.speed_bps));
  const width = 560;
  const height = 100;
  const polyline =
    samples.length > 1
      ? samples
          .map((s, idx) => {
            const x = (idx / (samples.length - 1)) * width;
            const y = height - (s.speed_bps / maxSampleSpeed) * (height - 14) - 7;
            return `${x.toFixed(1)},${y.toFixed(1)}`;
          })
          .join(' ')
      : `0,${height - 7} ${width},${height - 7}`;

  return (
    <div className="pt-4 mt-3 border-t border-[#1E2E4E] space-y-5">
      {/* Live Download Statistics Grid */}
      <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-6 gap-3 text-xs">
        <div className="p-3 rounded-lg bg-[#070D1A] border border-[#1E2E4E]">
          <div className="text-slate-400">Live Speed</div>
          <div className="mt-1 font-mono tabular-nums font-semibold text-cyan-300">
            {formatSpeed(job.speed_bps)}
          </div>
        </div>
        <div className="p-3 rounded-lg bg-[#070D1A] border border-[#1E2E4E]">
          <div className="text-slate-400">Average Speed</div>
          <div className="mt-1 font-mono tabular-nums font-semibold text-slate-100">
            {formatSpeed(job.average_speed_bps)}
          </div>
        </div>
        <div className="p-3 rounded-lg bg-[#070D1A] border border-[#1E2E4E]">
          <div className="text-slate-400">Peak Speed</div>
          <div className="mt-1 font-mono tabular-nums font-semibold text-slate-100">
            {formatSpeed(job.peak_speed_bps)}
          </div>
        </div>
        <div className="p-3 rounded-lg bg-[#070D1A] border border-[#1E2E4E]">
          <div className="text-slate-400">ETA</div>
          <div className="mt-1 font-mono tabular-nums font-semibold text-slate-100">
            {formatEta(job.total_bytes, job.downloaded_bytes, job.speed_bps)}
          </div>
        </div>
        <div className="p-3 rounded-lg bg-[#070D1A] border border-[#1E2E4E]">
          <div className="text-slate-400">Active Elapsed</div>
          <div className="mt-1 font-mono tabular-nums font-semibold text-slate-100">
            {formatDuration(job.active_elapsed_seconds)}
          </div>
        </div>
        <div className="p-3 rounded-lg bg-[#070D1A] border border-[#1E2E4E]">
          <div className="text-slate-400">Wall-Clock / Verify</div>
          <div className="mt-1 font-mono tabular-nums font-semibold text-slate-100">
            {formatDuration(job.wall_clock_seconds)} / {job.verification_duration_seconds.toFixed(1)}s
          </div>
        </div>
      </div>

      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs font-mono tabular-nums text-slate-300">
        <div>Downloaded: {formatBytes(job.downloaded_bytes)} ({pct}%)</div>
        <div>Remaining: {remainingBytes !== null ? formatBytes(remainingBytes) : 'Unknown'}</div>
        <div>
          Connections: {job.active_connections} / {job.effective_chunks} ({job.chunk_mode})
        </div>
        <div>
          Health: {job.health_status} · HTTP {job.http_status ?? '—'} · Retries {job.retry_count}
        </div>
      </div>

      {/* Live Speed Graph */}
      <div className="p-3 rounded-lg bg-[#070D1A] border border-[#1E2E4E]">
        <div className="flex items-center justify-between text-xs mb-2">
          <span className="font-medium text-slate-300">Live Speed Telemetry Graph</span>
          <span className="font-mono text-slate-400">{samples.length} measured engine samples</span>
        </div>
        <svg viewBox={`0 0 ${width} ${height}`} className="w-full h-24">
          <polyline
            fill="none"
            stroke="#22D3EE"
            strokeWidth="2"
            strokeLinejoin="round"
            points={polyline}
          />
        </svg>
      </div>

      {/* Individual Chunk Monitor */}
      <ChunkMonitorPanel chunks={chunks} onRetryFailedChunks={handleRetryFailedChunks} />

      {/* Safe Mid-Download Configuration */}
      <div className="space-y-2">
        <DownloadConfigurationPanel
          value={config}
          onChange={setConfig}
          constraintNotice={job.constraint_notice}
          isActiveTransfer={['downloading', 'paused', 'probing'].includes(job.status)}
          hideMaxConcurrent
          compact
        />
        <div className="flex justify-end">
          <button
            type="button"
            onClick={handleSaveConfig}
            disabled={savingConfig}
            className="px-4 py-2 bg-[#152544] hover:bg-[#1C3159] border border-cyan-500/40 text-xs font-medium text-cyan-300 rounded-lg whitespace-nowrap"
          >
            {savingConfig ? 'Applying...' : 'Apply Download Configuration'}
          </button>
        </div>
      </div>

      {/* Errors & Recovery Events */}
      {events.length > 0 && (
        <div className="space-y-2">
          <h4 className="font-display text-xs font-semibold text-slate-200">
            Transfer Events & Recovery Log
          </h4>
          <div className="bg-[#070D1A] border border-[#1E2E4E] rounded-lg divide-y divide-[#1E2E4E] max-h-40 overflow-y-auto text-xs font-mono">
            {events.map((ev) => (
              <div key={ev.id} className="px-3 py-2 flex items-center justify-between gap-3">
                <span className="text-slate-300 truncate">{ev.message}</span>
                <span className="text-slate-500 shrink-0">{formatTimestamp(ev.created_at)}</span>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}

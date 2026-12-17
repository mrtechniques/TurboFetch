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
import {
  controlLocalPythonEngine,
  updateLocalPythonEngineConfig,
} from '../../services/localEngineClient';
import { ChunkMonitorPanel } from './ChunkMonitorPanel';
import { DownloadConfigurationPanel } from './DownloadConfigurationPanel';
import { deriveAnimationState } from '../../animations/turbofetchAnimationStates';
import { TurboFetchTransferVisualizer } from '../animations/TurboFetchTransferVisualizer';
import { ChunkStreamVisualizer } from '../animations/ChunkStreamVisualizer';

interface DownloadDetailsPanelProps {
  job: DownloadJob;
  chunks: ChunkRecord[];
  events: DownloadEventRecord[];
  samples: SpeedSampleRecord[];
  localEngineReachable: boolean;
  localEngineUrl: string;
  onRefresh: () => void;
}

export function DownloadDetailsPanel({
  job,
  chunks,
  events,
  samples,
  localEngineReachable,
  localEngineUrl,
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

      if (job.execution_target === 'local_python_engine' && localEngineReachable) {
        await updateLocalPythonEngineConfig(localEngineUrl, job.id, {
          chunk_mode: config.chunk_mode,
          requested_chunks: config.requested_chunks,
          max_retries: config.max_retries,
          connection_timeout_seconds: config.connection_timeout_seconds,
          speed_limit_kbps: config.speed_limit_kbps,
          auto_adjust_connections: config.auto_adjust_connections,
        });
      }

      onRefresh();
    } finally {
      setSavingConfig(false);
    }
  };

  const handleRetryFailedChunks = async () => {
    if (job.execution_target === 'local_python_engine' && localEngineReachable) {
      await controlLocalPythonEngine(localEngineUrl, job.id, 'retry-chunks');
    }
    await apiClient.retryFailedChunks(job.id);
    onRefresh();
  };

  const maxSampleSpeed = Math.max(1024, ...samples.map((s) => s.speed_bps));
  const maxSampleBytes = Math.max(
    1,
    job.total_bytes || 0,
    ...samples.map((s) => s.downloaded_bytes),
    job.downloaded_bytes
  );
  const width = 560;
  const height = 100;
  const speedPolyline =
    samples.length > 1
      ? samples
          .map((s, idx) => {
            const x = (idx / (samples.length - 1)) * width;
            const y = height - (s.speed_bps / maxSampleSpeed) * (height - 14) - 7;
            return `${x.toFixed(1)},${y.toFixed(1)}`;
          })
          .join(' ')
      : `0,${height - 7} ${width},${height - 7}`;

  const progressPolyline =
    samples.length > 1
      ? samples
          .map((s, idx) => {
            const x = (idx / (samples.length - 1)) * width;
            const y = height - (s.downloaded_bytes / maxSampleBytes) * (height - 14) - 7;
            return `${x.toFixed(1)},${y.toFixed(1)}`;
          })
          .join(' ')
      : `0,${height - 7} ${width},${height - 7}`;

  const animState = deriveAnimationState(job, chunks, events);

  return (
    <div className="pt-4 mt-3 border-t border-[var(--tf-border)] space-y-5">
      {/* Branded Engine-Driven Transfer Visualizer */}
      <TurboFetchTransferVisualizer
        state={animState}
        progressPercent={pct}
        logicalChunks={chunks.length || job.requested_chunks || 1}
        activeConnections={job.active_connections}
        variant="detailed"
      />

      {/* Per-Chunk Animated Data Streams */}
      <ChunkStreamVisualizer
        chunks={chunks}
        configuredChunks={job.requested_chunks || 1}
        activeConnections={job.active_connections}
      />

      {/* Live Download Statistics Grid */}
      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3 text-xs">
        <div className="p-3 rounded-lg bg-[var(--tf-bg-secondary)] border border-[var(--tf-border)]">
          <div className="text-[var(--tf-text-secondary)]">Live Speed</div>
          <div className="mt-1 font-mono tabular-nums font-semibold text-[var(--tf-accent)]">
            {formatSpeed(job.speed_bps)}
          </div>
        </div>
        <div className="p-3 rounded-lg bg-[var(--tf-bg-secondary)] border border-[var(--tf-border)]">
          <div className="text-[var(--tf-text-secondary)]">Average Speed</div>
          <div className="mt-1 font-mono tabular-nums font-semibold text-[var(--tf-text)]">
            {formatSpeed(job.average_speed_bps)}
          </div>
        </div>
        <div className="p-3 rounded-lg bg-[var(--tf-bg-secondary)] border border-[var(--tf-border)]">
          <div className="text-[var(--tf-text-secondary)]">Peak Speed</div>
          <div className="mt-1 font-mono tabular-nums font-semibold text-[var(--tf-text)]">
            {formatSpeed(job.peak_speed_bps)}
          </div>
        </div>
        <div className="p-3 rounded-lg bg-[var(--tf-bg-secondary)] border border-[var(--tf-border)]">
          <div className="text-[var(--tf-text-secondary)]">ETA</div>
          <div className="mt-1 font-mono tabular-nums font-semibold text-[var(--tf-text)]">
            {formatEta(job.total_bytes, job.downloaded_bytes, job.speed_bps)}
          </div>
        </div>
        <div className="p-3 rounded-lg bg-[var(--tf-bg-secondary)] border border-[var(--tf-border)]">
          <div className="text-[var(--tf-text-secondary)]">Active Elapsed</div>
          <div className="mt-1 font-mono tabular-nums font-semibold text-[var(--tf-text)]">
            {formatDuration(job.active_elapsed_seconds)}
          </div>
        </div>
        <div className="p-3 rounded-lg bg-[var(--tf-bg-secondary)] border border-[var(--tf-border)]">
          <div className="text-[var(--tf-text-secondary)]">Wall-Clock / Verify</div>
          <div className="mt-1 font-mono tabular-nums font-semibold text-[var(--tf-text)]">
            {formatDuration(job.wall_clock_seconds)} / {job.verification_duration_seconds.toFixed(1)}s
          </div>
        </div>
      </div>

      {/* Source Server Response Information */}
      <div className="p-3.5 rounded-lg bg-[var(--tf-bg-secondary)] border border-[var(--tf-border)] grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3 text-xs font-mono">
        <div>
          <div className="text-[var(--tf-text-secondary)]">HTTP Status</div>
          <div className="text-[var(--tf-text)] mt-0.5">{job.http_status ?? 'Pending'}</div>
        </div>
        <div>
          <div className="text-[var(--tf-text-secondary)]">Range Support</div>
          <div className="text-[var(--tf-text)] mt-0.5">
            {job.supports_ranges ? '206 Partial Content' : 'Single-Stream'}
          </div>
        </div>
        <div>
          <div className="text-[var(--tf-text-secondary)]">Content-Type</div>
          <div className="text-[var(--tf-text)] mt-0.5 truncate" title={job.content_type || undefined}>
            {job.content_type || 'Unknown'}
          </div>
        </div>
        <div>
          <div className="text-[var(--tf-text-secondary)]">ETag</div>
          <div className="text-[var(--tf-text)] mt-0.5 truncate" title={job.etag || undefined}>
            {job.etag || 'None'}
          </div>
        </div>
        <div>
          <div className="text-[var(--tf-text-secondary)]">Last-Modified</div>
          <div className="text-[var(--tf-text)] mt-0.5 truncate" title={job.last_modified || undefined}>
            {job.last_modified || 'None'}
          </div>
        </div>
        <div>
          <div className="text-[var(--tf-text-secondary)]">Verification</div>
          <div className="text-[var(--tf-text)] mt-0.5">{job.verification_status}</div>
        </div>
      </div>

      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs font-mono tabular-nums text-[var(--tf-text-secondary)]">
        <div>
          Downloaded: <span className="text-[var(--tf-text)]">{formatBytes(job.downloaded_bytes)} ({pct}%)</span>
        </div>
        <div>
          Remaining:{' '}
          <span className="text-[var(--tf-text)]">
            {remainingBytes !== null ? formatBytes(remainingBytes) : 'Unknown'}
          </span>
        </div>
        <div>
          Connections:{' '}
          <span className="text-[var(--tf-text)]">
            {job.active_connections} active · {job.requested_chunks} configured ({job.chunk_mode})
          </span>
        </div>
        <div>
          Health:{' '}
          <span className="text-[var(--tf-text)]">
            {job.health_status} · Retries {job.retry_count} · Failures {job.failure_count}
          </span>
        </div>
      </div>

      {/* Live Speed & Download Progress Graphs */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <div className="p-3.5 rounded-lg bg-[var(--tf-bg-secondary)] border border-[var(--tf-border)]">
          <div className="flex items-center justify-between text-xs mb-2">
            <span className="font-medium text-[var(--tf-text)]">Live Speed Telemetry Graph</span>
            <span className="font-mono text-[var(--tf-text-secondary)]">{samples.length} engine samples</span>
          </div>
          <svg viewBox={`0 0 ${width} ${height}`} className="w-full h-24">
            <line x1="0" y1={height * 0.5} x2={width} y2={height * 0.5} stroke="var(--tf-border)" strokeDasharray="3 4" />
            <polyline
              fill="none"
              stroke="var(--tf-accent)"
              strokeWidth="2"
              strokeLinejoin="round"
              points={speedPolyline}
            />
          </svg>
        </div>

        <div className="p-3.5 rounded-lg bg-[var(--tf-bg-secondary)] border border-[var(--tf-border)]">
          <div className="flex items-center justify-between text-xs mb-2">
            <span className="font-medium text-[var(--tf-text)]">Download Progress Curve</span>
            <span className="font-mono text-[var(--tf-text-secondary)]">
              {formatBytes(job.downloaded_bytes)} / {formatBytes(job.total_bytes)}
            </span>
          </div>
          <svg viewBox={`0 0 ${width} ${height}`} className="w-full h-24">
            <line x1="0" y1={height * 0.5} x2={width} y2={height * 0.5} stroke="var(--tf-border)" strokeDasharray="3 4" />
            <polyline
              fill="none"
              stroke="var(--tf-success)"
              strokeWidth="2"
              strokeLinejoin="round"
              points={progressPolyline}
            />
          </svg>
        </div>
      </div>

      {/* Individual Chunk Monitor */}
      <ChunkMonitorPanel chunks={chunks} onRetryFailedChunks={handleRetryFailedChunks} />

      {/* Safe Mid-Download Configuration */}
      <div className="space-y-2">
        <DownloadConfigurationPanel
          value={config}
          onChange={setConfig}
          constraintNotice={job.constraint_notice}
          liveMetrics={{
            activeConnections: job.active_connections,
            effectiveChunks: job.effective_chunks,
            completedChunks: chunks.filter((c) => c.status === 'COMPLETED').length,
            totalChunks: chunks.length || job.effective_chunks,
            fileProgressPercent: pct,
          }}
          isActiveTransfer={['downloading', 'paused', 'probing'].includes(job.status)}
          hideMaxConcurrent
          compact
        />
        <div className="flex justify-end">
          <button
            type="button"
            onClick={handleSaveConfig}
            disabled={savingConfig}
            className="px-4 py-2 bg-[var(--tf-accent)] hover:bg-[var(--tf-accent-hover)] text-white text-xs font-medium rounded-lg whitespace-nowrap"
          >
            {savingConfig ? 'Applying...' : 'Apply Download Configuration'}
          </button>
        </div>
      </div>

      {/* Errors & Recovery Events */}
      {events.length > 0 && (
        <div className="space-y-2">
          <h4 className="text-xs font-semibold text-[var(--tf-text)]">
            Transfer Events & Recovery Log
          </h4>
          <div className="bg-[var(--tf-bg-secondary)] border border-[var(--tf-border)] rounded-lg divide-y divide-[var(--tf-border)] max-h-40 overflow-y-auto text-xs font-mono">
            {events.map((ev) => (
              <div key={ev.id} className="px-3 py-2 flex items-center justify-between gap-3">
                <span className="text-[var(--tf-text)] truncate">{ev.message}</span>
                <span className="text-[var(--tf-text-secondary)] shrink-0">{formatTimestamp(ev.created_at)}</span>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}

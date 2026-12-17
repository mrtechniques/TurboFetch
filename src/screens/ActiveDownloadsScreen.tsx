import React, { useState } from 'react';
import {
  ChevronDown,
  ChevronRight,
  Copy,
  Pause,
  Play,
  Plus,
  RefreshCw,
  RotateCcw,
  Trash2,
  X,
} from 'lucide-react';
import {
  formatBytes,
  formatDuration,
  formatEta,
  formatSpeed,
  type ChunkRecord,
  type DownloadEventRecord,
  type DownloadJob,
  type ScreenId,
  type SpeedSampleRecord,
} from '../types/turbofetch';
import { StatusText } from '../components/common/StatusText';
import { DownloadDetailsPanel } from '../components/downloads/DownloadDetailsPanel';
import { deriveAnimationState } from '../animations/turbofetchAnimationStates';
import { TurboFetchTransferVisualizer } from '../components/animations/TurboFetchTransferVisualizer';

interface ActiveDownloadsScreenProps {
  jobs: DownloadJob[];
  chunksByJob: Record<string, ChunkRecord[]>;
  eventsByJob: Record<string, DownloadEventRecord[]>;
  samplesByJob: Record<string, SpeedSampleRecord[]>;
  localEngineReachable: boolean;
  localEngineUrl: string;
  onJobAction: (id: string, action: 'pause' | 'resume' | 'cancel' | 'retry' | 'restart') => void;
  onDeleteJob: (id: string) => void;
  onRefresh: () => void;
  onNavigate: (screen: ScreenId) => void;
}

export function ActiveDownloadsScreen({
  jobs,
  chunksByJob,
  eventsByJob,
  samplesByJob,
  localEngineReachable,
  localEngineUrl,
  onJobAction,
  onDeleteJob,
  onRefresh,
  onNavigate,
}: ActiveDownloadsScreenProps) {
  const [filter, setFilter] = useState<'all' | 'downloading' | 'paused' | 'failed'>('all');
  const [expandedJobId, setExpandedJobId] = useState<string | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);

  const activeScope = jobs.filter((j) =>
    ['downloading', 'probing', 'verifying', 'paused', 'failed'].includes(j.status)
  );
  const filtered = activeScope.filter((j) => (filter === 'all' ? true : j.status === filter));

  const copySourceUrl = async (job: DownloadJob) => {
    await navigator.clipboard.writeText(job.url);
    setCopiedId(job.id);
    setTimeout(() => setCopiedId(null), 1500);
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="flex items-center gap-1 p-1 bg-[var(--tf-surface)] border border-[var(--tf-border)] rounded-lg w-fit">
          {(['all', 'downloading', 'paused', 'failed'] as const).map((tab) => (
            <button
              key={tab}
              type="button"
              onClick={() => setFilter(tab)}
              className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors capitalize whitespace-nowrap ${
                filter === tab
                  ? 'bg-[var(--tf-accent-soft)] text-[var(--tf-accent-text)]'
                  : 'text-[var(--tf-text-secondary)] hover:text-[var(--tf-text)]'
              }`}
            >
              {tab}
            </button>
          ))}
        </div>

        <button
          type="button"
          onClick={() => onNavigate('new-download')}
          className="inline-flex items-center gap-2 px-4 py-2 bg-[var(--tf-accent)] hover:bg-[var(--tf-accent-hover)] text-white text-xs font-medium rounded-lg transition-colors whitespace-nowrap w-fit"
        >
          <Plus className="w-3.5 h-3.5" />
          <span>Add Transfer</span>
        </button>
      </div>

      {filtered.length === 0 ? (
        <div className="bg-[var(--tf-surface)] border border-[var(--tf-border)] rounded-xl px-6 py-14 text-center">
          <p className="text-sm font-medium text-[var(--tf-text)]">
            No active transfers match this filter
          </p>
          <p className="text-xs text-[var(--tf-text-secondary)] mt-1">
            Start a new download or resume a queued transfer to monitor live chunk progress and connection throughput.
          </p>
        </div>
      ) : (
        <div className="bg-[var(--tf-surface)] border border-[var(--tf-border)] rounded-xl divide-y divide-[var(--tf-border)]">
          {filtered.map((job) => {
            const pct =
              job.total_bytes && job.total_bytes > 0
                ? Math.min(100, Math.round((job.downloaded_bytes / job.total_bytes) * 100))
                : 0;
            const remainingBytes =
              job.total_bytes && job.total_bytes > 0
                ? Math.max(0, job.total_bytes - job.downloaded_bytes)
                : null;
            const chunks = chunksByJob[job.id] || [];
            const completedChunks = chunks.filter((c) => c.status === 'COMPLETED').length;
            const activeChunks = chunks.filter(
              (c) => c.status === 'DOWNLOADING' || c.status === 'CONNECTING'
            ).length;
            const pendingChunks = chunks.filter(
              (c) => c.status === 'PENDING' || c.status === 'PAUSED'
            ).length;
            const failedChunks = chunks.filter((c) => c.status === 'FAILED').length;
            const isExpanded = expandedJobId === job.id;
            const animState = deriveAnimationState(job, chunks, eventsByJob[job.id] || []);

            return (
              <div key={job.id} className="p-4 sm:p-5 space-y-3">
                <div className="flex flex-col xl:flex-row xl:items-center justify-between gap-4">
                  <div className="flex items-start gap-3.5 min-w-0 flex-1">
                    <TurboFetchTransferVisualizer
                      state={animState}
                      progressPercent={pct}
                      logicalChunks={chunks.length || job.requested_chunks || 1}
                      activeConnections={job.active_connections}
                      variant="compact"
                    />
                    <div className="min-w-0 flex-1 space-y-1">
                    <div className="flex items-center gap-3 flex-wrap">
                      <h3 className="text-sm font-semibold text-[var(--tf-text)] truncate max-w-xl">
                        {job.filename}
                      </h3>
                      <StatusText status={job.status} />
                      <span className="text-xs font-mono text-[var(--tf-text-secondary)]">
                        Health: {job.health_status}
                      </span>
                    </div>
                    <div className="text-xs text-[var(--tf-text-secondary)] font-mono truncate">
                      {job.url}
                    </div>

                    <div className="flex flex-wrap items-center gap-2 text-xs text-[var(--tf-text)] font-mono tabular-nums pt-0.5">
                      <span>
                        {formatBytes(job.downloaded_bytes)} / {formatBytes(job.total_bytes)} ({pct}%)
                      </span>
                      <span className="text-[var(--tf-border)]" aria-hidden="true">·</span>
                      <span>
                        Remaining {remainingBytes !== null ? formatBytes(remainingBytes) : 'Unknown'}
                      </span>
                      <span className="text-[var(--tf-border)]" aria-hidden="true">·</span>
                      <span>
                        {job.active_connections} active · {job.requested_chunks} configured ({job.chunk_mode})
                      </span>
                      <span className="text-[var(--tf-border)]" aria-hidden="true">·</span>
                      <span>{job.profile === 'max_speed' ? 'Maximum Speed' : 'Balanced'}</span>
                      <span className="text-[var(--tf-border)]" aria-hidden="true">·</span>
                      <span>Elapsed {formatDuration(job.active_elapsed_seconds)}</span>
                    </div>

                    <div className="flex flex-wrap items-center gap-2 text-[11px] font-mono tabular-nums text-[var(--tf-text-secondary)]">
                      <span>Avg {formatSpeed(job.average_speed_bps)}</span>
                      <span className="text-[var(--tf-border)]" aria-hidden="true">·</span>
                      <span>Peak {formatSpeed(job.peak_speed_bps)}</span>
                      <span className="text-[var(--tf-border)]" aria-hidden="true">·</span>
                      <span>
                        Chunks: {completedChunks} done, {activeChunks} active, {pendingChunks} pending,{' '}
                        {failedChunks} failed
                      </span>
                    </div>
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center justify-between xl:justify-end gap-4 shrink-0">
                    <div className="text-left xl:text-right font-mono tabular-nums">
                      <div className="text-sm font-semibold text-[var(--tf-accent)]">
                        {formatSpeed(job.speed_bps)}
                      </div>
                      <div className="text-xs text-[var(--tf-text-secondary)]">
                        ETA {formatEta(job.total_bytes, job.downloaded_bytes, job.speed_bps)}
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center gap-1.5">
                      {job.status === 'downloading' ? (
                        <button
                          type="button"
                          onClick={() => onJobAction(job.id, 'pause')}
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-[var(--tf-bg-secondary)] border border-[var(--tf-border)] hover:border-amber-500 text-xs text-[var(--tf-text)] rounded-lg whitespace-nowrap"
                        >
                          <Pause className="w-3.5 h-3.5" />
                          <span>Pause</span>
                        </button>
                      ) : job.status === 'failed' ? (
                        <button
                          type="button"
                          onClick={() => onJobAction(job.id, 'retry')}
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-[var(--tf-bg-secondary)] border border-[var(--tf-border)] hover:border-[var(--tf-accent)] text-xs text-[var(--tf-accent)] rounded-lg whitespace-nowrap"
                        >
                          <RotateCcw className="w-3.5 h-3.5" />
                          <span>Retry</span>
                        </button>
                      ) : (
                        <button
                          type="button"
                          onClick={() => onJobAction(job.id, 'resume')}
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-[var(--tf-bg-secondary)] border border-[var(--tf-border)] hover:border-[var(--tf-accent)] text-xs text-[var(--tf-accent)] rounded-lg whitespace-nowrap"
                        >
                          <Play className="w-3.5 h-3.5" />
                          <span>Resume</span>
                        </button>
                      )}

                      <button
                        type="button"
                        onClick={() => onJobAction(job.id, 'restart')}
                        className="p-2 text-[var(--tf-text-secondary)] hover:text-[var(--tf-accent)] bg-[var(--tf-bg-secondary)] border border-[var(--tf-border)] rounded-lg"
                        title="Restart download from byte 0"
                        aria-label={`Restart ${job.filename}`}
                      >
                        <RefreshCw className="w-3.5 h-3.5" />
                      </button>

                      <button
                        type="button"
                        onClick={() => void copySourceUrl(job)}
                        className="p-2 text-[var(--tf-text-secondary)] hover:text-[var(--tf-accent)] bg-[var(--tf-bg-secondary)] border border-[var(--tf-border)] rounded-lg"
                        title={copiedId === job.id ? 'URL copied' : 'Copy source URL'}
                        aria-label={`Copy URL for ${job.filename}`}
                      >
                        <Copy className="w-3.5 h-3.5" />
                      </button>

                      <button
                        type="button"
                        onClick={() => onJobAction(job.id, 'cancel')}
                        className="p-2 text-[var(--tf-text-secondary)] hover:text-red-600 dark:hover:text-red-400 bg-[var(--tf-bg-secondary)] border border-[var(--tf-border)] rounded-lg"
                        title="Cancel download"
                        aria-label={`Cancel ${job.filename}`}
                      >
                        <X className="w-3.5 h-3.5" />
                      </button>

                      {job.status === 'failed' && (
                        <button
                          type="button"
                          onClick={() => onDeleteJob(job.id)}
                          className="p-2 text-[var(--tf-text-secondary)] hover:text-red-600 dark:hover:text-red-400 bg-[var(--tf-bg-secondary)] border border-[var(--tf-border)] rounded-lg"
                          title="Remove job"
                          aria-label={`Delete ${job.filename}`}
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      )}

                      <button
                        type="button"
                        onClick={() => setExpandedJobId(isExpanded ? null : job.id)}
                        className="inline-flex items-center gap-1 px-2.5 py-1.5 bg-[var(--tf-bg-secondary)] border border-[var(--tf-border)] hover:border-[var(--tf-accent)] text-xs text-[var(--tf-text)] rounded-lg whitespace-nowrap"
                      >
                        {isExpanded ? (
                          <ChevronDown className="w-3.5 h-3.5 text-[var(--tf-accent)]" />
                        ) : (
                          <ChevronRight className="w-3.5 h-3.5 text-[var(--tf-text-secondary)]" />
                        )}
                        <span>Details & Chunks</span>
                      </button>
                    </div>
                  </div>
                </div>

                <div className="h-2 w-full bg-[var(--tf-bg-secondary)] border border-[var(--tf-border)] rounded-full overflow-hidden">
                  <div
                    className={`h-full transition-all duration-200 ${
                      job.status === 'failed'
                        ? 'bg-red-600 dark:bg-red-500'
                        : 'bg-[var(--tf-accent)]'
                    }`}
                    style={{ width: `${pct}%` }}
                  />
                </div>

                {job.constraint_notice && (
                  <div className="text-xs text-amber-700 dark:text-amber-300 font-mono">
                    {job.constraint_notice}
                  </div>
                )}

                {job.error_message && (
                  <div className="text-xs text-red-600 dark:text-red-400 font-mono">
                    {job.error_message}
                  </div>
                )}

                {isExpanded && (
                  <DownloadDetailsPanel
                    job={job}
                    chunks={chunks}
                    events={eventsByJob[job.id] || []}
                    samples={samplesByJob[job.id] || []}
                    localEngineReachable={localEngineReachable}
                    localEngineUrl={localEngineUrl}
                    onRefresh={onRefresh}
                  />
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}

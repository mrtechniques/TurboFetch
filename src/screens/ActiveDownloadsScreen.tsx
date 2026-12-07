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
        <div className="flex items-center gap-1 p-1 bg-[#0B1325] border border-[#1E2E4E] rounded-lg w-fit">
          {(['all', 'downloading', 'paused', 'failed'] as const).map((tab) => (
            <button
              key={tab}
              type="button"
              onClick={() => setFilter(tab)}
              className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors capitalize whitespace-nowrap ${
                filter === tab
                  ? 'bg-[#152544] text-cyan-300'
                  : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              {tab}
            </button>
          ))}
        </div>

        <button
          type="button"
          onClick={() => onNavigate('new-download')}
          className="inline-flex items-center gap-2 px-4 py-2 bg-[#152544] hover:bg-[#1B3057] border border-[#253B66] text-cyan-300 text-xs font-medium rounded-lg transition-colors whitespace-nowrap w-fit"
        >
          <Plus className="w-3.5 h-3.5" />
          <span>Add Transfer</span>
        </button>
      </div>

      {filtered.length === 0 ? (
        <div className="bg-[#101A30] border border-[#1E2E4E] rounded-xl px-6 py-14 text-center">
          <p className="text-sm font-medium text-slate-200">No active transfers match this filter</p>
          <p className="text-xs text-slate-400 mt-1">
            Start a new download or resume a queued transfer to monitor live chunk progress and connection throughput.
          </p>
        </div>
      ) : (
        <div className="bg-[#101A30] border border-[#1E2E4E] rounded-xl divide-y divide-[#1E2E4E]">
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

            return (
              <div key={job.id} className="p-5 space-y-3">
                <div className="flex flex-col xl:flex-row xl:items-center justify-between gap-4">
                  <div className="min-w-0 flex-1 space-y-1">
                    <div className="flex items-center gap-3 flex-wrap">
                      <h3 className="text-sm font-semibold text-slate-100 truncate max-w-xl">
                        {job.filename}
                      </h3>
                      <StatusText status={job.status} />
                      <span className="text-xs font-mono text-slate-400">
                        Health: {job.health_status}
                      </span>
                    </div>
                    <div className="text-xs text-slate-400 font-mono truncate">{job.url}</div>

                    <div className="flex flex-wrap items-center gap-2 text-xs text-slate-300 font-mono tabular-nums pt-0.5">
                      <span>
                        {formatBytes(job.downloaded_bytes)} / {formatBytes(job.total_bytes)} ({pct}%)
                      </span>
                      <span className="text-slate-600" aria-hidden="true">·</span>
                      <span>
                        Remaining {remainingBytes !== null ? formatBytes(remainingBytes) : 'Unknown'}
                      </span>
                      <span className="text-slate-600" aria-hidden="true">·</span>
                      <span>
                        {job.active_connections} active · {job.requested_chunks} configured ({job.chunk_mode})
                      </span>
                      <span className="text-slate-600" aria-hidden="true">·</span>
                      <span>{job.profile === 'max_speed' ? 'Maximum Speed' : 'Balanced'}</span>
                      <span className="text-slate-600" aria-hidden="true">·</span>
                      <span>Elapsed {formatDuration(job.active_elapsed_seconds)}</span>
                    </div>

                    <div className="flex flex-wrap items-center gap-2 text-[11px] font-mono tabular-nums text-slate-400">
                      <span>Avg {formatSpeed(job.average_speed_bps)}</span>
                      <span className="text-slate-600" aria-hidden="true">·</span>
                      <span>Peak {formatSpeed(job.peak_speed_bps)}</span>
                      <span className="text-slate-600" aria-hidden="true">·</span>
                      <span>
                        Chunks: {completedChunks} done, {activeChunks} active, {pendingChunks} pending,{' '}
                        {failedChunks} failed
                      </span>
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center justify-between xl:justify-end gap-4 shrink-0">
                    <div className="text-left xl:text-right font-mono tabular-nums">
                      <div className="text-sm font-semibold text-cyan-300">
                        {formatSpeed(job.speed_bps)}
                      </div>
                      <div className="text-xs text-slate-400">
                        ETA {formatEta(job.total_bytes, job.downloaded_bytes, job.speed_bps)}
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center gap-1.5">
                      {job.status === 'downloading' ? (
                        <button
                          type="button"
                          onClick={() => onJobAction(job.id, 'pause')}
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-[#070D1A] border border-[#1E2E4E] hover:border-amber-400/50 text-xs text-slate-200 rounded-lg whitespace-nowrap"
                        >
                          <Pause className="w-3.5 h-3.5" />
                          <span>Pause</span>
                        </button>
                      ) : job.status === 'failed' ? (
                        <button
                          type="button"
                          onClick={() => onJobAction(job.id, 'retry')}
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-[#070D1A] border border-[#1E2E4E] hover:border-cyan-400/50 text-xs text-cyan-300 rounded-lg whitespace-nowrap"
                        >
                          <RotateCcw className="w-3.5 h-3.5" />
                          <span>Retry</span>
                        </button>
                      ) : (
                        <button
                          type="button"
                          onClick={() => onJobAction(job.id, 'resume')}
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-[#070D1A] border border-[#1E2E4E] hover:border-cyan-400/50 text-xs text-cyan-300 rounded-lg whitespace-nowrap"
                        >
                          <Play className="w-3.5 h-3.5" />
                          <span>Resume</span>
                        </button>
                      )}

                      <button
                        type="button"
                        onClick={() => onJobAction(job.id, 'restart')}
                        className="p-2 text-slate-400 hover:text-cyan-300 bg-[#070D1A] border border-[#1E2E4E] rounded-lg"
                        title="Restart download from byte 0"
                        aria-label={`Restart ${job.filename}`}
                      >
                        <RefreshCw className="w-3.5 h-3.5" />
                      </button>

                      <button
                        type="button"
                        onClick={() => void copySourceUrl(job)}
                        className="p-2 text-slate-400 hover:text-cyan-300 bg-[#070D1A] border border-[#1E2E4E] rounded-lg"
                        title={copiedId === job.id ? 'URL copied' : 'Copy source URL'}
                        aria-label={`Copy URL for ${job.filename}`}
                      >
                        <Copy className="w-3.5 h-3.5" />
                      </button>

                      <button
                        type="button"
                        onClick={() => onJobAction(job.id, 'cancel')}
                        className="p-2 text-slate-400 hover:text-red-400 bg-[#070D1A] border border-[#1E2E4E] rounded-lg"
                        title="Cancel download"
                        aria-label={`Cancel ${job.filename}`}
                      >
                        <X className="w-3.5 h-3.5" />
                      </button>

                      {job.status === 'failed' && (
                        <button
                          type="button"
                          onClick={() => onDeleteJob(job.id)}
                          className="p-2 text-slate-400 hover:text-red-400 bg-[#070D1A] border border-[#1E2E4E] rounded-lg"
                          title="Remove job"
                          aria-label={`Delete ${job.filename}`}
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      )}

                      <button
                        type="button"
                        onClick={() => setExpandedJobId(isExpanded ? null : job.id)}
                        className="inline-flex items-center gap-1 px-2.5 py-1.5 bg-[#070D1A] border border-[#1E2E4E] hover:border-cyan-400/50 text-xs text-slate-200 rounded-lg whitespace-nowrap"
                      >
                        {isExpanded ? (
                          <ChevronDown className="w-3.5 h-3.5 text-cyan-400" />
                        ) : (
                          <ChevronRight className="w-3.5 h-3.5 text-slate-400" />
                        )}
                        <span>Details & Chunks</span>
                      </button>
                    </div>
                  </div>
                </div>

                <div className="h-2 w-full bg-[#070D1A] rounded-full overflow-hidden">
                  <div
                    className={`h-full transition-all duration-200 ${
                      job.status === 'failed' ? 'bg-red-500' : 'bg-cyan-400'
                    }`}
                    style={{ width: `${pct}%` }}
                  />
                </div>

                {job.constraint_notice && (
                  <div className="text-xs text-amber-300 font-mono">{job.constraint_notice}</div>
                )}

                {job.error_message && (
                  <div className="text-xs text-red-300 font-mono">{job.error_message}</div>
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

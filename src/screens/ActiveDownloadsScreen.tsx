import React, { useState } from 'react';
import { Pause, Play, Plus, RotateCcw, Trash2, X } from 'lucide-react';
import {
  formatBytes,
  formatEta,
  formatSpeed,
  type DownloadJob,
  type ScreenId,
} from '../types/turbofetch';
import { StatusText } from '../components/common/StatusText';

interface ActiveDownloadsScreenProps {
  jobs: DownloadJob[];
  onJobAction: (id: string, action: 'pause' | 'resume' | 'cancel' | 'retry') => void;
  onDeleteJob: (id: string) => void;
  onNavigate: (screen: ScreenId) => void;
}

export function ActiveDownloadsScreen({
  jobs,
  onJobAction,
  onDeleteJob,
  onNavigate,
}: ActiveDownloadsScreenProps) {
  const [filter, setFilter] = useState<'all' | 'downloading' | 'paused' | 'failed'>('all');

  const activeScope = jobs.filter((j) =>
    ['downloading', 'probing', 'verifying', 'paused', 'failed'].includes(j.status)
  );
  const filtered = activeScope.filter((j) => (filter === 'all' ? true : j.status === filter));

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
            return (
              <div key={job.id} className="p-5 space-y-3">
                <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
                  <div className="min-w-0 flex-1 space-y-1">
                    <div className="flex items-center gap-3 flex-wrap">
                      <h3 className="text-sm font-semibold text-slate-100 truncate max-w-xl">
                        {job.filename}
                      </h3>
                      <StatusText status={job.status} />
                    </div>
                    <div className="text-xs text-slate-400 font-mono truncate">{job.url}</div>
                    <div className="flex flex-wrap items-center gap-2 text-xs text-slate-300 font-mono tabular-nums pt-0.5">
                      <span>{formatBytes(job.total_bytes)}</span>
                      <span className="text-slate-600" aria-hidden="true">·</span>
                      <span>{pct}% complete</span>
                      <span className="text-slate-600" aria-hidden="true">·</span>
                      <span>{job.active_connections} active connections</span>
                      <span className="text-slate-600" aria-hidden="true">·</span>
                      <span>{job.profile === 'max_speed' ? 'Maximum Speed' : 'Balanced'}</span>
                    </div>
                  </div>

                  <div className="flex items-center justify-between lg:justify-end gap-6 shrink-0">
                    <div className="text-left lg:text-right font-mono tabular-nums">
                      <div className="text-sm font-semibold text-cyan-300">
                        {formatSpeed(job.speed_bps)}
                      </div>
                      <div className="text-xs text-slate-400">
                        Remaining {formatEta(job.total_bytes, job.downloaded_bytes, job.speed_bps)}
                      </div>
                    </div>

                    <div className="flex items-center gap-1.5">
                      {job.status === 'downloading' ? (
                        <button
                          type="button"
                          onClick={() => onJobAction(job.id, 'pause')}
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-[#070D1A] border border-[#1E2E4E] hover:border-amber-400/50 text-xs text-slate-200 rounded-lg"
                        >
                          <Pause className="w-3.5 h-3.5" />
                          <span>Pause</span>
                        </button>
                      ) : job.status === 'failed' ? (
                        <button
                          type="button"
                          onClick={() => onJobAction(job.id, 'retry')}
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-[#070D1A] border border-[#1E2E4E] hover:border-cyan-400/50 text-xs text-cyan-300 rounded-lg"
                        >
                          <RotateCcw className="w-3.5 h-3.5" />
                          <span>Retry</span>
                        </button>
                      ) : (
                        <button
                          type="button"
                          onClick={() => onJobAction(job.id, 'resume')}
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-[#070D1A] border border-[#1E2E4E] hover:border-cyan-400/50 text-xs text-cyan-300 rounded-lg"
                        >
                          <Play className="w-3.5 h-3.5" />
                          <span>Resume</span>
                        </button>
                      )}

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

                {job.error_message && (
                  <div className="text-xs text-red-300 font-mono">{job.error_message}</div>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}

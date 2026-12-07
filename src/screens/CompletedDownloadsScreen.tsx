import React, { useState } from 'react';
import { CheckCircle2, Copy, RotateCcw, Trash2 } from 'lucide-react';
import { formatBytes, formatTimestamp, type DownloadJob } from '../types/turbofetch';

interface CompletedDownloadsScreenProps {
  jobs: DownloadJob[];
  onRequeue: (job: DownloadJob) => void;
  onDeleteJob: (id: string) => void;
}

export function CompletedDownloadsScreen({
  jobs,
  onRequeue,
  onDeleteJob,
}: CompletedDownloadsScreenProps) {
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const completed = jobs.filter((j) => j.status === 'completed');

  const copyHash = async (id: string, sha256: string) => {
    await navigator.clipboard.writeText(sha256);
    setCopiedId(id);
    setTimeout(() => setCopiedId(null), 1500);
  };

  return (
    <div className="space-y-5">
      <p className="text-sm text-slate-400">
        Completed transfers verified via Content-Range validation and SHA-256 checksum computation.
      </p>

      {completed.length === 0 ? (
        <div className="bg-[#101A30] border border-[#1E2E4E] rounded-xl px-6 py-14 text-center">
          <p className="text-sm font-medium text-slate-200">No completed downloads yet</p>
          <p className="text-xs text-slate-400 mt-1">
            Finished transfers appear here with verified byte counts and SHA-256 digests.
          </p>
        </div>
      ) : (
        <div className="bg-[#101A30] border border-[#1E2E4E] rounded-xl divide-y divide-[#1E2E4E]">
          {completed.map((job) => (
            <div
              key={job.id}
              className="p-5 flex flex-col lg:flex-row lg:items-center justify-between gap-4 hover:bg-[#14203A]"
            >
              <div className="min-w-0 flex-1 space-y-1">
                <div className="flex items-center gap-2.5 flex-wrap">
                  <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
                  <span className="text-sm font-semibold text-slate-100 truncate">
                    {job.filename}
                  </span>
                </div>
                <div className="text-xs text-slate-400 font-mono truncate">
                  {job.destination_dir}
                </div>
                <div className="flex flex-wrap items-center gap-2 text-xs text-slate-300 font-mono tabular-nums pt-0.5">
                  <span>{formatBytes(job.total_bytes || job.downloaded_bytes)}</span>
                  <span className="text-slate-600" aria-hidden="true">·</span>
                  <span>{job.profile === 'max_speed' ? 'Maximum Speed' : 'Balanced'}</span>
                  <span className="text-slate-600" aria-hidden="true">·</span>
                  <span>Finished {formatTimestamp(job.completed_at || job.updated_at)}</span>
                </div>
                {job.actual_sha256 && (
                  <div className="flex items-center gap-2 text-xs font-mono text-slate-400 pt-1">
                    <span className="truncate max-w-md">SHA-256: {job.actual_sha256}</span>
                    <button
                      type="button"
                      onClick={() => copyHash(job.id, job.actual_sha256!)}
                      className="inline-flex items-center gap-1 text-cyan-400 hover:text-cyan-300 shrink-0"
                    >
                      <Copy className="w-3 h-3" />
                      <span>{copiedId === job.id ? 'Copied' : 'Copy'}</span>
                    </button>
                  </div>
                )}
              </div>

              <div className="flex items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={() => onRequeue(job)}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-[#070D1A] border border-[#1E2E4E] hover:border-cyan-400/50 text-xs text-slate-200 rounded-lg whitespace-nowrap"
                >
                  <RotateCcw className="w-3.5 h-3.5" />
                  <span>Re-download</span>
                </button>
                <button
                  type="button"
                  onClick={() => onDeleteJob(job.id)}
                  className="p-2 text-slate-400 hover:text-red-400 bg-[#070D1A] border border-[#1E2E4E] rounded-lg"
                  title="Remove record"
                  aria-label={`Delete ${job.filename}`}
                >
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

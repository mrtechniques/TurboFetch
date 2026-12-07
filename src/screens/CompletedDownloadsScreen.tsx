import React, { useState } from 'react';
import {
  CheckCircle2,
  Copy,
  ExternalLink,
  FolderOpen,
  RefreshCw,
  RotateCcw,
  ShieldAlert,
  Trash2,
} from 'lucide-react';
import {
  formatBytes,
  formatDuration,
  formatSpeed,
  formatTimestamp,
  type DownloadJob,
} from '../types/turbofetch';

interface CompletedDownloadsScreenProps {
  jobs: DownloadJob[];
  localEngineReachable: boolean;
  localEngineUrl: string;
  onRequeue: (job: DownloadJob) => void;
  onRestart: (id: string) => void;
  onDeleteJob: (id: string) => void;
}

const VERIFICATION_LABELS: Record<string, { label: string; tone: string }> = {
  verified_checksum: {
    label: 'Verified (Size + Byte Ranges + Trusted SHA-256)',
    tone: 'text-emerald-400',
  },
  local_checksum_only: {
    label: 'Local SHA-256 Computed (No external checksum provided)',
    tone: 'text-cyan-300',
  },
  failed_checksum: {
    label: 'Checksum Verification Failed',
    tone: 'text-red-400',
  },
  failed: {
    label: 'Verification Failed',
    tone: 'text-red-400',
  },
};

export function CompletedDownloadsScreen({
  jobs,
  localEngineReachable,
  localEngineUrl,
  onRequeue,
  onRestart,
  onDeleteJob,
}: CompletedDownloadsScreenProps) {
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [copiedUrlId, setCopiedUrlId] = useState<string | null>(null);
  const [actionNotice, setActionNotice] = useState<string | null>(null);
  const completed = jobs.filter((j) => j.status === 'completed');

  const copyHash = async (id: string, sha256: string) => {
    await navigator.clipboard.writeText(sha256);
    setCopiedId(id);
    setTimeout(() => setCopiedId(null), 1500);
  };

  const copyUrl = async (id: string, url: string) => {
    await navigator.clipboard.writeText(url);
    setCopiedUrlId(id);
    setTimeout(() => setCopiedUrlId(null), 1500);
  };

  const handleShellAction = async (job: DownloadJob, mode: 'file' | 'folder') => {
    setActionNotice(null);
    if (!localEngineReachable) {
      setActionNotice(
        `Browser sandbox cannot directly open "${job.destination_dir}/${job.filename}". Start the local desktop engine (${localEngineUrl}) or open your browser Downloads folder.`
      );
      return;
    }

    try {
      const endpoint = mode === 'file' ? 'open-file' : 'open-folder';
      const res = await fetch(`${localEngineUrl.replace(/\/$/, '')}/jobs/${job.id}/${endpoint}`, {
        method: 'POST',
      });
      if (!res.ok) {
        setActionNotice(
          `Local engine reported status ${res.status} for ${mode === 'file' ? 'Open File' : 'Open Folder'} at ${job.destination_dir}.`
        );
      }
    } catch {
      setActionNotice(
        `Could not reach local engine IPC at ${localEngineUrl} to open ${job.destination_dir}.`
      );
    }
  };

  return (
    <div className="space-y-5">
      <p className="text-sm text-slate-400">
        Completed transfers verified through size confirmation, contiguous byte-range validation, and SHA-256 integrity hashing.
      </p>

      {actionNotice && (
        <div className="p-3.5 rounded-lg bg-[#0B1325] border border-cyan-500/30 text-xs text-cyan-200 flex items-start gap-2.5">
          <ShieldAlert className="w-4 h-4 text-cyan-400 shrink-0 mt-0.5" />
          <span>{actionNotice}</span>
        </div>
      )}

      {completed.length === 0 ? (
        <div className="bg-[#101A30] border border-[#1E2E4E] rounded-xl px-6 py-14 text-center">
          <p className="text-sm font-medium text-slate-200">No completed downloads yet</p>
          <p className="text-xs text-slate-400 mt-1">
            Finished transfers appear here with verified byte counts, elapsed durations, and SHA-256 digests.
          </p>
        </div>
      ) : (
        <div className="bg-[#101A30] border border-[#1E2E4E] rounded-xl divide-y divide-[#1E2E4E]">
          {completed.map((job) => {
            const verInfo = VERIFICATION_LABELS[job.verification_status] || {
              label: job.verification_status || 'Completed',
              tone: 'text-slate-300',
            };
            return (
              <div
                key={job.id}
                className="p-5 flex flex-col xl:flex-row xl:items-center justify-between gap-4 hover:bg-[#14203A]"
              >
                <div className="min-w-0 flex-1 space-y-1.5">
                  <div className="flex items-center gap-2.5 flex-wrap">
                    <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
                    <span className="text-sm font-semibold text-slate-100 truncate">
                      {job.filename}
                    </span>
                    <span className={`text-xs font-mono ${verInfo.tone}`}>{verInfo.label}</span>
                  </div>
                  <div className="text-xs text-slate-400 font-mono truncate">
                    {job.destination_dir}
                  </div>
                  <div className="flex flex-wrap items-center gap-2 text-xs text-slate-300 font-mono tabular-nums pt-0.5">
                    <span>{formatBytes(job.total_bytes || job.downloaded_bytes)}</span>
                    <span className="text-slate-600" aria-hidden="true">·</span>
                    <span>Avg {formatSpeed(job.average_speed_bps)}</span>
                    <span className="text-slate-600" aria-hidden="true">·</span>
                    <span>Peak {formatSpeed(job.peak_speed_bps)}</span>
                    <span className="text-slate-600" aria-hidden="true">·</span>
                    <span>Active {formatDuration(job.active_elapsed_seconds)}</span>
                    <span className="text-slate-600" aria-hidden="true">·</span>
                    <span>Verify {job.verification_duration_seconds.toFixed(2)}s</span>
                    <span className="text-slate-600" aria-hidden="true">·</span>
                    <span>Finished {formatTimestamp(job.completed_at || job.updated_at)}</span>
                  </div>
                  {job.actual_sha256 && (
                    <div className="flex items-center gap-2 text-xs font-mono text-slate-400 pt-0.5">
                      <span className="truncate max-w-md">SHA-256: {job.actual_sha256}</span>
                      <button
                        type="button"
                        onClick={() => void copyHash(job.id, job.actual_sha256!)}
                        className="inline-flex items-center gap-1 text-cyan-400 hover:text-cyan-300 shrink-0"
                      >
                        <Copy className="w-3 h-3" />
                        <span>{copiedId === job.id ? 'Copied' : 'Copy Hash'}</span>
                      </button>
                    </div>
                  )}
                </div>

                <div className="flex flex-wrap items-center gap-2 shrink-0">
                  <button
                    type="button"
                    onClick={() => void handleShellAction(job, 'file')}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-[#070D1A] border border-[#1E2E4E] hover:border-cyan-400/50 text-xs text-slate-200 rounded-lg whitespace-nowrap"
                  >
                    <ExternalLink className="w-3.5 h-3.5" />
                    <span>Open File</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleShellAction(job, 'folder')}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-[#070D1A] border border-[#1E2E4E] hover:border-cyan-400/50 text-xs text-slate-200 rounded-lg whitespace-nowrap"
                  >
                    <FolderOpen className="w-3.5 h-3.5" />
                    <span>Open Folder</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => void copyUrl(job.id, job.url)}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-[#070D1A] border border-[#1E2E4E] hover:border-cyan-400/50 text-xs text-slate-200 rounded-lg whitespace-nowrap"
                  >
                    <Copy className="w-3.5 h-3.5" />
                    <span>{copiedUrlId === job.id ? 'Copied URL' : 'Copy URL'}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => onRestart(job.id)}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-[#070D1A] border border-[#1E2E4E] hover:border-cyan-400/50 text-xs text-slate-200 rounded-lg whitespace-nowrap"
                  >
                    <RefreshCw className="w-3.5 h-3.5" />
                    <span>Restart</span>
                  </button>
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
            );
          })}
        </div>
      )}
    </div>
  );
}

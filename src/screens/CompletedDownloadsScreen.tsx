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
import { deriveAnimationState } from '../animations/turbofetchAnimationStates';
import { TurboFetchTransferVisualizer } from '../components/animations/TurboFetchTransferVisualizer';
import { getLocalIpcToken } from '../services/localEngineClient';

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
    tone: 'text-emerald-600 dark:text-emerald-400',
  },
  local_checksum_only: {
    label: 'Local SHA-256 Computed (No external checksum provided)',
    tone: 'text-[var(--tf-accent)]',
  },
  failed_checksum: {
    label: 'Checksum Verification Failed',
    tone: 'text-red-600 dark:text-red-400',
  },
  failed: {
    label: 'Verification Failed',
    tone: 'text-red-600 dark:text-red-400',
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
      const ipcToken = getLocalIpcToken();
      const res = await fetch(`${localEngineUrl.replace(/\/$/, '')}/jobs/${job.id}/${endpoint}`, {
        method: 'POST',
        headers: ipcToken ? { Authorization: `Bearer ${ipcToken}` } : undefined,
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
      <p className="text-sm text-[var(--tf-text-secondary)]">
        Completed transfers verified through size confirmation, contiguous byte-range validation, and SHA-256 integrity hashing.
      </p>

      {actionNotice && (
        <div className="p-3.5 rounded-lg bg-[var(--tf-accent-soft)] border border-blue-300 dark:border-blue-500/30 text-xs text-[var(--tf-accent-text)] flex items-start gap-2.5">
          <ShieldAlert className="w-4 h-4 text-[var(--tf-accent)] shrink-0 mt-0.5" />
          <span>{actionNotice}</span>
        </div>
      )}

      {completed.length === 0 ? (
        <div className="bg-[var(--tf-surface)] border border-[var(--tf-border)] rounded-xl px-6 py-14 text-center">
          <p className="text-sm font-medium text-[var(--tf-text)]">No completed downloads yet</p>
          <p className="text-xs text-[var(--tf-text-secondary)] mt-1">
            Finished transfers appear here with verified byte counts, elapsed durations, and SHA-256 digests.
          </p>
        </div>
      ) : (
        <div className="bg-[var(--tf-surface)] border border-[var(--tf-border)] rounded-xl divide-y divide-[var(--tf-border)]">
          {completed.map((job) => {
            const verInfo = VERIFICATION_LABELS[job.verification_status] || {
              label: job.verification_status || 'Completed',
              tone: 'text-[var(--tf-text-secondary)]',
            };
            return (
              <div
                key={job.id}
                className="p-5 flex flex-col xl:flex-row xl:items-center justify-between gap-4 hover:bg-[var(--tf-surface-hover)] transition-colors"
              >
                <div className="flex items-start gap-3.5 min-w-0 flex-1">
                  <TurboFetchTransferVisualizer
                    state={deriveAnimationState(job)}
                    progressPercent={100}
                    logicalChunks={job.effective_chunks || job.requested_chunks || 1}
                    activeConnections={0}
                    variant="compact"
                  />
                  <div className="min-w-0 flex-1 space-y-1.5">
                  <div className="flex items-center gap-2.5 flex-wrap">
                    <CheckCircle2 className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0" />
                    <span className="text-sm font-semibold text-[var(--tf-text)] truncate">
                      {job.filename}
                    </span>
                    <span className={`text-xs font-mono ${verInfo.tone}`}>{verInfo.label}</span>
                  </div>
                  <div className="text-xs text-[var(--tf-text-secondary)] font-mono truncate">
                    {job.destination_dir}
                  </div>
                  <div className="flex flex-wrap items-center gap-2 text-xs text-[var(--tf-text)] font-mono tabular-nums pt-0.5">
                    <span>{formatBytes(job.total_bytes || job.downloaded_bytes)}</span>
                    <span className="text-[var(--tf-border)]" aria-hidden="true">·</span>
                    <span>Avg {formatSpeed(job.average_speed_bps)}</span>
                    <span className="text-[var(--tf-border)]" aria-hidden="true">·</span>
                    <span>Peak {formatSpeed(job.peak_speed_bps)}</span>
                    <span className="text-[var(--tf-border)]" aria-hidden="true">·</span>
                    <span>Active {formatDuration(job.active_elapsed_seconds)}</span>
                    <span className="text-[var(--tf-border)]" aria-hidden="true">·</span>
                    <span>Verify {job.verification_duration_seconds.toFixed(2)}s</span>
                    <span className="text-[var(--tf-border)]" aria-hidden="true">·</span>
                    <span>Finished {formatTimestamp(job.completed_at || job.updated_at)}</span>
                  </div>
                  {job.actual_sha256 && (
                    <div className="flex items-center gap-2 text-xs font-mono text-[var(--tf-text-secondary)] pt-0.5">
                      <span className="truncate max-w-md">SHA-256: {job.actual_sha256}</span>
                      <button
                        type="button"
                        onClick={() => void copyHash(job.id, job.actual_sha256!)}
                        className="inline-flex items-center gap-1 text-[var(--tf-accent)] hover:text-[var(--tf-accent-hover)] shrink-0"
                      >
                        <Copy className="w-3 h-3" />
                        <span>{copiedId === job.id ? 'Copied' : 'Copy Hash'}</span>
                      </button>
                    </div>
                  )}
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-2 shrink-0">
                  <button
                    type="button"
                    onClick={() => void handleShellAction(job, 'file')}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-[var(--tf-bg-secondary)] border border-[var(--tf-border)] hover:border-[var(--tf-accent)] text-xs text-[var(--tf-text)] rounded-lg whitespace-nowrap"
                  >
                    <ExternalLink className="w-3.5 h-3.5" />
                    <span>Open File</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleShellAction(job, 'folder')}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-[var(--tf-bg-secondary)] border border-[var(--tf-border)] hover:border-[var(--tf-accent)] text-xs text-[var(--tf-text)] rounded-lg whitespace-nowrap"
                  >
                    <FolderOpen className="w-3.5 h-3.5" />
                    <span>Open Folder</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => void copyUrl(job.id, job.url)}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-[var(--tf-bg-secondary)] border border-[var(--tf-border)] hover:border-[var(--tf-accent)] text-xs text-[var(--tf-text)] rounded-lg whitespace-nowrap"
                  >
                    <Copy className="w-3.5 h-3.5" />
                    <span>{copiedUrlId === job.id ? 'Copied URL' : 'Copy URL'}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => onRestart(job.id)}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-[var(--tf-bg-secondary)] border border-[var(--tf-border)] hover:border-[var(--tf-accent)] text-xs text-[var(--tf-text)] rounded-lg whitespace-nowrap"
                  >
                    <RefreshCw className="w-3.5 h-3.5" />
                    <span>Restart</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => onRequeue(job)}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-[var(--tf-bg-secondary)] border border-[var(--tf-border)] hover:border-[var(--tf-accent)] text-xs text-[var(--tf-text)] rounded-lg whitespace-nowrap"
                  >
                    <RotateCcw className="w-3.5 h-3.5" />
                    <span>Re-download</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => onDeleteJob(job.id)}
                    className="p-2 text-[var(--tf-text-secondary)] hover:text-red-600 dark:hover:text-red-400 bg-[var(--tf-bg-secondary)] border border-[var(--tf-border)] rounded-lg"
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

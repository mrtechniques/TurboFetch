import React, { useState } from 'react';
import {
  ArrowDown,
  ArrowUp,
  GripVertical,
  Pause,
  Play,
  Plus,
  RotateCcw,
  Trash2,
  X,
} from 'lucide-react';
import {
  formatBytes,
  formatEta,
  formatSpeed,
  formatTimestamp,
  type AppSettings,
  type DownloadJob,
  type QueuePriority,
  type ScreenId,
} from '../types/turbofetch';
import { StatusText } from '../components/common/StatusText';
import { apiClient } from '../services/apiClient';
import {
  controlLocalPythonQueue,
  reorderLocalPythonQueue,
  updateLocalPythonEngineConfig,
  updateLocalPythonSettings,
} from '../services/localEngineClient';

interface DownloadQueueScreenProps {
  jobs: DownloadJob[];
  settings: AppSettings;
  localEngineReachable: boolean;
  onJobAction: (
    id: string,
    action: 'pause' | 'resume' | 'cancel' | 'retry' | 'restart' | 'move_up' | 'move_down'
  ) => void;
  onDeleteJob: (id: string) => void;
  onRefresh: () => void;
  onNavigate: (screen: ScreenId) => void;
}

const PRIORITY_COLORS: Record<QueuePriority, string> = {
  high: 'text-red-600 dark:text-red-400 border-red-300 dark:border-red-500/40 bg-red-50 dark:bg-red-500/10',
  normal: 'text-[var(--tf-accent-text)] border-[var(--tf-border)] bg-[var(--tf-bg-secondary)]',
  low: 'text-[var(--tf-text-secondary)] border-[var(--tf-border)] bg-[var(--tf-bg-secondary)]',
};

export function DownloadQueueScreen({
  jobs,
  settings,
  localEngineReachable,
  onJobAction,
  onDeleteJob,
  onRefresh,
  onNavigate,
}: DownloadQueueScreenProps) {
  const [draggedId, setDraggedId] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [maxConcurrent, setMaxConcurrent] = useState(settings.max_concurrent_downloads || 3);
  const [maxQueued, setMaxQueued] = useState(settings.max_queued_downloads || 200);
  const [autoStartQueue, setAutoStartQueue] = useState(Boolean(settings.auto_start_queue ?? 1));

  const queuePaused = Boolean(settings.queue_paused);

  const activeJobs = jobs.filter((j) => ['downloading', 'probing', 'verifying'].includes(j.status));
  const queuedJobs = jobs.filter((j) => j.status === 'queued');
  const pausedJobs = jobs.filter((j) => j.status === 'paused');
  const failedJobs = jobs.filter((j) => j.status === 'failed' || j.status === 'cancelled');
  const completedJobs = jobs.filter((j) => j.status === 'completed');

  const handleQueueCommand = async (
    action: 'pause_queue' | 'resume_queue' | 'clear_completed' | 'clear_failed'
  ) => {
    setBusy(true);
    setNotice(null);
    try {
      await apiClient.queueAction(action);
      if (localEngineReachable && settings.local_engine_url && action !== 'clear_failed') {
        await controlLocalPythonQueue(settings.local_engine_url, action);
      }
      onRefresh();
    } catch (err) {
      setNotice(err instanceof Error ? err.message : 'Queue action failed');
    } finally {
      setBusy(false);
    }
  };

  const handleSaveQueueLimits = async () => {
    setBusy(true);
    setNotice(null);
    try {
      await apiClient.updateSettings({
        max_concurrent_downloads: maxConcurrent,
        max_queued_downloads: maxQueued,
        auto_start_queue: autoStartQueue,
      });
      if (localEngineReachable && settings.local_engine_url) {
        await updateLocalPythonSettings(settings.local_engine_url, {
          max_concurrent_downloads: maxConcurrent,
          max_queued_downloads: maxQueued,
        });
      }
      setNotice('Queue limits updated');
      onRefresh();
    } catch (err) {
      setNotice(err instanceof Error ? err.message : 'Failed to save queue settings');
    } finally {
      setBusy(false);
    }
  };

  const handlePriorityChange = async (jobId: string, priority: QueuePriority) => {
    await apiClient.updateJobConfig(jobId, { priority });
    if (localEngineReachable && settings.local_engine_url) {
      await updateLocalPythonEngineConfig(settings.local_engine_url, jobId, { priority });
    }
    onRefresh();
  };

  const handleDropReorder = async (targetId: string) => {
    if (!draggedId || draggedId === targetId) {
      setDraggedId(null);
      return;
    }
    const list = [...queuedJobs];
    const fromIdx = list.findIndex((j) => j.id === draggedId);
    const toIdx = list.findIndex((j) => j.id === targetId);
    if (fromIdx === -1 || toIdx === -1) {
      setDraggedId(null);
      return;
    }
    const [moved] = list.splice(fromIdx, 1);
    list.splice(toIdx, 0, moved);
    const orderedIds = [
      ...activeJobs.map((j) => j.id),
      ...list.map((j) => j.id),
      ...pausedJobs.map((j) => j.id),
    ];
    setDraggedId(null);
    await apiClient.reorderQueue(orderedIds);
    if (localEngineReachable && settings.local_engine_url) {
      await reorderLocalPythonQueue(settings.local_engine_url, orderedIds);
    }
    onRefresh();
  };

  const renderSectionTable = (
    title: string,
    sectionJobs: DownloadJob[],
    emptyHint: string,
    options: { allowReorder?: boolean; showPriority?: boolean } = {}
  ) => (
    <section className="bg-[var(--tf-surface)] border border-[var(--tf-border)] rounded-xl overflow-hidden">
      <div className="px-4 py-3 border-b border-[var(--tf-border)] bg-[var(--tf-bg-secondary)] flex items-center justify-between">
        <div className="flex items-center gap-2">
          <h3 className="text-sm font-semibold text-[var(--tf-text)]">{title}</h3>
          <span className="text-xs font-mono tabular-nums text-[var(--tf-text-secondary)]">
            ({sectionJobs.length})
          </span>
        </div>
        {options.allowReorder && sectionJobs.length > 1 && (
          <span className="text-[11px] text-[var(--tf-text-secondary)]">
            Drag rows or use arrows to reorder
          </span>
        )}
      </div>

      {sectionJobs.length === 0 ? (
        <div className="px-4 py-6 text-xs text-[var(--tf-text-secondary)] text-center">{emptyHint}</div>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-[var(--tf-border)] text-[11px] uppercase tracking-wider text-[var(--tf-text-secondary)]">
                <th className="py-2.5 px-3 font-medium">#</th>
                <th className="py-2.5 px-3 font-medium">File</th>
                <th className="py-2.5 px-3 font-medium">Priority</th>
                <th className="py-2.5 px-3 font-medium">Progress</th>
                <th className="py-2.5 px-3 font-medium">Speed / ETA</th>
                <th className="py-2.5 px-3 font-medium">Status</th>
                <th className="py-2.5 px-3 font-medium text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[var(--tf-border)] text-sm">
              {sectionJobs.map((job, idx) => {
                const pct =
                  job.total_bytes && job.total_bytes > 0
                    ? Math.min(100, Math.round((job.downloaded_bytes / job.total_bytes) * 100))
                    : job.status === 'completed'
                      ? 100
                      : 0;
                const prio: QueuePriority = job.priority || 'normal';

                return (
                  <tr
                    key={job.id}
                    draggable={Boolean(options.allowReorder)}
                    onDragStart={() => options.allowReorder && setDraggedId(job.id)}
                    onDragOver={(e) => {
                      if (options.allowReorder) e.preventDefault();
                    }}
                    onDrop={() => {
                      if (options.allowReorder) void handleDropReorder(job.id);
                    }}
                    className={`hover:bg-[var(--tf-surface-hover)] ${
                      draggedId === job.id ? 'opacity-50' : ''
                    }`}
                  >
                    <td className="py-3 px-3 font-mono tabular-nums text-xs text-[var(--tf-text-secondary)] whitespace-nowrap">
                      <div className="flex items-center gap-1.5">
                        {options.allowReorder && (
                          <GripVertical className="w-3.5 h-3.5 cursor-grab text-[var(--tf-text-secondary)]" />
                        )}
                        <span>{idx + 1}</span>
                      </div>
                    </td>
                    <td className="py-3 px-3 max-w-xs">
                      <div className="font-medium text-[var(--tf-text)] truncate">{job.filename}</div>
                      <div className="text-[11px] text-[var(--tf-text-secondary)] font-mono truncate">
                        {job.organized_path || job.destination_dir}
                        {job.scheduled_for ? ` · Scheduled ${formatTimestamp(job.scheduled_for)}` : ''}
                      </div>
                    </td>
                    <td className="py-3 px-3 whitespace-nowrap">
                      {options.showPriority ? (
                        <select
                          aria-label={`Priority for ${job.filename}`}
                          value={prio}
                          onChange={(e) => void handlePriorityChange(job.id, e.target.value as QueuePriority)}
                          className={`px-2 py-1 rounded border text-xs font-medium capitalize ${PRIORITY_COLORS[prio]}`}
                        >
                          <option value="high">High</option>
                          <option value="normal">Normal</option>
                          <option value="low">Low</option>
                        </select>
                      ) : (
                        <span className="text-xs capitalize text-[var(--tf-text-secondary)]">{prio}</span>
                      )}
                    </td>
                    <td className="py-3 px-3 font-mono tabular-nums text-xs whitespace-nowrap">
                      <div className="text-[var(--tf-text)]">
                        {pct}% · {formatBytes(job.downloaded_bytes)} / {formatBytes(job.total_bytes)}
                      </div>
                    </td>
                    <td className="py-3 px-3 font-mono tabular-nums text-xs text-[var(--tf-text-secondary)] whitespace-nowrap">
                      {job.status === 'downloading'
                        ? `${formatSpeed(job.speed_bps)} · ${formatEta(job.total_bytes, job.downloaded_bytes, job.speed_bps)}`
                        : '—'}
                    </td>
                    <td className="py-3 px-3">
                      <StatusText status={job.status} />
                    </td>
                    <td className="py-3 px-3">
                      <div className="flex items-center justify-end gap-1">
                        {job.status === 'downloading' && (
                          <button
                            type="button"
                            onClick={() => onJobAction(job.id, 'pause')}
                            className="p-1.5 text-[var(--tf-text-secondary)] hover:text-[var(--tf-text)] hover:bg-[var(--tf-bg-secondary)] rounded-md"
                            title="Pause"
                            aria-label={`Pause ${job.filename}`}
                          >
                            <Pause className="w-3.5 h-3.5" />
                          </button>
                        )}
                        {(job.status === 'paused' || job.status === 'queued') && (
                          <button
                            type="button"
                            onClick={() => onJobAction(job.id, 'resume')}
                            className="p-1.5 text-[var(--tf-accent)] hover:bg-[var(--tf-bg-secondary)] rounded-md"
                            title="Start / Resume"
                            aria-label={`Resume ${job.filename}`}
                          >
                            <Play className="w-3.5 h-3.5" />
                          </button>
                        )}
                        {(job.status === 'failed' || job.status === 'cancelled') && (
                          <button
                            type="button"
                            onClick={() => onJobAction(job.id, 'retry')}
                            className="p-1.5 text-[var(--tf-accent)] hover:bg-[var(--tf-bg-secondary)] rounded-md"
                            title="Retry"
                            aria-label={`Retry ${job.filename}`}
                          >
                            <RotateCcw className="w-3.5 h-3.5" />
                          </button>
                        )}
                        {options.allowReorder && (
                          <>
                            <button
                              type="button"
                              onClick={() => onJobAction(job.id, 'move_up')}
                              className="p-1.5 text-[var(--tf-text-secondary)] hover:text-[var(--tf-text)] hover:bg-[var(--tf-bg-secondary)] rounded-md"
                              title="Move up"
                              aria-label="Move up"
                            >
                              <ArrowUp className="w-3.5 h-3.5" />
                            </button>
                            <button
                              type="button"
                              onClick={() => onJobAction(job.id, 'move_down')}
                              className="p-1.5 text-[var(--tf-text-secondary)] hover:text-[var(--tf-text)] hover:bg-[var(--tf-bg-secondary)] rounded-md"
                              title="Move down"
                              aria-label="Move down"
                            >
                              <ArrowDown className="w-3.5 h-3.5" />
                            </button>
                          </>
                        )}
                        {['queued', 'downloading', 'paused'].includes(job.status) && (
                          <button
                            type="button"
                            onClick={() => onJobAction(job.id, 'cancel')}
                            className="p-1.5 text-[var(--tf-text-secondary)] hover:text-amber-600 dark:hover:text-amber-400 hover:bg-[var(--tf-bg-secondary)] rounded-md"
                            title="Cancel"
                            aria-label="Cancel"
                          >
                            <X className="w-3.5 h-3.5" />
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => onDeleteJob(job.id)}
                          className="p-1.5 text-[var(--tf-text-secondary)] hover:text-red-600 dark:hover:text-red-400 hover:bg-[var(--tf-bg-secondary)] rounded-md"
                          title="Remove"
                          aria-label="Remove"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );

  return (
    <div className="space-y-5">
      {/* Queue Actions & Scheduler Controls */}
      <div className="bg-[var(--tf-surface)] border border-[var(--tf-border)] rounded-xl p-4 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-sm font-semibold text-[var(--tf-text)]">
              Smart Download Queue Scheduler
            </h2>
            <p className="text-xs text-[var(--tf-text-secondary)] mt-0.5">
              Simultaneous download slots operate independently from per-file connections/chunks, with anti-starvation priority aging.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={busy}
              onClick={() => void handleQueueCommand(queuePaused ? 'resume_queue' : 'pause_queue')}
              className={`inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium rounded-lg border transition-colors ${
                queuePaused
                  ? 'bg-emerald-600 border-emerald-600 text-white hover:bg-emerald-700'
                  : 'bg-[var(--tf-bg-secondary)] border-[var(--tf-border)] text-[var(--tf-text)] hover:bg-[var(--tf-surface-hover)]'
              }`}
            >
              {queuePaused ? <Play className="w-3.5 h-3.5" /> : <Pause className="w-3.5 h-3.5" />}
              <span>{queuePaused ? 'Resume Entire Queue' : 'Pause Entire Queue'}</span>
            </button>
            {completedJobs.length > 0 && (
              <button
                type="button"
                disabled={busy}
                onClick={() => void handleQueueCommand('clear_completed')}
                className="px-3 py-2 text-xs font-medium rounded-lg border border-[var(--tf-border)] bg-[var(--tf-surface)] text-[var(--tf-text-secondary)] hover:text-[var(--tf-text)]"
              >
                Clear Completed
              </button>
            )}
            {failedJobs.length > 0 && (
              <button
                type="button"
                disabled={busy}
                onClick={() => void handleQueueCommand('clear_failed')}
                className="px-3 py-2 text-xs font-medium rounded-lg border border-[var(--tf-border)] bg-[var(--tf-surface)] text-[var(--tf-text-secondary)] hover:text-[var(--tf-text)]"
              >
                Clear Failed
              </button>
            )}
            <button
              type="button"
              onClick={() => onNavigate('new-download')}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 bg-[var(--tf-accent)] hover:bg-[var(--tf-accent-hover)] text-white text-xs font-medium rounded-lg whitespace-nowrap"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>Add to Queue</span>
            </button>
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-4 gap-3 pt-3 border-t border-[var(--tf-border)] items-end">
          <div className="space-y-1">
            <label htmlFor="q-conc" className="block text-xs text-[var(--tf-text-secondary)]">
              Max Concurrent Downloads (1–12)
            </label>
            <input
              id="q-conc"
              type="number"
              min={1}
              max={12}
              value={maxConcurrent}
              onChange={(e) => setMaxConcurrent(Math.max(1, Math.min(12, Number(e.target.value) || 1)))}
              className="w-full px-3 py-1.5 tf-input rounded-lg text-xs font-mono"
            />
          </div>
          <div className="space-y-1">
            <label htmlFor="q-cap" className="block text-xs text-[var(--tf-text-secondary)]">
              Max Queued Limit
            </label>
            <input
              id="q-cap"
              type="number"
              min={1}
              max={2000}
              value={maxQueued}
              onChange={(e) => setMaxQueued(Math.max(1, Math.min(2000, Number(e.target.value) || 200)))}
              className="w-full px-3 py-1.5 tf-input rounded-lg text-xs font-mono"
            />
          </div>
          <label className="flex items-center gap-2 text-xs text-[var(--tf-text)] pb-1.5 cursor-pointer">
            <input
              type="checkbox"
              checked={autoStartQueue}
              onChange={(e) => setAutoStartQueue(e.target.checked)}
              className="w-4 h-4 accent-[var(--tf-accent)] rounded"
            />
            <span>Auto-start queue on launch</span>
          </label>
          <div className="flex justify-end">
            <button
              type="button"
              disabled={busy}
              onClick={() => void handleSaveQueueLimits()}
              className="px-3.5 py-1.5 rounded-lg bg-[var(--tf-bg-secondary)] border border-[var(--tf-border)] hover:bg-[var(--tf-surface-hover)] text-xs font-medium text-[var(--tf-text)]"
            >
              Apply Queue Limits
            </button>
          </div>
        </div>
        {notice && <div className="text-xs text-[var(--tf-accent)]">{notice}</div>}
      </div>

      {renderSectionTable('Active Transfers', activeJobs, 'No active downloads running right now.', {
        showPriority: true,
      })}
      {renderSectionTable('Queued', queuedJobs, 'Queue is currently empty.', {
        allowReorder: true,
        showPriority: true,
      })}
      {renderSectionTable('Paused', pausedJobs, 'No paused downloads.')}
      {failedJobs.length > 0 &&
        renderSectionTable('Failed & Cancelled', failedJobs, 'No failed downloads.')}
      {completedJobs.length > 0 &&
        renderSectionTable('Completed', completedJobs.slice(0, 20), 'No completed downloads yet.')}
    </div>
  );
}

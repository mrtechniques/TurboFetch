import React, { useState } from 'react';
import { ArrowRight, Link2, Pause, Play, Plus, SlidersHorizontal, X } from 'lucide-react';
import {
  formatBytes,
  formatEta,
  formatSpeed,
  type ChunkRecord,
  type DownloadEventRecord,
  type DownloadJob,
  type DownloadProfileId,
  type ScreenId,
  type TelemetryPoint,
} from '../types/turbofetch';
import { StatusText } from '../components/common/StatusText';
import { deriveAnimationState } from '../animations/turbofetchAnimationStates';
import { TurboFetchTransferVisualizer } from '../components/animations/TurboFetchTransferVisualizer';

interface DashboardScreenProps {
  jobs: DownloadJob[];
  chunksByJob: Record<string, ChunkRecord[]>;
  eventsByJob: Record<string, DownloadEventRecord[]>;
  activeProfile: DownloadProfileId;
  localEngineReachable: boolean;
  telemetry: TelemetryPoint[];
  onNavigate: (screen: ScreenId) => void;
  onJobAction: (id: string, action: 'pause' | 'resume' | 'cancel' | 'retry') => void;
  onQuickAddUrl: (url: string) => Promise<void>;
  onConfigureUrl: (url: string) => void;
}

export function DashboardScreen({
  jobs,
  chunksByJob,
  eventsByJob,
  activeProfile,
  localEngineReachable,
  telemetry,
  onNavigate,
  onJobAction,
  onQuickAddUrl,
  onConfigureUrl,
}: DashboardScreenProps) {
  const [quickUrl, setQuickUrl] = useState('');
  const [quickBusy, setQuickBusy] = useState(false);
  const [quickError, setQuickError] = useState<string | null>(null);

  const activeJobs = jobs.filter((j) =>
    ['downloading', 'probing', 'verifying', 'paused'].includes(j.status)
  );
  const runningJobs = jobs.filter((j) => j.status === 'downloading');
  const queuedJobs = jobs.filter((j) => j.status === 'queued');
  const completedJobs = jobs.filter((j) => j.status === 'completed');

  const currentSpeedBps = runningJobs.reduce((acc, j) => acc + (j.speed_bps || 0), 0);
  const totalDownloadedBytes = jobs.reduce((acc, j) => acc + (j.downloaded_bytes || 0), 0);
  const recentJobs = jobs.slice(0, 6);

  const maxSpeed = Math.max(1024, ...telemetry.map((t) => t.speedBps));
  const width = 640;
  const height = 160;
  const points =
    telemetry.length > 1
      ? telemetry
          .map((point, idx) => {
            const x = (idx / (telemetry.length - 1)) * width;
            const y = height - (point.speedBps / maxSpeed) * (height - 20) - 10;
            return `${x.toFixed(1)},${y.toFixed(1)}`;
          })
          .join(' ')
      : `0,${height - 10} ${width},${height - 10}`;
  const areaPoints = `0,${height} ${points} ${width},${height}`;

  const handleQuickSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!quickUrl.trim()) {
      setQuickError('Enter a valid http:// or https:// download URL.');
      return;
    }
    setQuickError(null);
    setQuickBusy(true);
    try {
      await onQuickAddUrl(quickUrl.trim());
      setQuickUrl('');
    } catch (err) {
      setQuickError(err instanceof Error ? err.message : 'Unable to start transfer');
    } finally {
      setQuickBusy(false);
    }
  };

  return (
    <div className="space-y-6">
      {/* Quick URL Input & Add Download Bar */}
      <form
        onSubmit={handleQuickSubmit}
        className="bg-[var(--tf-surface)] border border-[var(--tf-border)] rounded-xl p-4 shadow-xs space-y-2.5"
      >
        <div className="flex flex-col sm:flex-row sm:items-center gap-2.5">
          <div className="relative flex-1">
            <Link2 className="w-4 h-4 text-[var(--tf-text-secondary)] absolute left-3.5 top-3" />
            <input
              type="url"
              value={quickUrl}
              onChange={(e) => {
                setQuickUrl(e.target.value);
                if (quickError) setQuickError(null);
              }}
              placeholder="Paste a direct download URL (https://...) to start or configure chunks"
              aria-label="Download URL"
              className="w-full pl-10 pr-3.5 py-2.5 tf-input rounded-lg text-sm font-mono"
            />
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => onConfigureUrl(quickUrl)}
              className="inline-flex items-center justify-center gap-1.5 px-3.5 py-2.5 bg-[var(--tf-surface)] hover:bg-[var(--tf-surface-hover)] border border-[var(--tf-border)] text-[var(--tf-text)] text-sm font-medium rounded-lg transition-colors whitespace-nowrap"
            >
              <SlidersHorizontal className="w-4 h-4 text-[var(--tf-text-secondary)]" />
              <span>Configure</span>
            </button>
            <button
              type="submit"
              disabled={quickBusy}
              className="inline-flex items-center justify-center gap-1.5 px-4 py-2.5 bg-[var(--tf-accent)] hover:bg-[var(--tf-accent-hover)] text-white text-sm font-medium rounded-lg transition-colors whitespace-nowrap disabled:opacity-50"
            >
              <Plus className="w-4 h-4" />
              <span>{quickBusy ? 'Adding...' : 'Add Download'}</span>
            </button>
          </div>
        </div>
        {quickError && (
          <div className="text-xs text-red-600 dark:text-red-400">{quickError}</div>
        )}
      </form>

      {/* Summary Cards */}
      <div className="grid grid-cols-2 md:grid-cols-3 xl:grid-cols-5 gap-4">
        <div className="bg-[var(--tf-surface)] border border-[var(--tf-border)] rounded-xl p-4">
          <div className="text-xs text-[var(--tf-text-secondary)]">Current Download Speed</div>
          <div className="mt-2 font-mono tabular-nums text-2xl font-semibold text-[var(--tf-accent)]">
            {formatSpeed(currentSpeedBps)}
          </div>
          <div className="mt-1 text-xs text-[var(--tf-text-secondary)]">
            {activeProfile === 'max_speed' ? 'Maximum Speed · 4–64 conn' : 'Balanced · 4–16 conn'}
          </div>
        </div>

        <div className="bg-[var(--tf-surface)] border border-[var(--tf-border)] rounded-xl p-4">
          <div className="text-xs text-[var(--tf-text-secondary)]">Total Downloaded Data</div>
          <div className="mt-2 font-mono tabular-nums text-2xl font-semibold text-[var(--tf-text)]">
            {formatBytes(totalDownloadedBytes)}
          </div>
          <div className="mt-1 text-xs text-[var(--tf-text-secondary)]">
            Across {jobs.length} tracked jobs
          </div>
        </div>

        <div className="bg-[var(--tf-surface)] border border-[var(--tf-border)] rounded-xl p-4">
          <div className="text-xs text-[var(--tf-text-secondary)]">Active Downloads</div>
          <div className="mt-2 font-mono tabular-nums text-2xl font-semibold text-[var(--tf-text)]">
            {runningJobs.length}
          </div>
          <div className="mt-1 text-xs text-[var(--tf-text-secondary)]">
            {activeJobs.filter((j) => j.status === 'paused').length} paused
          </div>
        </div>

        <div className="bg-[var(--tf-surface)] border border-[var(--tf-border)] rounded-xl p-4">
          <div className="text-xs text-[var(--tf-text-secondary)]">Queue Count</div>
          <div className="mt-2 font-mono tabular-nums text-2xl font-semibold text-[var(--tf-text)]">
            {queuedJobs.length}
          </div>
          <div className="mt-1 text-xs text-[var(--tf-text-secondary)]">Ready for dispatch</div>
        </div>

        <div className="bg-[var(--tf-surface)] border border-[var(--tf-border)] rounded-xl p-4 col-span-2 md:col-span-1">
          <div className="text-xs text-[var(--tf-text-secondary)]">Completed Downloads</div>
          <div className="mt-2 font-mono tabular-nums text-2xl font-semibold text-emerald-600 dark:text-emerald-400">
            {completedJobs.length}
          </div>
          <div className="mt-1 text-xs text-[var(--tf-text-secondary)]">Verified transfers</div>
        </div>
      </div>

      {/* Network Throughput Chart */}
      <section className="bg-[var(--tf-surface)] border border-[var(--tf-border)] rounded-xl p-5">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 mb-4">
          <div>
            <h2 className="text-base font-semibold text-[var(--tf-text)]">Network Activity</h2>
            <p className="text-xs text-[var(--tf-text-secondary)] mt-0.5">
              Measured aggregate throughput reported by the active transfer engine or browser stream.
            </p>
          </div>
          <div className="text-xs font-mono tabular-nums text-[var(--tf-text-secondary)] flex items-center gap-3">
            <span>Peak window: {formatSpeed(maxSpeed === 1024 ? 0 : maxSpeed)}</span>
            <span className="text-[var(--tf-border)]" aria-hidden="true">·</span>
            <span
              className={
                localEngineReachable
                  ? 'text-[var(--tf-accent)] font-medium'
                  : 'text-[var(--tf-text-secondary)]'
              }
            >
              {localEngineReachable ? 'Local Python Engine Live' : 'Control Plane Standby'}
            </span>
          </div>
        </div>

        <div className="w-full overflow-hidden rounded-lg bg-[var(--tf-bg-secondary)] border border-[var(--tf-border)] p-3">
          <svg
            viewBox={`0 0 ${width} ${height}`}
            className="w-full h-40"
            role="img"
            aria-label="Live network throughput chart"
          >
            <defs>
              <linearGradient id="tfAreaGrad" x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stopColor="var(--tf-accent)" stopOpacity="0.16" />
                <stop offset="100%" stopColor="var(--tf-accent)" stopOpacity="0.0" />
              </linearGradient>
            </defs>
            <line
              x1="0"
              y1={height * 0.25}
              x2={width}
              y2={height * 0.25}
              stroke="var(--tf-border)"
              strokeDasharray="3 4"
            />
            <line
              x1="0"
              y1={height * 0.5}
              x2={width}
              y2={height * 0.5}
              stroke="var(--tf-border)"
              strokeDasharray="3 4"
            />
            <line
              x1="0"
              y1={height * 0.75}
              x2={width}
              y2={height * 0.75}
              stroke="var(--tf-border)"
              strokeDasharray="3 4"
            />
            <polygon points={areaPoints} fill="url(#tfAreaGrad)" />
            <polyline
              fill="none"
              stroke="var(--tf-accent)"
              strokeWidth="2"
              strokeLinejoin="round"
              strokeLinecap="round"
              points={points}
            />
          </svg>
        </div>
      </section>

      {/* Active Engine-Driven Transfer Stage (shown only when an active transfer exists) */}
      {runningJobs.length > 0 && (() => {
        const leadJob = runningJobs[0];
        const leadChunks = chunksByJob[leadJob.id] || [];
        const leadEvents = eventsByJob[leadJob.id] || [];
        const leadPct =
          leadJob.total_bytes && leadJob.total_bytes > 0
            ? Math.min(100, Math.round((leadJob.downloaded_bytes / leadJob.total_bytes) * 100))
            : 0;
        return (
          <section className="bg-[var(--tf-surface)] border border-[var(--tf-border)] rounded-xl p-5 space-y-3">
            <div className="flex items-center justify-between gap-3">
              <div className="min-w-0">
                <div className="text-xs font-medium text-[var(--tf-text-secondary)]">
                  Live Transfer Identity
                </div>
                <h2 className="text-sm font-semibold text-[var(--tf-text)] truncate">
                  {leadJob.filename}
                </h2>
              </div>
              <span className="text-xs font-mono tabular-nums text-[var(--tf-accent)] font-semibold shrink-0">
                {formatSpeed(leadJob.speed_bps)}
              </span>
            </div>
            <TurboFetchTransferVisualizer
              state={deriveAnimationState(leadJob, leadChunks, leadEvents)}
              progressPercent={leadPct}
              logicalChunks={leadChunks.length || leadJob.requested_chunks || 1}
              activeConnections={leadJob.active_connections}
              variant="detailed"
            />
          </section>
        );
      })()}

      {/* Recent Transfers List */}
      <section className="bg-[var(--tf-surface)] border border-[var(--tf-border)] rounded-xl overflow-hidden">
        <div className="px-5 py-4 border-b border-[var(--tf-border)] flex items-center justify-between gap-4">
          <div>
            <h2 className="text-base font-semibold text-[var(--tf-text)]">
              Individual Download Progress
            </h2>
            <p className="text-xs text-[var(--tf-text-secondary)] mt-0.5">
              Direct device-to-origin transfers synced through SQLite control state.
            </p>
          </div>
          <button
            type="button"
            onClick={() => onNavigate('active-downloads')}
            className="inline-flex items-center gap-1.5 text-xs font-medium text-[var(--tf-accent)] hover:text-[var(--tf-accent-hover)] whitespace-nowrap shrink-0"
          >
            <span>View All Active</span>
            <ArrowRight className="w-3.5 h-3.5" />
          </button>
        </div>

        {recentJobs.length === 0 ? (
          <div className="px-6 py-12 text-center">
            <p className="text-sm text-[var(--tf-text)] font-medium">
              No download jobs recorded yet
            </p>
            <p className="text-xs text-[var(--tf-text-secondary)] mt-1 max-w-md mx-auto">
              Paste a download URL above or open New Download to validate SSRF safety and dispatch to your local Python engine or device queue.
            </p>
            <button
              type="button"
              onClick={() => onNavigate('new-download')}
              className="mt-5 inline-flex items-center gap-2 px-4 py-2 bg-[var(--tf-accent)] hover:bg-[var(--tf-accent-hover)] text-white text-sm font-medium rounded-lg transition-colors whitespace-nowrap"
            >
              <Plus className="w-4 h-4" />
              <span>Create First Download</span>
            </button>
          </div>
        ) : (
          <div className="divide-y divide-[var(--tf-border)]">
            {recentJobs.map((job) => {
              const pct =
                job.total_bytes && job.total_bytes > 0
                  ? Math.min(100, Math.round((job.downloaded_bytes / job.total_bytes) * 100))
                  : job.status === 'completed'
                    ? 100
                    : 0;
              const jobChunks = chunksByJob[job.id] || [];
              const jobEvents = eventsByJob[job.id] || [];
              const animState = deriveAnimationState(job, jobChunks, jobEvents);
              return (
                <div
                  key={job.id}
                  className="px-5 py-4 hover:bg-[var(--tf-surface-hover)] transition-colors"
                >
                  <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
                    <div className="flex items-center gap-3.5 min-w-0 flex-1">
                      <TurboFetchTransferVisualizer
                        state={animState}
                        progressPercent={pct}
                        logicalChunks={jobChunks.length || job.requested_chunks || 1}
                        activeConnections={job.active_connections}
                        variant="compact"
                      />
                      <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-3 flex-wrap">
                        <span className="text-sm font-medium text-[var(--tf-text)] truncate max-w-md">
                          {job.filename}
                        </span>
                        <StatusText status={job.status} />
                      </div>
                      <div className="mt-1 flex items-center gap-2 text-xs text-[var(--tf-text-secondary)] flex-wrap font-mono tabular-nums">
                        <span>{job.profile === 'max_speed' ? 'Maximum Speed' : 'Balanced'}</span>
                        <span aria-hidden="true">·</span>
                        <span>{job.media_protocol.toUpperCase()}</span>
                        <span aria-hidden="true">·</span>
                        <span>
                          {formatBytes(job.downloaded_bytes)} / {formatBytes(job.total_bytes)}
                        </span>
                        <span aria-hidden="true">·</span>
                        <span>{job.active_connections} conn</span>
                      </div>
                      </div>
                    </div>

                    <div className="flex items-center gap-4 shrink-0">
                      <div className="text-right font-mono tabular-nums">
                        <div className="text-sm font-medium text-[var(--tf-accent)]">
                          {formatSpeed(job.speed_bps)}
                        </div>
                        <div className="text-xs text-[var(--tf-text-secondary)]">
                          ETA {formatEta(job.total_bytes, job.downloaded_bytes, job.speed_bps)}
                        </div>
                      </div>

                      <div className="flex items-center gap-1">
                        {job.status === 'downloading' ? (
                          <button
                            type="button"
                            onClick={() => onJobAction(job.id, 'pause')}
                            className="p-2 text-[var(--tf-text-secondary)] hover:text-amber-600 dark:hover:text-amber-400 hover:bg-[var(--tf-bg-secondary)] rounded-lg transition-colors"
                            aria-label={`Pause ${job.filename}`}
                            title="Pause"
                          >
                            <Pause className="w-4 h-4" />
                          </button>
                        ) : job.status === 'paused' || job.status === 'queued' || job.status === 'failed' ? (
                          <button
                            type="button"
                            onClick={() => onJobAction(job.id, 'resume')}
                            className="p-2 text-[var(--tf-text-secondary)] hover:text-[var(--tf-accent)] hover:bg-[var(--tf-bg-secondary)] rounded-lg transition-colors"
                            aria-label={`Resume ${job.filename}`}
                            title="Resume / Start"
                          >
                            <Play className="w-4 h-4" />
                          </button>
                        ) : null}
                        {job.status !== 'completed' && job.status !== 'cancelled' && (
                          <button
                            type="button"
                            onClick={() => onJobAction(job.id, 'cancel')}
                            className="p-2 text-[var(--tf-text-secondary)] hover:text-red-600 dark:hover:text-red-400 hover:bg-[var(--tf-bg-secondary)] rounded-lg transition-colors"
                            aria-label={`Cancel ${job.filename}`}
                            title="Cancel"
                          >
                            <X className="w-4 h-4" />
                          </button>
                        )}
                      </div>
                    </div>
                  </div>

                  <div className="mt-3 h-1.5 w-full bg-[var(--tf-bg-secondary)] border border-[var(--tf-border)] rounded-full overflow-hidden">
                    <div
                      className={`h-full transition-all duration-200 ${
                        job.status === 'completed'
                          ? 'bg-emerald-600 dark:bg-emerald-500'
                          : job.status === 'failed'
                            ? 'bg-red-600 dark:bg-red-500'
                            : 'bg-[var(--tf-accent)]'
                      }`}
                      style={{ width: `${pct}%` }}
                    />
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </section>
    </div>
  );
}

import React from 'react';
import { ArrowRight, Pause, Play, Plus, X } from 'lucide-react';
import {
  formatBytes,
  formatEta,
  formatSpeed,
  type DownloadJob,
  type DownloadProfileId,
  type ScreenId,
  type TelemetryPoint,
} from '../types/turbofetch';
import { StatusText } from '../components/common/StatusText';

interface DashboardScreenProps {
  jobs: DownloadJob[];
  activeProfile: DownloadProfileId;
  localEngineReachable: boolean;
  telemetry: TelemetryPoint[];
  onNavigate: (screen: ScreenId) => void;
  onJobAction: (id: string, action: 'pause' | 'resume' | 'cancel' | 'retry') => void;
}

export function DashboardScreen({
  jobs,
  activeProfile,
  localEngineReachable,
  telemetry,
  onNavigate,
  onJobAction,
}: DashboardScreenProps) {
  const activeJobs = jobs.filter((j) => ['downloading', 'probing', 'verifying', 'paused'].includes(j.status));
  const runningJobs = jobs.filter((j) => j.status === 'downloading');
  const queuedJobs = jobs.filter((j) => j.status === 'queued');
  const completedJobs = jobs.filter((j) => j.status === 'completed');

  const currentSpeedBps = runningJobs.reduce((acc, j) => acc + (j.speed_bps || 0), 0);
  const totalDownloadedBytes = jobs.reduce((acc, j) => acc + (j.downloaded_bytes || 0), 0);

  const recentJobs = jobs.slice(0, 6);

  // Build clean SVG polyline from real telemetry samples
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

  return (
    <div className="space-y-6">
      <div className="grid grid-cols-2 md:grid-cols-3 xl:grid-cols-5 gap-4">
        <div className="bg-[#101A30] border border-[#1E2E4E] rounded-xl p-4">
          <div className="text-xs text-slate-400">Current Download Speed</div>
          <div className="mt-2 font-mono tabular-nums text-2xl font-semibold text-cyan-300">
            {formatSpeed(currentSpeedBps)}
          </div>
          <div className="mt-1 text-xs text-slate-400">
            {activeProfile === 'max_speed' ? 'Maximum Speed · 4–64 conn' : 'Balanced · 4–16 conn'}
          </div>
        </div>

        <div className="bg-[#101A30] border border-[#1E2E4E] rounded-xl p-4">
          <div className="text-xs text-slate-400">Total Downloaded Data</div>
          <div className="mt-2 font-mono tabular-nums text-2xl font-semibold text-slate-100">
            {formatBytes(totalDownloadedBytes)}
          </div>
          <div className="mt-1 text-xs text-slate-400">Across {jobs.length} tracked jobs</div>
        </div>

        <div className="bg-[#101A30] border border-[#1E2E4E] rounded-xl p-4">
          <div className="text-xs text-slate-400">Active Downloads</div>
          <div className="mt-2 font-mono tabular-nums text-2xl font-semibold text-slate-100">
            {runningJobs.length}
          </div>
          <div className="mt-1 text-xs text-slate-400">
            {activeJobs.filter((j) => j.status === 'paused').length} paused
          </div>
        </div>

        <div className="bg-[#101A30] border border-[#1E2E4E] rounded-xl p-4">
          <div className="text-xs text-slate-400">Queue Count</div>
          <div className="mt-2 font-mono tabular-nums text-2xl font-semibold text-slate-100">
            {queuedJobs.length}
          </div>
          <div className="mt-1 text-xs text-slate-400">Ready for dispatch</div>
        </div>

        <div className="bg-[#101A30] border border-[#1E2E4E] rounded-xl p-4 col-span-2 md:col-span-1">
          <div className="text-xs text-slate-400">Completed Downloads</div>
          <div className="mt-2 font-mono tabular-nums text-2xl font-semibold text-emerald-400">
            {completedJobs.length}
          </div>
          <div className="mt-1 text-xs text-slate-400">Verified transfers</div>
        </div>
      </div>

      <section className="bg-[#101A30] border border-[#1E2E4E] rounded-xl p-5">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 mb-4">
          <div>
            <h2 className="font-display text-base font-semibold text-slate-100">
              Network Activity
            </h2>
            <p className="text-xs text-slate-400 mt-0.5">
              Measured aggregate throughput reported by the active transfer engine or browser stream.
            </p>
          </div>
          <div className="text-xs font-mono tabular-nums text-slate-300 flex items-center gap-3">
            <span>Peak window: {formatSpeed(maxSpeed === 1024 ? 0 : maxSpeed)}</span>
            <span className="text-slate-600" aria-hidden="true">·</span>
            <span className={localEngineReachable ? 'text-cyan-400' : 'text-slate-400'}>
              {localEngineReachable ? 'Local Python Engine Live' : 'Control Plane Standby'}
            </span>
          </div>
        </div>

        <div className="w-full overflow-hidden rounded-lg bg-[#070D1A] border border-[#1E2E4E] p-3">
          <svg
            viewBox={`0 0 ${width} ${height}`}
            className="w-full h-40"
            role="img"
            aria-label="Live network throughput chart"
          >
            <defs>
              <linearGradient id="tfAreaGrad" x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stopColor="#06B6D4" stopOpacity="0.28" />
                <stop offset="100%" stopColor="#06B6D4" stopOpacity="0.0" />
              </linearGradient>
            </defs>
            <line x1="0" y1={height * 0.25} x2={width} y2={height * 0.25} stroke="#1E2E4E" strokeDasharray="3 4" />
            <line x1="0" y1={height * 0.5} x2={width} y2={height * 0.5} stroke="#1E2E4E" strokeDasharray="3 4" />
            <line x1="0" y1={height * 0.75} x2={width} y2={height * 0.75} stroke="#1E2E4E" strokeDasharray="3 4" />
            <polygon points={areaPoints} fill="url(#tfAreaGrad)" />
            <polyline
              fill="none"
              stroke="#22D3EE"
              strokeWidth="2"
              strokeLinejoin="round"
              strokeLinecap="round"
              points={points}
            />
          </svg>
        </div>
      </section>

      <section className="bg-[#101A30] border border-[#1E2E4E] rounded-xl overflow-hidden">
        <div className="px-5 py-4 border-b border-[#1E2E4E] flex items-center justify-between gap-4">
          <div>
            <h2 className="font-display text-base font-semibold text-slate-100">
              Individual Download Progress
            </h2>
            <p className="text-xs text-slate-400 mt-0.5">
              Direct device-to-origin transfers synced through SQLite control state.
            </p>
          </div>
          <button
            type="button"
            onClick={() => onNavigate('active-downloads')}
            className="inline-flex items-center gap-1.5 text-xs font-medium text-cyan-400 hover:text-cyan-300 whitespace-nowrap shrink-0"
          >
            <span>View All Active</span>
            <ArrowRight className="w-3.5 h-3.5" />
          </button>
        </div>

        {recentJobs.length === 0 ? (
          <div className="px-6 py-12 text-center">
            <p className="text-sm text-slate-300 font-medium">No download jobs recorded yet</p>
            <p className="text-xs text-slate-400 mt-1 max-w-md mx-auto">
              Add a download URL to validate SSRF safety, select Maximum Speed or Balanced mode, and dispatch to your local Python engine or device queue.
            </p>
            <button
              type="button"
              onClick={() => onNavigate('new-download')}
              className="mt-5 inline-flex items-center gap-2 px-4 py-2 bg-blue-600 hover:bg-blue-500 text-white text-sm font-medium rounded-lg transition-colors whitespace-nowrap"
            >
              <Plus className="w-4 h-4" />
              <span>Create First Download</span>
            </button>
          </div>
        ) : (
          <div className="divide-y divide-[#1E2E4E]">
            {recentJobs.map((job) => {
              const pct =
                job.total_bytes && job.total_bytes > 0
                  ? Math.min(100, Math.round((job.downloaded_bytes / job.total_bytes) * 100))
                  : job.status === 'completed'
                    ? 100
                    : 0;
              return (
                <div key={job.id} className="px-5 py-4 hover:bg-[#14203A] transition-colors">
                  <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-3 flex-wrap">
                        <span className="text-sm font-medium text-slate-100 truncate max-w-md">
                          {job.filename}
                        </span>
                        <StatusText status={job.status} />
                      </div>
                      <div className="mt-1 flex items-center gap-2 text-xs text-slate-400 flex-wrap font-mono tabular-nums">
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

                    <div className="flex items-center gap-4 shrink-0">
                      <div className="text-right font-mono tabular-nums">
                        <div className="text-sm font-medium text-cyan-300">{formatSpeed(job.speed_bps)}</div>
                        <div className="text-xs text-slate-400">
                          ETA {formatEta(job.total_bytes, job.downloaded_bytes, job.speed_bps)}
                        </div>
                      </div>

                      <div className="flex items-center gap-1">
                        {job.status === 'downloading' ? (
                          <button
                            type="button"
                            onClick={() => onJobAction(job.id, 'pause')}
                            className="p-2 text-slate-300 hover:text-amber-300 hover:bg-[#0B1325] rounded-lg transition-colors"
                            aria-label={`Pause ${job.filename}`}
                            title="Pause"
                          >
                            <Pause className="w-4 h-4" />
                          </button>
                        ) : job.status === 'paused' || job.status === 'queued' || job.status === 'failed' ? (
                          <button
                            type="button"
                            onClick={() => onJobAction(job.id, 'resume')}
                            className="p-2 text-slate-300 hover:text-cyan-300 hover:bg-[#0B1325] rounded-lg transition-colors"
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
                            className="p-2 text-slate-400 hover:text-red-400 hover:bg-[#0B1325] rounded-lg transition-colors"
                            aria-label={`Cancel ${job.filename}`}
                            title="Cancel"
                          >
                            <X className="w-4 h-4" />
                          </button>
                        )}
                      </div>
                    </div>
                  </div>

                  <div className="mt-3 h-1.5 w-full bg-[#070D1A] rounded-full overflow-hidden">
                    <div
                      className={`h-full transition-all duration-200 ${
                        job.status === 'completed'
                          ? 'bg-emerald-500'
                          : job.status === 'failed'
                            ? 'bg-red-500'
                            : 'bg-cyan-400'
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

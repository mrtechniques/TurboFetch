import React from 'react';
import { formatBytes, formatSpeed, type AnalyticsSummary } from '../types/turbofetch';

interface DownloadAnalyticsScreenProps {
  analytics: AnalyticsSummary | null;
}

export function DownloadAnalyticsScreen({ analytics }: DownloadAnalyticsScreenProps) {
  const totals = analytics?.totals || {
    total_jobs: 0,
    active_jobs: 0,
    queued_jobs: 0,
    completed_jobs: 0,
    failed_jobs: 0,
    total_downloaded_bytes: 0,
    aggregate_speed_bps: 0,
    highest_peak_speed_bps: 0,
  };

  const historical = analytics?.historicalStats || {
    recorded_runs: 0,
    mean_avg_speed_bps: 0,
    all_time_peak_bps: 0,
    total_retries: 0,
  };

  const successRate =
    totals.completed_jobs + totals.failed_jobs > 0
      ? Math.round((totals.completed_jobs / (totals.completed_jobs + totals.failed_jobs)) * 100)
      : 100;

  const byProfile = analytics?.byProfile || [];
  const byProtocol = analytics?.byProtocol || [];
  const maxProfileBytes = Math.max(1, ...byProfile.map((p) => p.bytes));
  const maxProtoCount = Math.max(1, ...byProtocol.map((p) => p.count));

  return (
    <div className="space-y-6">
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="bg-[var(--tf-surface)] border border-[var(--tf-border)] rounded-xl p-4">
          <div className="text-xs text-[var(--tf-text-secondary)]">Cumulative Volume</div>
          <div className="mt-2 font-mono tabular-nums text-2xl font-semibold text-[var(--tf-text)]">
            {formatBytes(totals.total_downloaded_bytes)}
          </div>
          <div className="mt-1 text-xs text-[var(--tf-text-secondary)]">
            Verified across SQLite store
          </div>
        </div>

        <div className="bg-[var(--tf-surface)] border border-[var(--tf-border)] rounded-xl p-4">
          <div className="text-xs text-[var(--tf-text-secondary)]">Live / Peak Throughput</div>
          <div className="mt-2 font-mono tabular-nums text-2xl font-semibold text-[var(--tf-accent)]">
            {formatSpeed(totals.aggregate_speed_bps)}
          </div>
          <div className="mt-1 text-xs font-mono text-[var(--tf-text-secondary)]">
            Peak {formatSpeed(Math.max(totals.highest_peak_speed_bps, historical.all_time_peak_bps))} ·{' '}
            {totals.active_jobs} active
          </div>
        </div>

        <div className="bg-[var(--tf-surface)] border border-[var(--tf-border)] rounded-xl p-4">
          <div className="text-xs text-[var(--tf-text-secondary)]">Completion Reliability</div>
          <div className="mt-2 font-mono tabular-nums text-2xl font-semibold text-emerald-600 dark:text-emerald-400">
            {successRate}%
          </div>
          <div className="mt-1 text-xs text-[var(--tf-text-secondary)]">
            {totals.completed_jobs} completed · {totals.failed_jobs} failed ·{' '}
            {historical.total_retries} retries
          </div>
        </div>

        <div className="bg-[var(--tf-surface)] border border-[var(--tf-border)] rounded-xl p-4">
          <div className="text-xs text-[var(--tf-text-secondary)]">Historical Mean Speed</div>
          <div className="mt-2 font-mono tabular-nums text-2xl font-semibold text-[var(--tf-text)]">
            {formatSpeed(historical.mean_avg_speed_bps)}
          </div>
          <div className="mt-1 text-xs text-[var(--tf-text-secondary)]">
            {historical.recorded_runs} logged runs · {totals.queued_jobs} queued
          </div>
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <section className="bg-[var(--tf-surface)] border border-[var(--tf-border)] rounded-xl p-5 space-y-4">
          <div>
            <h2 className="text-base font-semibold text-[var(--tf-text)]">
              Volume by Download Profile
            </h2>
            <p className="text-xs text-[var(--tf-text-secondary)] mt-0.5">
              Comparison of Maximum Speed (4–64 conn) vs Balanced (4–16 conn) transfers.
            </p>
          </div>

          {byProfile.length === 0 ? (
            <p className="text-xs text-[var(--tf-text-secondary)] py-6">
              No profile telemetry recorded yet.
            </p>
          ) : (
            <div className="space-y-4">
              {byProfile.map((row) => (
                <div key={row.profile} className="space-y-1.5">
                  <div className="flex items-center justify-between text-xs">
                    <span className="font-medium text-[var(--tf-text)]">
                      {row.profile === 'max_speed' ? 'Maximum Speed' : 'Balanced'}
                    </span>
                    <span className="font-mono tabular-nums text-[var(--tf-text-secondary)]">
                      {row.count} jobs · {formatBytes(row.bytes)}
                    </span>
                  </div>
                  <div className="h-2 bg-[var(--tf-bg-secondary)] border border-[var(--tf-border)] rounded-full overflow-hidden">
                    <div
                      className={
                        row.profile === 'max_speed'
                          ? 'h-full bg-[var(--tf-accent)]'
                          : 'h-full bg-indigo-500'
                      }
                      style={{
                        width: `${Math.max(4, Math.round((row.bytes / maxProfileBytes) * 100))}%`,
                      }}
                    />
                  </div>
                </div>
              ))}
            </div>
          )}
        </section>

        <section className="bg-[var(--tf-surface)] border border-[var(--tf-border)] rounded-xl p-5 space-y-4">
          <div>
            <h2 className="text-base font-semibold text-[var(--tf-text)]">
              Transport & Media Protocol Distribution
            </h2>
            <p className="text-xs text-[var(--tf-text-secondary)] mt-0.5">
              Breakdown across HTTPS, HTTP, HLS (.m3u8), and DASH (.mpd) manifests.
            </p>
          </div>

          {byProtocol.length === 0 ? (
            <p className="text-xs text-[var(--tf-text-secondary)] py-6">
              No protocol metrics recorded yet.
            </p>
          ) : (
            <div className="space-y-4">
              {byProtocol.map((row) => (
                <div key={row.protocol} className="space-y-1.5">
                  <div className="flex items-center justify-between text-xs">
                    <span className="font-mono font-medium text-[var(--tf-text)] uppercase">
                      {row.protocol}
                    </span>
                    <span className="font-mono tabular-nums text-[var(--tf-text-secondary)]">
                      {row.count} jobs · {formatBytes(row.bytes)}
                    </span>
                  </div>
                  <div className="h-2 bg-[var(--tf-bg-secondary)] border border-[var(--tf-border)] rounded-full overflow-hidden">
                    <div
                      className="h-full bg-emerald-600 dark:bg-emerald-500"
                      style={{
                        width: `${Math.max(4, Math.round((row.count / maxProtoCount) * 100))}%`,
                      }}
                    />
                  </div>
                </div>
              ))}
            </div>
          )}
        </section>
      </div>
    </div>
  );
}

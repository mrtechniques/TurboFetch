import React from 'react';
import { Check, Gauge, Zap } from 'lucide-react';
import type { DownloadProfileId } from '../types/turbofetch';

interface DownloadProfilesScreenProps {
  activeProfile: DownloadProfileId;
  onSelectProfile: (profile: DownloadProfileId) => void;
}

export function DownloadProfilesScreen({
  activeProfile,
  onSelectProfile,
}: DownloadProfilesScreenProps) {
  return (
    <div className="max-w-5xl space-y-6">
      <div>
        <p className="text-sm text-[var(--tf-text-secondary)]">
          Select the default adaptive concurrency profile for new transfers. Your choice is persisted in SQLite user preferences and synced across paired devices.
        </p>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <section
          className={`bg-[var(--tf-surface)] rounded-xl p-6 border transition-colors ${
            activeProfile === 'max_speed'
              ? 'border-[var(--tf-accent)]'
              : 'border-[var(--tf-border)]'
          }`}
        >
          <div className="flex items-start justify-between gap-4">
            <div className="flex items-center gap-3">
              <div className="w-10 h-10 rounded-lg bg-[var(--tf-accent-soft)] border border-[var(--tf-border)] flex items-center justify-center">
                <Zap className="w-5 h-5 text-[var(--tf-accent)]" />
              </div>
              <div>
                <h2 className="text-lg font-semibold text-[var(--tf-text)]">Maximum Speed</h2>
                <div className="text-xs font-mono text-[var(--tf-accent)]">
                  Adaptive 4–64 connections
                </div>
              </div>
            </div>

            <button
              type="button"
              onClick={() => onSelectProfile('max_speed')}
              className={`px-4 py-2 text-xs font-medium rounded-lg transition-colors whitespace-nowrap shrink-0 ${
                activeProfile === 'max_speed'
                  ? 'bg-[var(--tf-accent-soft)] text-[var(--tf-accent-text)] border border-[var(--tf-accent)]'
                  : 'bg-[var(--tf-accent)] hover:bg-[var(--tf-accent-hover)] text-white'
              }`}
            >
              {activeProfile === 'max_speed' ? (
                <span className="inline-flex items-center gap-1.5">
                  <Check className="w-3.5 h-3.5" />
                  Selected Default
                </span>
              ) : (
                'Set as Default'
              )}
            </button>
          </div>

          <p className="mt-4 text-sm text-[var(--tf-text-secondary)]">
            Designed to achieve the highest practical download throughput on broadband and fiber desktop links without saturating remote servers.
          </p>

          <dl className="mt-5 pt-4 border-t border-[var(--tf-border)] space-y-2.5 text-xs">
            <div className="flex justify-between">
              <dt className="text-[var(--tf-text-secondary)]">Connection Range</dt>
              <dd className="font-mono text-[var(--tf-text)]">4 to 64 parallel HTTP Range sockets</dd>
            </div>
            <div className="flex justify-between">
              <dt className="text-[var(--tf-text-secondary)]">Initial Socket Pool</dt>
              <dd className="font-mono text-[var(--tf-text)]">8 connections (+4 scale-up step)</dd>
            </div>
            <div className="flex justify-between">
              <dt className="text-[var(--tf-text-secondary)]">Minimum Chunk Size</dt>
              <dd className="font-mono text-[var(--tf-text)]">512 KiB</dd>
            </div>
            <div className="flex justify-between">
              <dt className="text-[var(--tf-text-secondary)]">Device Resource Guard</dt>
              <dd className="font-mono text-[var(--tf-text)]">90% CPU / 88% RAM ceiling</dd>
            </div>
            <div className="flex justify-between">
              <dt className="text-[var(--tf-text-secondary)]">Range Unsupported Fallback</dt>
              <dd className="font-mono text-[var(--tf-text)]">Automatic single-stream</dd>
            </div>
          </dl>
        </section>

        <section
          className={`bg-[var(--tf-surface)] rounded-xl p-6 border transition-colors ${
            activeProfile === 'balanced'
              ? 'border-[var(--tf-accent)]'
              : 'border-[var(--tf-border)]'
          }`}
        >
          <div className="flex items-start justify-between gap-4">
            <div className="flex items-center gap-3">
              <div className="w-10 h-10 rounded-lg bg-[var(--tf-bg-secondary)] border border-[var(--tf-border)] flex items-center justify-center">
                <Gauge className="w-5 h-5 text-indigo-600 dark:text-indigo-400" />
              </div>
              <div>
                <h2 className="text-lg font-semibold text-[var(--tf-text)]">Balanced</h2>
                <div className="text-xs font-mono text-indigo-600 dark:text-indigo-400">
                  Adaptive 4–16 connections
                </div>
              </div>
            </div>

            <button
              type="button"
              onClick={() => onSelectProfile('balanced')}
              className={`px-4 py-2 text-xs font-medium rounded-lg transition-colors whitespace-nowrap shrink-0 ${
                activeProfile === 'balanced'
                  ? 'bg-[var(--tf-accent-soft)] text-[var(--tf-accent-text)] border border-[var(--tf-accent)]'
                  : 'bg-[var(--tf-accent)] hover:bg-[var(--tf-accent-hover)] text-white'
              }`}
            >
              {activeProfile === 'balanced' ? (
                <span className="inline-flex items-center gap-1.5">
                  <Check className="w-3.5 h-3.5" />
                  Selected Default
                </span>
              ) : (
                'Set as Default'
              )}
            </button>
          </div>

          <p className="mt-4 text-sm text-[var(--tf-text-secondary)]">
            Provides steady multi-stream acceleration with reduced CPU, memory, and battery impact—tailored for background queues and Android devices.
          </p>

          <dl className="mt-5 pt-4 border-t border-[var(--tf-border)] space-y-2.5 text-xs">
            <div className="flex justify-between">
              <dt className="text-[var(--tf-text-secondary)]">Connection Range</dt>
              <dd className="font-mono text-[var(--tf-text)]">4 to 16 parallel HTTP Range sockets</dd>
            </div>
            <div className="flex justify-between">
              <dt className="text-[var(--tf-text-secondary)]">Initial Socket Pool</dt>
              <dd className="font-mono text-[var(--tf-text)]">4 connections (+2 scale-up step)</dd>
            </div>
            <div className="flex justify-between">
              <dt className="text-[var(--tf-text-secondary)]">Minimum Chunk Size</dt>
              <dd className="font-mono text-[var(--tf-text)]">1 MiB</dd>
            </div>
            <div className="flex justify-between">
              <dt className="text-[var(--tf-text-secondary)]">Device Resource Guard</dt>
              <dd className="font-mono text-[var(--tf-text)]">65% CPU / 75% RAM ceiling</dd>
            </div>
            <div className="flex justify-between">
              <dt className="text-[var(--tf-text-secondary)]">HTTP 429 / 503 Policy</dt>
              <dd className="font-mono text-[var(--tf-text)]">50% immediate backoff + Retry-After</dd>
            </div>
          </dl>
        </section>
      </div>
    </div>
  );
}

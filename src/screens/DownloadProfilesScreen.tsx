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
        <p className="text-sm text-slate-400">
          Select the default adaptive concurrency profile for new transfers. Your choice is persisted in SQLite user preferences and synced across paired devices.
        </p>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <section
          className={`bg-[#101A30] rounded-xl p-6 border transition-colors ${
            activeProfile === 'max_speed' ? 'border-cyan-400/70' : 'border-[#1E2E4E]'
          }`}
        >
          <div className="flex items-start justify-between gap-4">
            <div className="flex items-center gap-3">
              <div className="w-10 h-10 rounded-lg bg-[#070D1A] border border-[#1E2E4E] flex items-center justify-center">
                <Zap className="w-5 h-5 text-cyan-400" />
              </div>
              <div>
                <h2 className="font-display text-lg font-semibold text-slate-100">Maximum Speed</h2>
                <div className="text-xs font-mono text-cyan-300">Adaptive 4–64 connections</div>
              </div>
            </div>

            <button
              type="button"
              onClick={() => onSelectProfile('max_speed')}
              className={`px-4 py-2 text-xs font-medium rounded-lg transition-colors whitespace-nowrap shrink-0 ${
                activeProfile === 'max_speed'
                  ? 'bg-cyan-500/20 text-cyan-200 border border-cyan-400/50'
                  : 'bg-blue-600 hover:bg-blue-500 text-white'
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

          <p className="mt-4 text-sm text-slate-300">
            Designed to achieve the highest practical download throughput on broadband and fiber desktop links without saturating remote servers.
          </p>

          <dl className="mt-5 pt-4 border-t border-[#1E2E4E] space-y-2.5 text-xs">
            <div className="flex justify-between">
              <dt className="text-slate-400">Connection Range</dt>
              <dd className="font-mono text-slate-100">4 to 64 parallel HTTP Range sockets</dd>
            </div>
            <div className="flex justify-between">
              <dt className="text-slate-400">Initial Socket Pool</dt>
              <dd className="font-mono text-slate-100">8 connections (+4 scale-up step)</dd>
            </div>
            <div className="flex justify-between">
              <dt className="text-slate-400">Minimum Chunk Size</dt>
              <dd className="font-mono text-slate-100">512 KiB</dd>
            </div>
            <div className="flex justify-between">
              <dt className="text-slate-400">Device Resource Guard</dt>
              <dd className="font-mono text-slate-100">90% CPU / 88% RAM ceiling</dd>
            </div>
            <div className="flex justify-between">
              <dt className="text-slate-400">Range Unsupported Fallback</dt>
              <dd className="font-mono text-slate-100">Automatic single-stream</dd>
            </div>
          </dl>
        </section>

        <section
          className={`bg-[#101A30] rounded-xl p-6 border transition-colors ${
            activeProfile === 'balanced' ? 'border-cyan-400/70' : 'border-[#1E2E4E]'
          }`}
        >
          <div className="flex items-start justify-between gap-4">
            <div className="flex items-center gap-3">
              <div className="w-10 h-10 rounded-lg bg-[#070D1A] border border-[#1E2E4E] flex items-center justify-center">
                <Gauge className="w-5 h-5 text-blue-400" />
              </div>
              <div>
                <h2 className="font-display text-lg font-semibold text-slate-100">Balanced</h2>
                <div className="text-xs font-mono text-blue-300">Adaptive 4–16 connections</div>
              </div>
            </div>

            <button
              type="button"
              onClick={() => onSelectProfile('balanced')}
              className={`px-4 py-2 text-xs font-medium rounded-lg transition-colors whitespace-nowrap shrink-0 ${
                activeProfile === 'balanced'
                  ? 'bg-cyan-500/20 text-cyan-200 border border-cyan-400/50'
                  : 'bg-blue-600 hover:bg-blue-500 text-white'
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

          <p className="mt-4 text-sm text-slate-300">
            Provides steady multi-stream acceleration with reduced CPU, memory, and battery impact—tailored for background queues and Android devices.
          </p>

          <dl className="mt-5 pt-4 border-t border-[#1E2E4E] space-y-2.5 text-xs">
            <div className="flex justify-between">
              <dt className="text-slate-400">Connection Range</dt>
              <dd className="font-mono text-slate-100">4 to 16 parallel HTTP Range sockets</dd>
            </div>
            <div className="flex justify-between">
              <dt className="text-slate-400">Initial Socket Pool</dt>
              <dd className="font-mono text-slate-100">4 connections (+2 scale-up step)</dd>
            </div>
            <div className="flex justify-between">
              <dt className="text-slate-400">Minimum Chunk Size</dt>
              <dd className="font-mono text-slate-100">1 MiB</dd>
            </div>
            <div className="flex justify-between">
              <dt className="text-slate-400">Device Resource Guard</dt>
              <dd className="font-mono text-slate-100">65% CPU / 75% RAM ceiling</dd>
            </div>
            <div className="flex justify-between">
              <dt className="text-slate-400">HTTP 429 / 503 Policy</dt>
              <dd className="font-mono text-slate-100">50% immediate backoff + Retry-After</dd>
            </div>
          </dl>
        </section>
      </div>
    </div>
  );
}

import React, { useMemo, useState } from 'react';
import { Search, Trash2 } from 'lucide-react';
import {
  formatBytes,
  formatDuration,
  formatSpeed,
  formatTimestamp,
  type HistoryRecord,
} from '../types/turbofetch';

interface DownloadHistoryScreenProps {
  history: HistoryRecord[];
  onClearHistory: () => void;
}

export function DownloadHistoryScreen({ history, onClearHistory }: DownloadHistoryScreenProps) {
  const [query, setQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState<'all' | 'completed' | 'failed' | 'cancelled'>('all');
  const [sortBy, setSortBy] = useState<'recorded' | 'size' | 'avg_speed' | 'peak_speed' | 'duration'>('recorded');

  const filtered = useMemo(() => {
    const base = history.filter((item) => {
      const matchesStatus = statusFilter === 'all' || item.final_status === statusFilter;
      const q = query.trim().toLowerCase();
      const matchesQuery =
        !q ||
        item.filename.toLowerCase().includes(q) ||
        item.url.toLowerCase().includes(q) ||
        (item.sha256 || '').toLowerCase().includes(q);
      return matchesStatus && matchesQuery;
    });

    return [...base].sort((a, b) => {
      if (sortBy === 'size') return (b.total_bytes || 0) - (a.total_bytes || 0);
      if (sortBy === 'avg_speed') return (b.avg_speed_bps || 0) - (a.avg_speed_bps || 0);
      if (sortBy === 'peak_speed') return (b.peak_speed_bps || 0) - (a.peak_speed_bps || 0);
      if (sortBy === 'duration') return (b.duration_seconds || 0) - (a.duration_seconds || 0);
      return b.recorded_at.localeCompare(a.recorded_at);
    });
  }, [history, query, statusFilter, sortBy]);

  return (
    <div className="space-y-5">
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-3">
          <div className="relative">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-2.5" />
            <input
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search filename, URL, or SHA-256..."
              className="pl-9 pr-3 py-2 bg-[#101A30] border border-[#1E2E4E] rounded-lg text-xs text-slate-100 placeholder:text-slate-500 focus:outline-none focus:border-cyan-400 w-64"
            />
          </div>

          <div className="flex items-center gap-1 p-1 bg-[#0B1325] border border-[#1E2E4E] rounded-lg">
            {(['all', 'completed', 'failed', 'cancelled'] as const).map((tab) => (
              <button
                key={tab}
                type="button"
                onClick={() => setStatusFilter(tab)}
                className={`px-3 py-1 text-xs font-medium rounded-md capitalize transition-colors ${
                  statusFilter === tab
                    ? 'bg-[#152544] text-cyan-300'
                    : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                {tab}
              </button>
            ))}
          </div>

          <select
            value={sortBy}
            onChange={(e) => setSortBy(e.target.value as typeof sortBy)}
            aria-label="Sort download history"
            className="px-3 py-2 bg-[#101A30] border border-[#1E2E4E] rounded-lg text-xs text-slate-200 focus:outline-none focus:border-cyan-400"
          >
            <option value="recorded">Sort: Most Recent</option>
            <option value="size">Sort: File Size</option>
            <option value="avg_speed">Sort: Avg Speed</option>
            <option value="peak_speed">Sort: Peak Speed</option>
            <option value="duration">Sort: Duration</option>
          </select>
        </div>

        {history.length > 0 && (
          <button
            type="button"
            onClick={onClearHistory}
            className="inline-flex items-center gap-1.5 px-3 py-2 bg-[#101A30] border border-[#1E2E4E] hover:border-red-400/50 text-xs text-slate-300 hover:text-red-300 rounded-lg whitespace-nowrap w-fit"
          >
            <Trash2 className="w-3.5 h-3.5" />
            <span>Clear History</span>
          </button>
        )}
      </div>

      {filtered.length === 0 ? (
        <div className="bg-[#101A30] border border-[#1E2E4E] rounded-xl px-6 py-14 text-center">
          <p className="text-sm font-medium text-slate-200">No transfer history recorded</p>
          <p className="text-xs text-slate-400 mt-1">
            Completed, failed, and cancelled transfers are logged here with verification status, peak/average speeds, and connection metrics.
          </p>
        </div>
      ) : (
        <div className="bg-[#101A30] border border-[#1E2E4E] rounded-xl overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-[#1E2E4E] text-xs text-slate-400">
                <th className="py-3 px-4 font-medium">File & Source</th>
                <th className="py-3 px-4 font-medium">Outcome & Verification</th>
                <th className="py-3 px-4 font-medium">Profile & Mode</th>
                <th className="py-3 px-4 font-medium text-right">Connections</th>
                <th className="py-3 px-4 font-medium text-right">Size</th>
                <th className="py-3 px-4 font-medium text-right">Avg / Peak</th>
                <th className="py-3 px-4 font-medium text-right">Duration</th>
                <th className="py-3 px-4 font-medium text-right">Retries</th>
                <th className="py-3 px-4 font-medium text-right">Recorded</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#1E2E4E] text-xs">
              {filtered.map((item) => (
                <tr key={item.id} className="hover:bg-[#14203A]">
                  <td className="py-3 px-4 max-w-xs">
                    <div className="font-medium text-slate-100 truncate">{item.filename}</div>
                    <div className="text-slate-400 font-mono truncate">{item.url}</div>
                    {item.sha256 && (
                      <div className="text-[11px] text-slate-500 font-mono truncate">
                        SHA-256: {item.sha256.slice(0, 16)}…
                      </div>
                    )}
                  </td>
                  <td className="py-3 px-4 whitespace-nowrap">
                    <div
                      className={`capitalize font-medium ${
                        item.final_status === 'completed'
                          ? 'text-emerald-400'
                          : item.final_status === 'failed'
                            ? 'text-red-400'
                            : 'text-slate-400'
                      }`}
                    >
                      {item.final_status}
                    </div>
                    <div className="text-[11px] font-mono text-slate-400">
                      {item.verification_status}
                    </div>
                  </td>
                  <td className="py-3 px-4 text-slate-300 whitespace-nowrap">
                    <div>{item.profile === 'max_speed' ? 'Maximum Speed' : 'Balanced'}</div>
                    <div className="text-[11px] font-mono text-slate-400 capitalize">
                      {item.chunk_mode} · {item.device_name}
                    </div>
                  </td>
                  <td className="py-3 px-4 text-right font-mono tabular-nums text-slate-300 whitespace-nowrap">
                    {item.actual_connections} / {item.configured_connections}
                  </td>
                  <td className="py-3 px-4 text-right font-mono tabular-nums text-slate-200 whitespace-nowrap">
                    {formatBytes(item.total_bytes)}
                  </td>
                  <td className="py-3 px-4 text-right font-mono tabular-nums whitespace-nowrap">
                    <div className="text-cyan-300">{formatSpeed(item.avg_speed_bps)}</div>
                    <div className="text-[11px] text-slate-400">
                      Peak {formatSpeed(item.peak_speed_bps)}
                    </div>
                  </td>
                  <td className="py-3 px-4 text-right font-mono tabular-nums text-slate-300 whitespace-nowrap">
                    <div>{formatDuration(item.duration_seconds)}</div>
                    <div className="text-[11px] text-slate-500">
                      Wall {formatDuration(item.wall_clock_seconds)}
                    </div>
                  </td>
                  <td className="py-3 px-4 text-right font-mono tabular-nums text-slate-300 whitespace-nowrap">
                    {item.retry_count} / {item.failure_count}
                  </td>
                  <td className="py-3 px-4 text-right font-mono tabular-nums text-slate-400 whitespace-nowrap">
                    {formatTimestamp(item.recorded_at)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

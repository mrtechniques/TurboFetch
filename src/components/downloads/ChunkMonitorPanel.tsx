import React, { useMemo, useState } from 'react';
import { ChevronDown, ChevronRight, RotateCcw } from 'lucide-react';
import {
  formatBytes,
  formatSpeed,
  formatTimestamp,
  type ChunkRecord,
  type ChunkStatus,
} from '../../types/turbofetch';

interface ChunkMonitorPanelProps {
  chunks: ChunkRecord[];
  onRetryFailedChunks: () => void;
}

const CHUNK_STATUS_STYLES: Record<ChunkStatus, string> = {
  PENDING: 'text-gray-500 dark:text-gray-400',
  CONNECTING: 'text-sky-600 dark:text-sky-400',
  DOWNLOADING: 'text-blue-600 dark:text-blue-400',
  RETRYING: 'text-amber-600 dark:text-amber-400',
  PAUSED: 'text-amber-600 dark:text-amber-400',
  COMPLETED: 'text-emerald-600 dark:text-emerald-400',
  FAILED: 'text-red-600 dark:text-red-400',
  CANCELLED: 'text-gray-500 dark:text-gray-400',
};

export function ChunkMonitorPanel({ chunks, onRetryFailedChunks }: ChunkMonitorPanelProps) {
  const [statusFilter, setStatusFilter] = useState<'ALL' | ChunkStatus>('ALL');
  const [sortBy, setSortBy] = useState<'id' | 'status' | 'progress' | 'speed'>('id');
  const [expandedChunkIdx, setExpandedChunkIdx] = useState<number | null>(null);

  const counts = useMemo(() => {
    const completed = chunks.filter((c) => c.status === 'COMPLETED').length;
    const active = chunks.filter((c) => c.status === 'DOWNLOADING' || c.status === 'CONNECTING').length;
    const pending = chunks.filter((c) => c.status === 'PENDING' || c.status === 'PAUSED').length;
    const retrying = chunks.filter((c) => c.status === 'RETRYING').length;
    const failed = chunks.filter((c) => c.status === 'FAILED').length;
    return { completed, active, pending, retrying, failed };
  }, [chunks]);

  const visibleChunks = useMemo(() => {
    const filtered = chunks.filter((c) => (statusFilter === 'ALL' ? true : c.status === statusFilter));
    return [...filtered].sort((a, b) => {
      if (sortBy === 'status') return a.status.localeCompare(b.status);
      if (sortBy === 'speed') return (b.speed_bps || 0) - (a.speed_bps || 0);
      if (sortBy === 'progress') {
        const pa = a.end_byte >= a.start_byte ? a.downloaded_bytes / (a.end_byte - a.start_byte + 1) : 0;
        const pb = b.end_byte >= b.start_byte ? b.downloaded_bytes / (b.end_byte - b.start_byte + 1) : 0;
        return pb - pa;
      }
      return a.chunk_index - b.chunk_index;
    });
  }, [chunks, statusFilter, sortBy]);

  return (
    <div className="space-y-3">
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
        <div className="space-y-1">
          <h4 className="text-sm font-semibold text-[var(--tf-text)]">
            Individual Chunk Monitor
          </h4>
          <div className="flex flex-wrap items-center gap-2 text-xs font-mono tabular-nums text-[var(--tf-text-secondary)]">
            <span className="text-[var(--tf-text)] font-medium">{counts.completed}/{chunks.length} completed</span>
            <span aria-hidden="true">·</span>
            <span className="text-blue-600 dark:text-blue-400">{counts.active} active</span>
            <span aria-hidden="true">·</span>
            <span>{counts.pending} pending</span>
            <span aria-hidden="true">·</span>
            <span className="text-amber-600 dark:text-amber-400">{counts.retrying} retrying</span>
            <span aria-hidden="true">·</span>
            <span className="text-red-600 dark:text-red-400">{counts.failed} failed</span>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <select
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value as 'ALL' | ChunkStatus)}
            aria-label="Filter chunks by status"
            className="px-2.5 py-1.5 tf-input rounded-lg text-xs"
          >
            <option value="ALL">All Statuses</option>
            <option value="DOWNLOADING">DOWNLOADING</option>
            <option value="CONNECTING">CONNECTING</option>
            <option value="PENDING">PENDING</option>
            <option value="RETRYING">RETRYING</option>
            <option value="PAUSED">PAUSED</option>
            <option value="COMPLETED">COMPLETED</option>
            <option value="FAILED">FAILED</option>
            <option value="CANCELLED">CANCELLED</option>
          </select>

          <select
            value={sortBy}
            onChange={(e) => setSortBy(e.target.value as 'id' | 'status' | 'progress' | 'speed')}
            aria-label="Sort chunks"
            className="px-2.5 py-1.5 tf-input rounded-lg text-xs"
          >
            <option value="id">Sort: Chunk ID</option>
            <option value="status">Sort: Status</option>
            <option value="progress">Sort: Progress</option>
            <option value="speed">Sort: Speed</option>
          </select>

          {counts.failed > 0 && (
            <button
              type="button"
              onClick={onRetryFailedChunks}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-[var(--tf-accent-soft)] border border-[var(--tf-accent)] text-xs font-medium text-[var(--tf-accent-text)] rounded-lg whitespace-nowrap"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              <span>Retry Failed Chunks</span>
            </button>
          )}
        </div>
      </div>

      {chunks.length > 0 && (
        <div className="p-3 rounded-lg bg-[var(--tf-bg-secondary)] border border-[var(--tf-border)] space-y-1.5">
          <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] font-mono text-[var(--tf-text-secondary)]">
            <span>Per-Chunk Activity Map ({chunks.length} segments)</span>
            <span>Green: Done · Blue: Active · Amber: Retry/Paused · Red: Failed</span>
          </div>
          <div
            className="grid gap-1"
            style={{ gridTemplateColumns: `repeat(${Math.min(chunks.length, 32)}, minmax(0, 1fr))` }}
          >
            {chunks.map((c) => {
              const size = c.end_byte >= c.start_byte ? c.end_byte - c.start_byte + 1 : 0;
              const cpct =
                size > 0
                  ? Math.min(100, Math.round((c.downloaded_bytes / size) * 100))
                  : c.status === 'COMPLETED'
                    ? 100
                    : 0;
              const fill =
                c.status === 'COMPLETED'
                  ? 'bg-emerald-500'
                  : c.status === 'FAILED'
                    ? 'bg-red-500'
                    : c.status === 'RETRYING' || c.status === 'PAUSED'
                      ? 'bg-amber-500'
                      : c.status === 'DOWNLOADING' || c.status === 'CONNECTING'
                        ? 'bg-[var(--tf-accent)]'
                        : 'bg-gray-300 dark:bg-gray-600';
              return (
                <div
                  key={c.chunk_index}
                  title={`Chunk #${c.chunk_index + 1} (${c.status}) · ${cpct}% · ${c.start_byte}-${c.end_byte}`}
                  className="h-2.5 bg-gray-200 dark:bg-gray-700 rounded-sm overflow-hidden"
                >
                  <div
                    className={`h-full ${fill}`}
                    style={{ width: `${Math.max(cpct, c.status === 'CONNECTING' ? 20 : 0)}%` }}
                  />
                </div>
              );
            })}
          </div>
        </div>
      )}

      {chunks.length === 0 ? (
        <div className="p-4 rounded-lg bg-[var(--tf-bg-secondary)] border border-[var(--tf-border)] text-xs text-[var(--tf-text-secondary)]">
          Chunk byte ranges will populate as soon as the transfer engine probes origin headers and allocates segments.
        </div>
      ) : visibleChunks.length === 0 ? (
        <div className="p-4 rounded-lg bg-[var(--tf-bg-secondary)] border border-[var(--tf-border)] text-xs text-[var(--tf-text-secondary)]">
          No chunks match the selected status filter.
        </div>
      ) : (
        <div className="bg-[var(--tf-surface)] border border-[var(--tf-border)] rounded-lg divide-y divide-[var(--tf-border)] max-h-80 overflow-y-auto">
          {visibleChunks.map((chunk) => {
            const assignedSize = chunk.end_byte >= chunk.start_byte ? chunk.end_byte - chunk.start_byte + 1 : 0;
            const pct =
              assignedSize > 0
                ? Math.min(100, Math.round((chunk.downloaded_bytes / assignedSize) * 100))
                : chunk.status === 'COMPLETED'
                  ? 100
                  : 0;
            const isExpanded = expandedChunkIdx === chunk.chunk_index;

            return (
              <div key={chunk.chunk_index} className="px-3.5 py-2.5 text-xs space-y-2">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                  <button
                    type="button"
                    onClick={() => setExpandedChunkIdx(isExpanded ? null : chunk.chunk_index)}
                    className="flex items-center gap-2 text-left min-w-0"
                  >
                    {isExpanded ? (
                      <ChevronDown className="w-3.5 h-3.5 text-[var(--tf-text-secondary)] shrink-0" />
                    ) : (
                      <ChevronRight className="w-3.5 h-3.5 text-[var(--tf-text-secondary)] shrink-0" />
                    )}
                    <span className="font-mono text-[var(--tf-text)] font-medium">
                      #{chunk.chunk_index + 1} · {chunk.chunk_id || `chunk_${chunk.chunk_index}`}
                    </span>
                    <span className={`font-mono font-semibold ${CHUNK_STATUS_STYLES[chunk.status]}`}>
                      {chunk.status}
                    </span>
                  </button>

                  <div className="flex flex-wrap items-center gap-3 font-mono tabular-nums text-[var(--tf-text-secondary)]">
                    <span>
                      {formatBytes(chunk.downloaded_bytes)} / {assignedSize > 0 ? formatBytes(assignedSize) : 'Stream'}
                    </span>
                    <span className="text-[var(--tf-accent)] font-medium">{formatSpeed(chunk.speed_bps)}</span>
                    <span className="text-[var(--tf-text)]">{pct}%</span>
                  </div>
                </div>

                <div className="h-1.5 w-full bg-gray-200 dark:bg-gray-700 rounded-full overflow-hidden">
                  <div
                    className={`h-full transition-all duration-150 ${
                      chunk.status === 'COMPLETED'
                        ? 'bg-emerald-500'
                        : chunk.status === 'FAILED'
                          ? 'bg-red-500'
                          : chunk.status === 'RETRYING'
                            ? 'bg-amber-500'
                            : 'bg-[var(--tf-accent)]'
                    }`}
                    style={{ width: `${pct}%` }}
                  />
                </div>

                {isExpanded && (
                  <div className="pt-1.5 grid grid-cols-2 sm:grid-cols-4 gap-2 text-[11px] font-mono text-[var(--tf-text-secondary)]">
                    <div>Start: {chunk.start_byte.toLocaleString()}</div>
                    <div>End: {chunk.end_byte.toLocaleString()}</div>
                    <div>Conn: {chunk.connection_id || 'Unassigned'}</div>
                    <div>
                      HTTP: {chunk.http_status ?? '—'} · Retries: {chunk.retry_count}
                    </div>
                    <div className="col-span-2 sm:col-span-4">
                      Last activity: {formatTimestamp(chunk.updated_at)}
                    </div>
                    {chunk.last_error && (
                      <div className="col-span-2 sm:col-span-4 text-red-600 dark:text-red-400">
                        Last error: {chunk.last_error}
                      </div>
                    )}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}

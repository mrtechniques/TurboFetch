import React from 'react';
import { formatSpeed, type ChunkRecord } from '../../types/turbofetch';
import { useMotionEnvironment } from '../../animations/useMotionEnvironment';

interface ChunkStreamVisualizerProps {
  chunks: ChunkRecord[];
  configuredChunks: number;
  activeConnections: number;
}

/**
 * Visualizes each logical chunk as a separate data stream driven strictly by real chunk state.
 * Active chunks animate packets; completed, pending, paused, and failed chunks never waste repaint cycles.
 */
export function ChunkStreamVisualizer({
  chunks,
  configuredChunks,
  activeConnections,
}: ChunkStreamVisualizerProps) {
  const { shouldAnimate } = useMotionEnvironment();
  const displayChunks: Array<
    ChunkRecord | { chunk_index: number; status: 'PENDING'; downloaded_bytes: number; start_byte: number; end_byte: number; speed_bps: number; placeholder: true }
  > =
    chunks.length > 0
      ? chunks
      : Array.from({ length: Math.max(1, Math.min(64, configuredChunks || 1)) }, (_, idx) => ({
          chunk_index: idx,
          status: 'PENDING' as const,
          downloaded_bytes: 0,
          start_byte: 0,
          end_byte: 0,
          speed_bps: 0,
          placeholder: true as const,
        }));

  const completedCount = chunks.filter((c) => c.status === 'COMPLETED').length;
  const activeCount = chunks.filter(
    (c) => c.status === 'DOWNLOADING' || c.status === 'CONNECTING'
  ).length;

  return (
    <div
      className={`p-3.5 rounded-lg bg-[var(--tf-bg-secondary)] border border-[var(--tf-border)] space-y-2.5 ${
        !shouldAnimate ? 'tf-anim-paused' : ''
      }`}
    >
      <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
        <div className="font-medium text-[var(--tf-text)]">
          Logical Chunk Data Streams ({displayChunks.length})
        </div>
        <div className="font-mono tabular-nums text-[11px] text-[var(--tf-text-secondary)]">
          {completedCount}/{displayChunks.length} complete · {activeCount} active streams ·{' '}
          <span className="text-[var(--tf-accent)] font-medium">
            {activeConnections} active network connections
          </span>
        </div>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2 max-h-56 overflow-y-auto pr-0.5">
        {displayChunks.map((chunk) => {
          const total = chunk.end_byte >= chunk.start_byte ? chunk.end_byte - chunk.start_byte + 1 : 0;
          const pct =
            total > 0
              ? Math.min(100, Math.round((chunk.downloaded_bytes / total) * 100))
              : chunk.status === 'COMPLETED'
                ? 100
                : 0;

          const isActive = chunk.status === 'DOWNLOADING' || chunk.status === 'CONNECTING';
          const isRetrying = chunk.status === 'RETRYING';
          const isFailed = chunk.status === 'FAILED';
          const isCompleted = chunk.status === 'COMPLETED';

          const trackFill = isCompleted
            ? 'bg-emerald-500'
            : isFailed
              ? 'bg-red-500'
              : isRetrying || chunk.status === 'PAUSED'
                ? 'bg-amber-500'
                : isActive
                  ? 'bg-[var(--tf-accent)]'
                  : 'bg-gray-300 dark:bg-gray-600';

          return (
            <div
              key={chunk.chunk_index}
              className="px-2.5 py-2 rounded-lg bg-[var(--tf-surface)] border border-[var(--tf-border)] space-y-1.5"
            >
              <div className="flex items-center justify-between gap-2 text-[11px] font-mono tabular-nums">
                <span className="text-[var(--tf-text)] font-medium">
                  S{String(chunk.chunk_index + 1).padStart(2, '0')}
                </span>
                <span
                  className={
                    isCompleted
                      ? 'text-emerald-600 dark:text-emerald-400'
                      : isFailed
                        ? 'text-red-600 dark:text-red-400'
                        : isRetrying
                          ? 'text-amber-600 dark:text-amber-400'
                          : isActive
                            ? 'text-[var(--tf-accent)]'
                            : 'text-[var(--tf-text-secondary)]'
                  }
                >
                  {isActive && chunk.speed_bps > 0 ? formatSpeed(chunk.speed_bps) : chunk.status}
                </span>
              </div>

              {/* Stream conduit bar */}
              <div className="relative h-2 w-full rounded-full bg-[var(--tf-bg-secondary)] border border-[var(--tf-border)] overflow-hidden">
                <div
                  className={`h-full transition-[width] duration-200 ${trackFill}`}
                  style={{
                    width: `${
                      isCompleted
                        ? 100
                        : chunk.status === 'CONNECTING'
                          ? Math.max(pct, 18)
                          : pct
                    }%`,
                  }}
                />
                {/* Animate packet shimmer ONLY on genuinely active/retrying streams */}
                {(isActive || isRetrying) && shouldAnimate && (
                  <div
                    className={`absolute inset-y-0 w-1/3 rounded-full tf-anim-stream ${
                      isRetrying
                        ? 'bg-amber-300/75 dark:bg-amber-200/60'
                        : 'bg-white/75 dark:bg-blue-200/60'
                    }`}
                  />
                )}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}

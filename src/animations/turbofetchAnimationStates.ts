import type { ChunkRecord, DownloadEventRecord, DownloadJob } from '../types/turbofetch';

export type TurboFetchAnimationState =
  | 'INITIALIZING'
  | 'CONNECTING'
  | 'DOWNLOADING'
  | 'CHUNK_DOWNLOADING'
  | 'RETRYING'
  | 'PAUSED'
  | 'RESUMING'
  | 'VERIFYING'
  | 'MERGING'
  | 'COMPLETED'
  | 'FAILED'
  | 'CANCELLED';

export interface AnimationStateMeta {
  state: TurboFetchAnimationState;
  label: string;
  description: string;
  tone: 'neutral' | 'accent' | 'warning' | 'success' | 'error';
}

export const ANIMATION_STATE_META: Record<TurboFetchAnimationState, AnimationStateMeta> = {
  INITIALIZING: {
    state: 'INITIALIZING',
    label: 'Initializing',
    description: 'Preparing transfer queue entry and destination path',
    tone: 'neutral',
  },
  CONNECTING: {
    state: 'CONNECTING',
    label: 'Connecting',
    description: 'Probing origin headers, byte ranges, and ETag fingerprint',
    tone: 'accent',
  },
  DOWNLOADING: {
    state: 'DOWNLOADING',
    label: 'Downloading',
    description: 'Streaming data packets directly into local storage',
    tone: 'accent',
  },
  CHUNK_DOWNLOADING: {
    state: 'CHUNK_DOWNLOADING',
    label: 'Parallel Chunks',
    description: 'Multiple concurrent byte-range streams transferring in parallel',
    tone: 'accent',
  },
  RETRYING: {
    state: 'RETRYING',
    label: 'Retrying',
    description: 'Reconnecting interrupted stream from saved byte offset',
    tone: 'warning',
  },
  PAUSED: {
    state: 'PAUSED',
    label: 'Paused',
    description: 'Transfer paused with byte ranges safely persisted',
    tone: 'warning',
  },
  RESUMING: {
    state: 'RESUMING',
    label: 'Resuming',
    description: 'Restarting verified byte-range streams',
    tone: 'accent',
  },
  VERIFYING: {
    state: 'VERIFYING',
    label: 'Verifying',
    description: 'Scanning container integrity and computing SHA-256 checksum',
    tone: 'accent',
  },
  MERGING: {
    state: 'MERGING',
    label: 'Merging',
    description: 'Converging completed chunk streams into the verified output file',
    tone: 'accent',
  },
  COMPLETED: {
    state: 'COMPLETED',
    label: 'Verified Complete',
    description: 'Size, byte continuity, media container, and SHA-256 verified',
    tone: 'success',
  },
  FAILED: {
    state: 'FAILED',
    label: 'Failed',
    description: 'Transfer interrupted or integrity verification failed',
    tone: 'error',
  },
  CANCELLED: {
    state: 'CANCELLED',
    label: 'Cancelled',
    description: 'Transfer stopped by operator',
    tone: 'neutral',
  },
};

/**
 * Strictly derives animation state from authentic engine job/chunk/event state.
 * Never fabricates completion or merging before engine verification/assembly conditions hold.
 */
export function deriveAnimationState(
  job: DownloadJob,
  chunks: ChunkRecord[] = [],
  events: DownloadEventRecord[] = []
): TurboFetchAnimationState {
  if (job.status === 'cancelled') return 'CANCELLED';
  if (job.status === 'failed') return 'FAILED';
  if (job.status === 'paused') return 'PAUSED';
  if (job.status === 'queued') return 'INITIALIZING';
  if (job.status === 'probing') return 'CONNECTING';

  if (job.status === 'completed') {
    const verified =
      job.verification_status === 'verified_checksum' ||
      job.verification_status === 'local_checksum_only';
    return verified ? 'COMPLETED' : 'VERIFYING';
  }

  if (job.status === 'verifying') {
    const allChunksComplete =
      chunks.length > 1 && chunks.every((c) => c.status === 'COMPLETED');
    const mergeSignal = events.some(
      (e) =>
        e.event_type === 'merging' ||
        /merg|assembl/i.test(e.message)
    );
    return allChunksComplete || mergeSignal ? 'MERGING' : 'VERIFYING';
  }

  // status === 'downloading'
  const retryingChunks = chunks.filter((c) => c.status === 'RETRYING').length;
  if (
    retryingChunks > 0 ||
    job.health_status === 'retrying' ||
    job.health_status === 'network_waiting' ||
    job.health_status === 'throttled'
  ) {
    return 'RETRYING';
  }

  const latestEvent = events[0];
  if (
    latestEvent &&
    (latestEvent.event_type === 'resumed' || /resum/i.test(latestEvent.message)) &&
    Date.now() - new Date(latestEvent.created_at).getTime() < 2500
  ) {
    return 'RESUMING';
  }

  const activeChunkCount = chunks.filter(
    (c) => c.status === 'DOWNLOADING' || c.status === 'CONNECTING'
  ).length;
  if (activeChunkCount > 1 || job.active_connections > 1) {
    return 'CHUNK_DOWNLOADING';
  }
  if (activeChunkCount === 0 && chunks.some((c) => c.status === 'CONNECTING')) {
    return 'CONNECTING';
  }

  return 'DOWNLOADING';
}

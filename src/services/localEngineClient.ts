import type {
  ChunkMode,
  ChunkSizeMode,
  DownloadProfileId,
  DuplicateAction,
  FileCategory,
  QueuePriority,
} from '../types/turbofetch';
import { apiClient } from './apiClient';

let inMemoryIpcToken = '';

export function setLocalIpcToken(token: string): void {
  inMemoryIpcToken = token.trim();
}

export function getLocalIpcToken(): string {
  return inMemoryIpcToken;
}

function ipcHeaders(includeJson = false): Record<string, string> {
  const headers: Record<string, string> = {};
  if (includeJson) headers['Content-Type'] = 'application/json';
  if (inMemoryIpcToken) headers.Authorization = `Bearer ${inMemoryIpcToken}`;
  return headers;
}

export interface LocalEngineHealth {
  reachable: boolean;
  engine?: string;
  status?: string;
  jobsCount?: number;
  checkedAt: string;
}

export async function checkLocalPythonEngine(baseUrl: string): Promise<LocalEngineHealth> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 1600);
  try {
    const res = await fetch(`${baseUrl.replace(/\/$/, '')}/health`, {
      signal: controller.signal,
    });
    if (!res.ok) {
      return { reachable: false, checkedAt: new Date().toISOString() };
    }
    const data = await res.json();
    return {
      reachable: true,
      engine: data.engine,
      status: data.status,
      jobsCount: data.jobs_count,
      checkedAt: new Date().toISOString(),
    };
  } catch {
    return { reachable: false, checkedAt: new Date().toISOString() };
  } finally {
    clearTimeout(timer);
  }
}

export async function dispatchToLocalPythonEngine(
  baseUrl: string,
  payload: {
    id?: string;
    url: string;
    filename: string;
    destination_dir: string;
    profile: DownloadProfileId;
    chunk_mode?: ChunkMode;
    requested_chunks?: number;
    chunk_size_mode?: ChunkSizeMode;
    manual_chunk_size_kb?: number;
    max_retries?: number;
    connection_timeout_seconds?: number;
    speed_limit_kbps?: number;
    auto_adjust_connections?: boolean;
    expected_sha256?: string | null;
    priority?: QueuePriority;
    category?: FileCategory;
    duplicate_action?: DuplicateAction;
    source?: string;
  }
): Promise<{ ok: boolean; error?: string }> {
  try {
    const res = await fetch(`${baseUrl.replace(/\/$/, '')}/jobs`, {
      method: 'POST',
      headers: ipcHeaders(true),
      body: JSON.stringify(payload),
    });
    if (!res.ok) {
      const err = await res.json().catch(() => ({}));
      return { ok: false, error: err.error || `Local engine returned ${res.status}` };
    }
    return { ok: true };
  } catch {
    return {
      ok: false,
      error: `Local Python engine (${baseUrl}) is unreachable on this device. Start turbofetch_core.ipc_server locally or queue for a paired device.`,
    };
  }
}

export async function controlLocalPythonEngine(
  baseUrl: string,
  jobId: string,
  action: 'pause' | 'resume' | 'cancel' | 'restart' | 'retry-chunks'
): Promise<boolean> {
  try {
    const res = await fetch(`${baseUrl.replace(/\/$/, '')}/jobs/${jobId}/${action}`, {
      method: 'POST',
      headers: ipcHeaders(false),
    });
    return res.ok;
  } catch {
    return false;
  }
}

export async function updateLocalPythonEngineConfig(
  baseUrl: string,
  jobId: string,
  config: Record<string, unknown>
): Promise<boolean> {
  try {
    const res = await fetch(`${baseUrl.replace(/\/$/, '')}/jobs/${jobId}/config`, {
      method: 'PATCH',
      headers: ipcHeaders(true),
      body: JSON.stringify(config),
    });
    return res.ok;
  } catch {
    return false;
  }
}

export async function reorderLocalPythonQueue(baseUrl: string, orderedIds: string[]): Promise<boolean> {
  try {
    const res = await fetch(`${baseUrl.replace(/\/$/, '')}/jobs/reorder`, {
      method: 'POST',
      headers: ipcHeaders(true),
      body: JSON.stringify({ ordered_ids: orderedIds }),
    });
    return res.ok;
  } catch {
    return false;
  }
}

export async function controlLocalPythonQueue(
  baseUrl: string,
  action: 'pause_queue' | 'resume_queue' | 'clear_completed'
): Promise<boolean> {
  try {
    const res = await fetch(`${baseUrl.replace(/\/$/, '')}/queue/action`, {
      method: 'POST',
      headers: ipcHeaders(true),
      body: JSON.stringify({ action }),
    });
    return res.ok;
  } catch {
    return false;
  }
}

export async function updateLocalPythonSettings(
  baseUrl: string,
  payload: Record<string, unknown>
): Promise<boolean> {
  try {
    const res = await fetch(`${baseUrl.replace(/\/$/, '')}/settings`, {
      method: 'PATCH',
      headers: ipcHeaders(true),
      body: JSON.stringify(payload),
    });
    return res.ok;
  } catch {
    return false;
  }
}

export async function resolveLocalPythonDuplicate(
  baseUrl: string,
  jobId: string,
  action: 'skip' | 'rename' | 'replace' | 'keep_both'
): Promise<boolean> {
  try {
    const res = await fetch(`${baseUrl.replace(/\/$/, '')}/jobs/${jobId}/duplicate-resolve`, {
      method: 'POST',
      headers: ipcHeaders(true),
      body: JSON.stringify({ action }),
    });
    return res.ok;
  } catch {
    return false;
  }
}

export async function undoLocalPythonOrganization(
  baseUrl: string,
  jobId: string
): Promise<boolean> {
  try {
    const res = await fetch(`${baseUrl.replace(/\/$/, '')}/jobs/${jobId}/undo-organize`, {
      method: 'POST',
      headers: ipcHeaders(false),
    });
    return res.ok;
  } catch {
    return false;
  }
}

interface BrowserResumeState {
  chunks: Uint8Array[];
  received: number;
  totalBytes: number | null;
  etag: string | null;
  supportsRanges: boolean;
  contentType: string | null;
}

const activeBrowserControllers = new Map<string, AbortController>();
const browserResumeBuffers = new Map<string, BrowserResumeState>();

class BrowserTokenBucket {
  private tokens = 0;
  private lastRefill = performance.now();

  async consume(bytes: number, limitBps: number, signal: AbortSignal): Promise<void> {
    if (!limitBps || limitBps <= 0 || bytes <= 0) return;
    const capacity = Math.max(8192, limitBps * 0.25);
    const now = performance.now();
    const elapsedSec = Math.max(0, (now - this.lastRefill) / 1000);
    this.lastRefill = now;
    this.tokens = Math.min(capacity, this.tokens + elapsedSec * limitBps);
    if (this.tokens >= bytes) {
      this.tokens -= bytes;
      return;
    }
    const deficit = bytes - this.tokens;
    const waitMs = Math.min(1000, Math.ceil((deficit / limitBps) * 1000));
    this.tokens = 0;
    await new Promise<void>((resolve, reject) => {
      if (signal.aborted) {
        reject(new DOMException('Aborted', 'AbortError'));
        return;
      }
      const onAbort = () => {
        clearTimeout(t);
        reject(new DOMException('Aborted', 'AbortError'));
      };
      const t = setTimeout(() => {
        signal.removeEventListener('abort', onAbort);
        resolve();
      }, waitMs);
      signal.addEventListener('abort', onAbort, { once: true });
    });
  }
}

const globalBrowserBucket = new BrowserTokenBucket();

export function clearBrowserResumeBuffer(jobId: string): void {
  browserResumeBuffers.delete(jobId);
}

export function abortBrowserTransfer(jobId: string, clearBuffer = false): void {
  const ctrl = activeBrowserControllers.get(jobId);
  if (ctrl) {
    ctrl.abort();
    activeBrowserControllers.delete(jobId);
  }
  if (clearBuffer) {
    browserResumeBuffers.delete(jobId);
  }
}

function waitForConnectivityOrDelay(signal: AbortSignal, delayMs: number): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal.aborted) {
      reject(new DOMException('Aborted', 'AbortError'));
      return;
    }

    let settled = false;
    const cleanup = () => {
      clearTimeout(timer);
      window.removeEventListener('online', onReady);
      const navConn = (navigator as Navigator & { connection?: EventTarget }).connection;
      navConn?.removeEventListener?.('change', onReady);
      signal.removeEventListener('abort', onAbort);
    };

    const onReady = () => {
      if (settled) return;
      settled = true;
      cleanup();
      resolve();
    };

    const onAbort = () => {
      if (settled) return;
      settled = true;
      cleanup();
      reject(new DOMException('Aborted', 'AbortError'));
    };

    const timer = setTimeout(onReady, delayMs);
    window.addEventListener('online', onReady, { once: true });
    const navConn = (navigator as Navigator & { connection?: EventTarget }).connection;
    navConn?.addEventListener?.('change', onReady, { once: true });
    signal.addEventListener('abort', onAbort, { once: true });
  });
}

function verifyBrowserContainerIntegrity(
  bytes: Uint8Array,
  filename: string,
  contentType: string | null
): { ok: boolean; message: string } {
  if (bytes.byteLength === 0) {
    return { ok: false, message: 'Downloaded file is empty (0 bytes)' };
  }

  const extMatch = filename.toLowerCase().match(/\.[a-z0-9]+$/);
  const ext = extMatch ? extMatch[0] : '';
  const binaryExts = new Set([
    '.mp4', '.m4v', '.mov', '.mkv', '.webm', '.avi', '.ts', '.flv',
    '.mp3', '.aac', '.wav', '.ogg', '.zip', '.apk', '.pdf', '.exe', '.iso', '.bin',
  ]);

  const headText = new TextDecoder().decode(bytes.subarray(0, Math.min(256, bytes.byteLength))).trimStart().toLowerCase();
  if (
    binaryExts.has(ext) &&
    (headText.startsWith('<!doctype html') ||
      headText.startsWith('<html') ||
      headText.startsWith('<head') ||
      (contentType && contentType.toLowerCase().includes('text/html')))
  ) {
    return { ok: false, message: `Server returned an HTML page instead of ${ext} media/binary data` };
  }

  if (ext === '.mp4' || ext === '.m4v' || ext === '.mov') {
    if (bytes.byteLength < 16) {
      return { ok: false, message: 'MP4/MOV file is too small to contain valid media atoms' };
    }
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    let offset = 0;
    let seenFtyp = false;
    let seenMoov = false;
    let seenMdat = false;
    let count = 0;

    while (offset < bytes.byteLength && count < 4096) {
      if (bytes.byteLength - offset < 8) {
        return { ok: false, message: `Truncated MP4/MOV atom header at byte ${offset}` };
      }
      const size32 = view.getUint32(offset, false);
      const fourcc = String.fromCharCode(
        bytes[offset + 4],
        bytes[offset + 5],
        bytes[offset + 6],
        bytes[offset + 7]
      );
      let boxSize = size32;
      let minHdr = 8;

      if (size32 === 1) {
        if (bytes.byteLength - offset < 16) {
          return { ok: false, message: `Truncated 64-bit MP4 atom (${fourcc}) at byte ${offset}` };
        }
        const hi = view.getUint32(offset + 8, false);
        const lo = view.getUint32(offset + 12, false);
        boxSize = hi * 4294967296 + lo;
        minHdr = 16;
      } else if (size32 === 0) {
        boxSize = bytes.byteLength - offset;
      }

      if (boxSize < minHdr || offset + boxSize > bytes.byteLength) {
        return { ok: false, message: `Corrupted or truncated MP4/MOV atom '${fourcc}' at byte ${offset}` };
      }

      if (fourcc === 'ftyp') seenFtyp = true;
      else if (fourcc === 'moov') seenMoov = true;
      else if (fourcc === 'mdat') seenMdat = true;
      offset += boxSize;
      count += 1;
    }

    if (!seenFtyp || !seenMoov || !seenMdat) {
      return {
        ok: false,
        message: 'Incomplete MP4/MOV container (missing ftyp, moov index, or mdat stream atom)',
      };
    }
    return { ok: true, message: 'MP4/MOV atoms (ftyp, moov, mdat) verified' };
  }

  if (ext === '.mkv' || ext === '.webm') {
    if (
      bytes.byteLength < 4 ||
      bytes[0] !== 0x1a ||
      bytes[1] !== 0x45 ||
      bytes[2] !== 0xdf ||
      bytes[3] !== 0xa3
    ) {
      return { ok: false, message: `Invalid ${ext.toUpperCase()} EBML header signature` };
    }
  }

  if (ext === '.avi' || ext === '.wav') {
    if (bytes.byteLength < 12 || headText.slice(0, 4) !== 'riff') {
      return { ok: false, message: `Invalid ${ext.toUpperCase()} RIFF header` };
    }
  }

  if (ext === '.zip' || ext === '.apk') {
    if (bytes.byteLength < 22 || bytes[0] !== 0x50 || bytes[1] !== 0x4b) {
      return { ok: false, message: 'Invalid ZIP/APK archive header' };
    }
  }

  if (ext === '.pdf') {
    const tailText = new TextDecoder().decode(
      bytes.subarray(Math.max(0, bytes.byteLength - 1024), bytes.byteLength)
    );
    if (!headText.startsWith('%pdf-') || !tailText.includes('%%eof') && !tailText.includes('%%EOF')) {
      return { ok: false, message: 'Truncated or invalid PDF document' };
    }
  }

  return { ok: true, message: 'Container and payload signature verified' };
}

/**
 * Resumable single-stream browser transfer using Fetch ReadableStream with HTTP Range
 * continuation, network-switch recovery, and media container integrity verification.
 */
export async function executeBrowserSingleStreamTransfer(
  jobId: string,
  url: string,
  filename: string,
  expectedSha256?: string | null,
  bandwidthOptions?: { perJobLimitKbps?: number; globalLimitKbps?: number }
): Promise<void> {
  const controller = new AbortController();
  activeBrowserControllers.set(jobId, controller);
  const perJobBucket = new BrowserTokenBucket();
  const perJobBps = (bandwidthOptions?.perJobLimitKbps || 0) * 1024;
  const globalBps = (bandwidthOptions?.globalLimitKbps || 0) * 1024;
  const startWallMs = performance.now();

  const state: BrowserResumeState = browserResumeBuffers.get(jobId) || {
    chunks: [],
    received: 0,
    totalBytes: null,
    etag: null,
    supportsRanges: false,
    contentType: null,
  };
  browserResumeBuffers.set(jobId, state);

  const maxNetworkRetries = 5;
  let retryCount = 0;
  let smoothedBps = 0;
  let peakBps = 0;

  try {
    await apiClient.updateJob(jobId, {
      status: 'probing',
      active_connections: 1,
      effective_chunks: 1,
      supports_ranges: state.supportsRanges,
      health_status: 'single_stream',
      chunks: [
        {
          chunk_index: 0,
          chunk_id: `${jobId}:chunk_0`,
          start_byte: 0,
          end_byte: state.totalBytes ? Math.max(0, state.totalBytes - 1) : 0,
          downloaded_bytes: state.received,
          status: 'CONNECTING',
          connection_id: 'browser-stream-01',
          retry_count: retryCount,
          speed_bps: 0,
        },
      ],
    });

    while (true) {
      try {
        const reqHeaders: Record<string, string> = {};
        if (state.received > 0 && state.supportsRanges) {
          reqHeaders.Range = `bytes=${state.received}-`;
          if (state.etag) {
            reqHeaders['If-Range'] = state.etag;
          }
        } else if (state.received > 0 && !state.supportsRanges) {
          // Server didn't support Range; restart stream cleanly from byte 0
          state.chunks = [];
          state.received = 0;
        }

        const response = await fetch(url, {
          signal: controller.signal,
          mode: 'cors',
          headers: reqHeaders,
        });
        if (!response.ok) {
          throw new Error(`Remote host returned HTTP ${response.status}`);
        }
        if (!response.body) {
          throw new Error('ReadableStream body unavailable in this browser context');
        }

        const respCt = response.headers.get('content-type');
        state.contentType = respCt || state.contentType;
        const etag = response.headers.get('etag') || response.headers.get('last-modified');
        if (etag) state.etag = etag;

        const acceptRanges = (response.headers.get('accept-ranges') || '').toLowerCase() === 'bytes';
        const contentRange = response.headers.get('content-range');

        if (response.status === 206 && contentRange) {
          state.supportsRanges = true;
          const match = contentRange.match(/^bytes\s+(\d+)-(\d+)\/(\d+|\*)$/i);
          if (!match || Number(match[1]) !== state.received) {
            // Incompatible range response; reset cleanly rather than splicing corrupted media bytes
            state.chunks = [];
            state.received = 0;
            throw new Error('Origin Content-Range mismatch during resume; retrying from byte 0');
          }
          if (match[3] !== '*') {
            state.totalBytes = Number(match[3]);
          }
        } else {
          // HTTP 200 full stream (reset buffer if this was a retry)
          if (state.received > 0) {
            state.chunks = [];
            state.received = 0;
          }
          state.supportsRanges = acceptRanges;
          const lenHeader = response.headers.get('content-length');
          state.totalBytes = lenHeader && /^\d+$/.test(lenHeader) ? Number(lenHeader) : null;
        }

        await apiClient.updateJob(jobId, {
          status: 'downloading',
          total_bytes: state.totalBytes,
          http_status: response.status,
          supports_ranges: state.supportsRanges,
          active_connections: 1,
          health_status: state.supportsRanges ? 'healthy' : 'single_stream',
          event_type: 'connected',
          event_message:
            response.status === 206
              ? `Resumed HTTP 206 stream from byte ${state.received}`
              : `HTTP ${response.status} established (browser stream)`,
        });

        const reader = response.body.getReader();
        const windowSamples: Array<{ ts: number; bytes: number }> = [];
        let lastReportTime = performance.now();

        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          if (value) {
            if (perJobBps > 0) {
              await perJobBucket.consume(value.byteLength, perJobBps, controller.signal);
            }
            if (globalBps > 0) {
              await globalBrowserBucket.consume(value.byteLength, globalBps, controller.signal);
            }
            state.chunks.push(value);
            state.received += value.byteLength;
            const now = performance.now();
            windowSamples.push({ ts: now, bytes: value.byteLength });
            while (windowSamples.length > 0 && windowSamples[0].ts < now - 5000) {
              windowSamples.shift();
            }

            if (now - lastReportTime >= 400) {
              const spanSec = Math.max(0.5, (now - windowSamples[0].ts) / 1000);
              const windowBytes = windowSamples.reduce((acc, s) => acc + s.bytes, 0);
              const instantBps = windowBytes / spanSec;
              smoothedBps = smoothedBps === 0 ? instantBps : 0.3 * instantBps + 0.7 * smoothedBps;
              peakBps = Math.max(peakBps, smoothedBps);
              const activeElapsed = Math.max(0.1, (now - startWallMs) / 1000);
              const avgBps = Math.round(state.received / activeElapsed);
              lastReportTime = now;

              await apiClient.updateJob(jobId, {
                downloaded_bytes: state.received,
                speed_bps: Math.round(smoothedBps),
                average_speed_bps: avgBps,
                peak_speed_bps: Math.round(peakBps),
                active_elapsed_seconds: activeElapsed,
                wall_clock_seconds: activeElapsed,
                active_connections: 1,
                chunks: [
                  {
                    chunk_index: 0,
                    chunk_id: `${jobId}:chunk_0`,
                    start_byte: 0,
                    end_byte: state.totalBytes ? Math.max(0, state.totalBytes - 1) : Math.max(0, state.received - 1),
                    downloaded_bytes: state.received,
                    status: 'DOWNLOADING',
                    connection_id: 'browser-stream-01',
                    http_status: response.status,
                    retry_count: retryCount,
                    speed_bps: Math.round(smoothedBps),
                  },
                ],
              });
            }
          }
        }

        if (state.totalBytes !== null && state.totalBytes > 0 && state.received < state.totalBytes) {
          throw new Error(`Stream ended prematurely (${state.received}/${state.totalBytes} bytes)`);
        }
        break;
      } catch (err) {
        if (controller.signal.aborted) return;
        const msg = err instanceof Error ? err.message : 'Network interruption';
        const isTransient =
          !navigator.onLine ||
          msg.includes('Failed to fetch') ||
          msg.includes('network') ||
          msg.includes('NetworkError') ||
          msg.includes('prematurely') ||
          msg.includes('Content-Range mismatch');

        if (!isTransient || retryCount >= maxNetworkRetries) {
          throw err;
        }

        retryCount += 1;
        const waitMs = navigator.onLine ? Math.min(1500 * 2 ** (retryCount - 1), 15000) : 30000;
        await apiClient.updateJob(jobId, {
          status: 'downloading',
          downloaded_bytes: state.received,
          speed_bps: 0,
          active_connections: 0,
          retry_count: retryCount,
          health_status: 'network_waiting',
          event_type: 'retry',
          event_message: navigator.onLine
            ? `Transient interruption (${msg}); resuming from ${state.received} bytes...`
            : `Offline or network switch detected; waiting to resume from ${state.received} bytes...`,
          chunks: [
            {
              chunk_index: 0,
              chunk_id: `${jobId}:chunk_0`,
              start_byte: 0,
              end_byte: state.totalBytes ? Math.max(0, state.totalBytes - 1) : Math.max(0, state.received - 1),
              downloaded_bytes: state.received,
              status: 'RETRYING',
              connection_id: 'browser-stream-01',
              retry_count: retryCount,
              speed_bps: 0,
              last_error: msg,
            },
          ],
        });

        await waitForConnectivityOrDelay(controller.signal, waitMs);
      }
    }

    const activeElapsedEnd = Math.max(0.1, (performance.now() - startWallMs) / 1000);
    const verifyStart = performance.now();
    await apiClient.updateJob(jobId, {
      status: 'verifying',
      downloaded_bytes: state.received,
      total_bytes: state.totalBytes ?? state.received,
      speed_bps: 0,
      average_speed_bps: Math.round(state.received / activeElapsedEnd),
      peak_speed_bps: Math.round(peakBps),
      active_elapsed_seconds: activeElapsedEnd,
      active_connections: 0,
    });

    if (state.totalBytes !== null && state.totalBytes > 0 && state.received !== state.totalBytes) {
      throw new Error(`Expected ${state.totalBytes} bytes, received ${state.received} bytes`);
    }

    const merged = new Uint8Array(state.received);
    let offset = 0;
    for (const chunk of state.chunks) {
      merged.set(chunk, offset);
      offset += chunk.byteLength;
    }

    const containerCheck = verifyBrowserContainerIntegrity(merged, filename, state.contentType);
    if (!containerCheck.ok) {
      throw new Error(containerCheck.message);
    }

    const hashBuffer = await crypto.subtle.digest('SHA-256', merged.buffer);
    const sha256Hex = Array.from(new Uint8Array(hashBuffer))
      .map((b) => b.toString(16).padStart(2, '0'))
      .join('');

    const verifyDur = (performance.now() - verifyStart) / 1000;

    if (expectedSha256 && expectedSha256.trim().toLowerCase() !== sha256Hex) {
      throw new Error(`SHA-256 checksum mismatch (expected ${expectedSha256}, got ${sha256Hex})`);
    }

    const verificationStatus = expectedSha256 ? 'verified_checksum' : 'local_checksum_only';
    const blob = new Blob([merged], { type: state.contentType || 'application/octet-stream' });
    const objectUrl = URL.createObjectURL(blob);
    const anchor = document.createElement('a');
    anchor.href = objectUrl;
    anchor.download = filename;
    document.body.appendChild(anchor);
    anchor.click();
    anchor.remove();
    setTimeout(() => URL.revokeObjectURL(objectUrl), 1500);

    browserResumeBuffers.delete(jobId);

    const wallClockEnd = (performance.now() - startWallMs) / 1000;
    await apiClient.updateJob(jobId, {
      status: 'completed',
      downloaded_bytes: state.received,
      total_bytes: state.totalBytes ?? state.received,
      speed_bps: 0,
      average_speed_bps: Math.round(state.received / activeElapsedEnd),
      peak_speed_bps: Math.round(peakBps),
      active_elapsed_seconds: activeElapsedEnd,
      wall_clock_seconds: wallClockEnd,
      verification_duration_seconds: verifyDur,
      verification_status: verificationStatus,
      active_connections: 0,
      actual_sha256: sha256Hex,
      event_type: 'verified',
      event_message:
        verificationStatus === 'verified_checksum'
          ? `Verified file size, ${containerCheck.message}, and trusted SHA-256 checksum.`
          : `Local SHA-256 calculated and ${containerCheck.message}; no external checksum provided.`,
      chunks: [
        {
          chunk_index: 0,
          chunk_id: `${jobId}:chunk_0`,
          start_byte: 0,
          end_byte: Math.max(0, (state.totalBytes ?? state.received) - 1),
          downloaded_bytes: state.received,
          status: 'COMPLETED',
          connection_id: 'browser-stream-01',
          http_status: 200,
          retry_count: retryCount,
          speed_bps: 0,
        },
      ],
    });
  } catch (err) {
    if (controller.signal.aborted) return;
    const msg =
      err instanceof Error
        ? err.message.includes('Failed to fetch')
          ? 'Browser CORS blocked direct fetch. Queue this URL for the local Python or native Desktop/Android engine.'
          : err.message
        : 'Transfer failed';
    await apiClient.updateJob(jobId, {
      status: 'failed',
      speed_bps: 0,
      active_connections: 0,
      health_status: 'degraded',
      verification_status: 'failed',
      error_message: msg,
      event_type: 'error',
      event_message: msg,
      chunks: [
        {
          chunk_index: 0,
          chunk_id: `${jobId}:chunk_0`,
          start_byte: 0,
          end_byte: state.totalBytes ? Math.max(0, state.totalBytes - 1) : 0,
          downloaded_bytes: state.received,
          status: 'FAILED',
          connection_id: 'browser-stream-01',
          retry_count: retryCount + 1,
          speed_bps: 0,
          last_error: msg,
        },
      ],
    });
  } finally {
    activeBrowserControllers.delete(jobId);
  }
}

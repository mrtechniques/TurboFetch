import type { ChunkMode, ChunkSizeMode, DownloadProfileId } from '../types/turbofetch';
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
      error: 'Local Python engine (127.0.0.1:47820) is not running. Start turbofetch_core.ipc_server or queue for a paired device.',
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

const activeBrowserControllers = new Map<string, AbortController>();

export function abortBrowserTransfer(jobId: string): void {
  const ctrl = activeBrowserControllers.get(jobId);
  if (ctrl) {
    ctrl.abort();
    activeBrowserControllers.delete(jobId);
  }
}

/**
 * Honest single-stream browser transfer using native Fetch ReadableStream.
 * Computes rolling-window smoothed speed, average speed, peak speed,
 * verification duration, and SHA-256 verification status without simulating data.
 */
export async function executeBrowserSingleStreamTransfer(
  jobId: string,
  url: string,
  filename: string,
  expectedSha256?: string | null
): Promise<void> {
  const controller = new AbortController();
  activeBrowserControllers.set(jobId, controller);
  const startWallMs = performance.now();

  try {
    await apiClient.updateJob(jobId, {
      status: 'probing',
      active_connections: 1,
      effective_chunks: 1,
      supports_ranges: false,
      health_status: 'single_stream',
      chunks: [
        {
          chunk_index: 0,
          chunk_id: `${jobId}:chunk_0`,
          start_byte: 0,
          end_byte: 0,
          downloaded_bytes: 0,
          status: 'CONNECTING',
          connection_id: 'browser-stream-01',
          retry_count: 0,
          speed_bps: 0,
        },
      ],
    });

    const response = await fetch(url, { signal: controller.signal, mode: 'cors' });
    if (!response.ok) {
      throw new Error(`Remote host returned HTTP ${response.status}`);
    }
    if (!response.body) {
      throw new Error('ReadableStream body unavailable in this browser context');
    }

    const lenHeader = response.headers.get('content-length');
    const totalBytes = lenHeader && /^\d+$/.test(lenHeader) ? Number(lenHeader) : null;
    await apiClient.updateJob(jobId, {
      status: 'downloading',
      total_bytes: totalBytes,
      http_status: response.status,
      active_connections: 1,
      event_type: 'connected',
      event_message: `HTTP ${response.status} established (single-stream browser fetch)`,
    });

    const reader = response.body.getReader();
    const chunks: Uint8Array[] = [];
    const windowSamples: Array<{ ts: number; bytes: number }> = [];
    let received = 0;
    let smoothedBps = 0;
    let peakBps = 0;
    let lastReportTime = performance.now();

    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (value) {
        chunks.push(value);
        received += value.byteLength;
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
          const avgBps = Math.round(received / activeElapsed);
          lastReportTime = now;

          await apiClient.updateJob(jobId, {
            downloaded_bytes: received,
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
                end_byte: totalBytes ? Math.max(0, totalBytes - 1) : Math.max(0, received - 1),
                downloaded_bytes: received,
                status: 'DOWNLOADING',
                connection_id: 'browser-stream-01',
                http_status: response.status,
                retry_count: 0,
                speed_bps: Math.round(smoothedBps),
              },
            ],
          });
        }
      }
    }

    const activeElapsedEnd = Math.max(0.1, (performance.now() - startWallMs) / 1000);
    const verifyStart = performance.now();
    await apiClient.updateJob(jobId, {
      status: 'verifying',
      downloaded_bytes: received,
      total_bytes: totalBytes ?? received,
      speed_bps: 0,
      average_speed_bps: Math.round(received / activeElapsedEnd),
      peak_speed_bps: Math.round(peakBps),
      active_elapsed_seconds: activeElapsedEnd,
      active_connections: 0,
    });

    if (totalBytes !== null && totalBytes > 0 && received !== totalBytes) {
      throw new Error(`Expected ${totalBytes} bytes, received ${received} bytes`);
    }

    const merged = new Uint8Array(received);
    let offset = 0;
    for (const chunk of chunks) {
      merged.set(chunk, offset);
      offset += chunk.byteLength;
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
    const blob = new Blob([merged]);
    const objectUrl = URL.createObjectURL(blob);
    const anchor = document.createElement('a');
    anchor.href = objectUrl;
    anchor.download = filename;
    document.body.appendChild(anchor);
    anchor.click();
    anchor.remove();
    setTimeout(() => URL.revokeObjectURL(objectUrl), 1500);

    const wallClockEnd = (performance.now() - startWallMs) / 1000;
    await apiClient.updateJob(jobId, {
      status: 'completed',
      downloaded_bytes: received,
      total_bytes: totalBytes ?? received,
      speed_bps: 0,
      average_speed_bps: Math.round(received / activeElapsedEnd),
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
          ? 'Verified file size and trusted SHA-256 checksum.'
          : 'Local SHA-256 checksum calculated; no external checksum provided.',
      chunks: [
        {
          chunk_index: 0,
          chunk_id: `${jobId}:chunk_0`,
          start_byte: 0,
          end_byte: Math.max(0, (totalBytes ?? received) - 1),
          downloaded_bytes: received,
          status: 'COMPLETED',
          connection_id: 'browser-stream-01',
          http_status: response.status,
          retry_count: 0,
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
          end_byte: 0,
          downloaded_bytes: 0,
          status: 'FAILED',
          connection_id: 'browser-stream-01',
          retry_count: 1,
          speed_bps: 0,
          last_error: msg,
        },
      ],
    });
  } finally {
    activeBrowserControllers.delete(jobId);
  }
}

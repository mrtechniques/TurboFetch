import type { DownloadProfileId } from '../types/turbofetch';
import { apiClient } from './apiClient';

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
    url: string;
    filename: string;
    destination_dir: string;
    profile: DownloadProfileId;
  }
): Promise<{ ok: boolean; error?: string }> {
  try {
    const res = await fetch(`${baseUrl.replace(/\/$/, '')}/jobs`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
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
 * Never simulates fake speeds: measures real received bytes directly from the network
 * and computes SHA-256 via Web Crypto before saving to browser downloads.
 * Subject to CORS policies of the remote host.
 */
export async function executeBrowserSingleStreamTransfer(
  jobId: string,
  url: string,
  filename: string
): Promise<void> {
  const controller = new AbortController();
  activeBrowserControllers.set(jobId, controller);

  try {
    await apiClient.updateJob(jobId, {
      status: 'downloading',
      active_connections: 1,
      supports_ranges: false,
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
    await apiClient.updateJob(jobId, { total_bytes: totalBytes, active_connections: 1 });

    const reader = response.body.getReader();
    const chunks: Uint8Array[] = [];
    let received = 0;
    let windowBytes = 0;
    let lastReportTime = performance.now();

    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (value) {
        chunks.push(value);
        received += value.byteLength;
        windowBytes += value.byteLength;

        const now = performance.now();
        const elapsedMs = now - lastReportTime;
        if (elapsedMs >= 450) {
          const speedBps = Math.round((windowBytes * 1000) / elapsedMs);
          windowBytes = 0;
          lastReportTime = now;
          await apiClient.updateJob(jobId, {
            downloaded_bytes: received,
            speed_bps: speedBps,
            active_connections: 1,
          });
        }
      }
    }

    await apiClient.updateJob(jobId, {
      status: 'verifying',
      downloaded_bytes: received,
      total_bytes: totalBytes ?? received,
      speed_bps: 0,
      active_connections: 0,
    });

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

    const blob = new Blob([merged]);
    const objectUrl = URL.createObjectURL(blob);
    const anchor = document.createElement('a');
    anchor.href = objectUrl;
    anchor.download = filename;
    document.body.appendChild(anchor);
    anchor.click();
    anchor.remove();
    setTimeout(() => URL.revokeObjectURL(objectUrl), 1500);

    await apiClient.updateJob(jobId, {
      status: 'completed',
      downloaded_bytes: received,
      total_bytes: totalBytes ?? received,
      speed_bps: 0,
      active_connections: 0,
      actual_sha256: sha256Hex,
    });
  } catch (err) {
    if (controller.signal.aborted) {
      return;
    }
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
      error_message: msg,
    });
  } finally {
    activeBrowserControllers.delete(jobId);
  }
}

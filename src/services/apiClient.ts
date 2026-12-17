import type {
  AnalyticsSummary,
  AppSettings,
  BandwidthTelemetryRecord,
  ChunkMode,
  ChunkRecord,
  ChunkSizeMode,
  DeviceRecord,
  DownloadEventRecord,
  DownloadJob,
  DownloadProfileId,
  DuplicateAction,
  ExecutionTarget,
  FileCategory,
  HistoryRecord,
  OrganizationHistoryRecord,
  QueuePriority,
  SpeedSampleRecord,
} from '../types/turbofetch';

import { buildApiUrl, runtimeEnv } from '../config/env';

let inMemoryControlPlaneToken = '';

export function setControlPlaneToken(token: string): void {
  inMemoryControlPlaneToken = token.trim();
}

export function getControlPlaneToken(): string {
  return inMemoryControlPlaneToken;
}

export class ApiError extends Error {
  readonly status: number;
  readonly isAuthError: boolean;
  readonly isNetworkError: boolean;

  constructor(message: string, status = 0, isNetworkError = false) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.isAuthError = status === 401 || status === 403;
    this.isNetworkError = isNetworkError;
  }
}

export interface AuthStatusResponse {
  initialized: boolean;
  mode: 'env' | 'claimed' | 'unclaimed';
  authenticated: boolean;
  role: 'operator' | 'device' | null;
  deviceId: string | null;
}

export interface AuthTokenResponse {
  token: string;
  role: 'operator';
  mode: string;
  expiresInSeconds: number;
}

export interface BootstrapPayload {
  settings: AppSettings;
  devices: DeviceRecord[];
  jobs: DownloadJob[];
  chunksByJob: Record<string, ChunkRecord[]>;
  eventsByJob: Record<string, DownloadEventRecord[]>;
  samplesByJob: Record<string, SpeedSampleRecord[]>;
  history: HistoryRecord[];
  organizationHistory?: OrganizationHistoryRecord[];
  bandwidthHistory?: BandwidthTelemetryRecord[];
}

export interface InspectResponse {
  ssrfSafe: boolean;
  validatedUrl: string;
  suggestedFilename: string;
  mediaProtocol: string;
  duplicateJob: { id: string; filename: string; status: string } | null;
  note: string;
  error?: string;
}

async function requestJson<T>(apiPath: string, init?: RequestInit): Promise<T> {
  if (runtimeEnv.configError) {
    throw new ApiError(runtimeEnv.configError, 0, true);
  }

  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    ...((init?.headers as Record<string, string>) || {}),
  };
  if (inMemoryControlPlaneToken && !headers.Authorization) {
    headers.Authorization = `Bearer ${inMemoryControlPlaneToken}`;
  }

  const controller = new AbortController();
  const timeoutMs = 15000;
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  if (init?.signal) {
    init.signal.addEventListener('abort', () => controller.abort(), { once: true });
  }

  try {
    const res = await fetch(buildApiUrl(apiPath), {
      ...init,
      headers,
      signal: controller.signal,
    });

    const contentType = res.headers.get('content-type') || '';
    if (!contentType.includes('application/json')) {
      if (contentType.includes('text/html')) {
        throw new ApiError(
          'Control plane endpoint returned HTML instead of JSON. Configure VITE_API_BASE_URL to target your backend server.',
          res.status || 502,
          true
        );
      }
      if (!res.ok) {
        throw new ApiError(`Request failed (${res.status})`, res.status);
      }
      return {} as T;
    }

    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      if (res.status === 401) {
        throw new ApiError(data.error || 'Authentication required or session expired.', 401);
      }
      if (res.status === 403) {
        throw new ApiError(data.error || 'Request forbidden by backend security or CORS policy.', 403);
      }
      if (res.status >= 500) {
        throw new ApiError('Control plane server encountered an internal error. Please retry.', res.status);
      }
      throw new ApiError(data.error || `Request failed (${res.status})`, res.status);
    }
    return data as T;
  } catch (err) {
    if (err instanceof ApiError) {
      throw err;
    }
    if (err instanceof DOMException && err.name === 'AbortError') {
      throw new ApiError('Control plane request timed out. Verify your backend server is reachable.', 504, true);
    }
    throw new ApiError(
      'Unable to reach the TurboFetch backend. Verify network connectivity, VITE_API_BASE_URL, and backend CORS configuration.',
      0,
      true
    );
  } finally {
    clearTimeout(timer);
  }
}

export const apiClient = {
  getAuthStatus(): Promise<AuthStatusResponse> {
    return requestJson('/api/v1/auth/status');
  },

  setupOperator(passcode: string, email?: string): Promise<AuthTokenResponse> {
    return requestJson('/api/v1/auth/setup', {
      method: 'POST',
      body: JSON.stringify({ passcode, email: email?.trim() || undefined }),
    });
  },

  loginOperator(passcode: string): Promise<AuthTokenResponse> {
    return requestJson('/api/v1/auth/login', {
      method: 'POST',
      body: JSON.stringify({ passcode }),
    });
  },

  logoutOperator(): Promise<{ loggedOut: boolean }> {
    return requestJson('/api/v1/auth/logout', {
      method: 'POST',
    });
  },

  getOpenApi(): Promise<Record<string, unknown>> {
    return requestJson('/api/v1/openapi.json');
  },

  bootstrap(): Promise<BootstrapPayload> {
    return requestJson('/api/v1/bootstrap');
  },

  inspectUrl(url: string): Promise<InspectResponse> {
    return requestJson('/api/v1/inspect', {
      method: 'POST',
      body: JSON.stringify({ url }),
    });
  },

  createJob(payload: {
    url: string;
    filename: string;
    destination_dir: string;
    profile: DownloadProfileId;
    execution_target: ExecutionTarget;
    device_id?: string;
    expected_sha256?: string;
    scheduled_for?: string;
    chunk_mode?: ChunkMode;
    requested_chunks?: number;
    chunk_size_mode?: ChunkSizeMode;
    manual_chunk_size_kb?: number;
    max_retries?: number;
    connection_timeout_seconds?: number;
    speed_limit_kbps?: number;
    auto_adjust_connections?: boolean;
    priority?: QueuePriority;
    source?: string;
    category?: FileCategory;
    duplicate_action?: DuplicateAction;
    status?: string;
    allow_duplicate?: boolean;
  }): Promise<{ job: DownloadJob }> {
    return requestJson('/api/v1/jobs', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  updateJobConfig(
    id: string,
    payload: Partial<{
      profile: DownloadProfileId;
      chunk_mode: ChunkMode;
      requested_chunks: number;
      chunk_size_mode: ChunkSizeMode;
      manual_chunk_size_kb: number;
      max_retries: number;
      connection_timeout_seconds: number;
      speed_limit_kbps: number;
      auto_adjust_connections: boolean;
      priority: QueuePriority;
      category: FileCategory;
      duplicate_action: DuplicateAction;
    }>
  ): Promise<{ job: DownloadJob }> {
    return requestJson(`/api/v1/jobs/${id}/config`, {
      method: 'PATCH',
      body: JSON.stringify(payload),
    });
  },

  updateJob(
    id: string,
    payload: Partial<{
      status: string;
      downloaded_bytes: number;
      total_bytes: number | null;
      speed_bps: number;
      average_speed_bps: number;
      peak_speed_bps: number;
      active_elapsed_seconds: number;
      wall_clock_seconds: number;
      verification_duration_seconds: number;
      http_status: number | null;
      health_status: string;
      verification_status: string;
      retry_count: number;
      active_connections: number;
      effective_chunks: number;
      constraint_notice: string;
      supports_ranges: boolean;
      actual_sha256: string;
      error_message: string;
      category: string;
      organized_path: string;
      original_path: string;
      duplicate_status: string;
      event_type: string;
      event_message: string;
      chunks: Array<Record<string, unknown>>;
    }>
  ): Promise<{ job: DownloadJob }> {
    return requestJson(`/api/v1/jobs/${id}`, {
      method: 'PATCH',
      body: JSON.stringify(payload),
    });
  },

  jobAction(
    id: string,
    action: 'pause' | 'resume' | 'cancel' | 'retry' | 'restart' | 'move_up' | 'move_down'
  ): Promise<{ job: DownloadJob }> {
    return requestJson(`/api/v1/jobs/${id}/action`, {
      method: 'POST',
      body: JSON.stringify({ action }),
    });
  },

  reorderQueue(orderedIds: string[]): Promise<{ jobs: DownloadJob[] }> {
    return requestJson('/api/v1/jobs/reorder', {
      method: 'POST',
      body: JSON.stringify({ orderedIds }),
    });
  },

  queueAction(
    action: 'pause_queue' | 'resume_queue' | 'clear_completed' | 'clear_failed'
  ): Promise<{ status: string; queue_paused?: boolean; cleared?: number; settings?: AppSettings }> {
    return requestJson('/api/v1/queue/action', {
      method: 'POST',
      body: JSON.stringify({ action }),
    });
  },

  resolveDuplicate(
    id: string,
    action: 'skip' | 'rename' | 'replace' | 'keep_both'
  ): Promise<{ job: DownloadJob }> {
    return requestJson(`/api/v1/jobs/${id}/duplicate-resolve`, {
      method: 'POST',
      body: JSON.stringify({ action }),
    });
  },

  undoOrganization(id: string): Promise<{ job: DownloadJob }> {
    return requestJson(`/api/v1/jobs/${id}/undo-organize`, {
      method: 'POST',
    });
  },

  getBandwidthHistory(): Promise<{ samples: BandwidthTelemetryRecord[] }> {
    return requestJson('/api/v1/bandwidth/history');
  },

  getOrganizationHistory(): Promise<{ history: OrganizationHistoryRecord[] }> {
    return requestJson('/api/v1/organization/history');
  },

  getSyncSnapshot(includeLocalPaths = false): Promise<{
    generatedAt: string;
    settings: Partial<AppSettings>;
    jobs: DownloadJob[];
  }> {
    return requestJson(`/api/v1/sync/snapshot?includeLocalPaths=${includeLocalPaths ? 'true' : 'false'}`);
  },

  mergeSyncSnapshot(payload: {
    settings?: Partial<AppSettings>;
    jobs?: Array<Partial<DownloadJob>>;
  }): Promise<{
    settingsApplied: boolean;
    settingsConflictReason: string | null;
    mergedJobs: number;
    skippedStaleOrDuplicate: number;
    settings: AppSettings;
  }> {
    return requestJson('/api/v1/sync/merge', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  retryFailedChunks(id: string): Promise<{ job: DownloadJob; retriedChunks: number }> {
    return requestJson(`/api/v1/jobs/${id}/chunks/retry`, {
      method: 'POST',
    });
  },

  deleteJob(id: string): Promise<{ deleted: boolean }> {
    return requestJson(`/api/v1/jobs/${id}`, { method: 'DELETE' });
  },

  clearHistory(): Promise<{ cleared: boolean }> {
    return requestJson('/api/v1/history', { method: 'DELETE' });
  },

  registerDevice(payload: {
    name: string;
    platform: 'windows' | 'android' | 'web';
    engine_version: string;
  }): Promise<{ device: DeviceRecord; issuedTokenOnce: string }> {
    return requestJson('/api/v1/devices', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  deleteDevice(id: string): Promise<{ deleted: boolean }> {
    return requestJson(`/api/v1/devices/${id}`, { method: 'DELETE' });
  },

  updateSettings(payload: Partial<Record<string, unknown>>): Promise<{ settings: AppSettings }> {
    return requestJson('/api/v1/settings', {
      method: 'PATCH',
      body: JSON.stringify(payload),
    });
  },

  getAnalytics(): Promise<AnalyticsSummary> {
    return requestJson('/api/v1/analytics');
  },
};

import type {
  AnalyticsSummary,
  AppSettings,
  ChunkMode,
  ChunkRecord,
  ChunkSizeMode,
  DeviceRecord,
  DownloadEventRecord,
  DownloadJob,
  DownloadProfileId,
  ExecutionTarget,
  HistoryRecord,
  SpeedSampleRecord,
} from '../types/turbofetch';

export interface BootstrapPayload {
  settings: AppSettings;
  devices: DeviceRecord[];
  jobs: DownloadJob[];
  chunksByJob: Record<string, ChunkRecord[]>;
  eventsByJob: Record<string, DownloadEventRecord[]>;
  samplesByJob: Record<string, SpeedSampleRecord[]>;
  history: HistoryRecord[];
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

async function requestJson<T>(url: string, init?: RequestInit): Promise<T> {
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    ...((init?.headers as Record<string, string>) || {}),
  };

  const res = await fetch(url, {
    ...init,
    headers,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(data.error || `Request failed (${res.status})`);
  }
  return data as T;
}

export const apiClient = {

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

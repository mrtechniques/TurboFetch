import type {
  AnalyticsSummary,
  AppSettings,
  DeviceRecord,
  DownloadJob,
  DownloadProfileId,
  ExecutionTarget,
  HistoryRecord,
} from '../types/turbofetch';

export interface BootstrapPayload {
  settings: AppSettings;
  devices: DeviceRecord[];
  jobs: DownloadJob[];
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
  const res = await fetch(url, {
    ...init,
    headers: {
      'Content-Type': 'application/json',
      ...(init?.headers || {}),
    },
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(data.error || `Request failed (${res.status})`);
  }
  return data as T;
}

export const apiClient = {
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
    status?: string;
    allow_duplicate?: boolean;
  }): Promise<{ job: DownloadJob }> {
    return requestJson('/api/v1/jobs', {
      method: 'POST',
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
      active_connections: number;
      supports_ranges: boolean;
      actual_sha256: string;
      error_message: string;
    }>
  ): Promise<{ job: DownloadJob }> {
    return requestJson(`/api/v1/jobs/${id}`, {
      method: 'PATCH',
      body: JSON.stringify(payload),
    });
  },

  jobAction(
    id: string,
    action: 'pause' | 'resume' | 'cancel' | 'retry' | 'move_up' | 'move_down'
  ): Promise<{ job: DownloadJob }> {
    return requestJson(`/api/v1/jobs/${id}/action`, {
      method: 'POST',
      body: JSON.stringify({ action }),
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

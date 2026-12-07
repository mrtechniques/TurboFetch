export type DownloadProfileId = 'max_speed' | 'balanced';

export type DownloadStatus =
  | 'queued'
  | 'probing'
  | 'downloading'
  | 'paused'
  | 'verifying'
  | 'completed'
  | 'failed'
  | 'cancelled';

export type ExecutionTarget =
  | 'local_python_engine'
  | 'device_queue'
  | 'browser_single_stream';

export type ScreenId =
  | 'dashboard'
  | 'new-download'
  | 'active-downloads'
  | 'download-queue'
  | 'completed-downloads'
  | 'download-history'
  | 'download-analytics'
  | 'connection-settings'
  | 'download-profiles'
  | 'device-management'
  | 'application-settings'
  | 'about';

export interface DownloadJob {
  id: string;
  url: string;
  filename: string;
  destination_dir: string;
  profile: DownloadProfileId;
  status: DownloadStatus;
  total_bytes: number | null;
  downloaded_bytes: number;
  speed_bps: number;
  active_connections: number;
  supports_ranges: number;
  etag: string | null;
  last_modified: string | null;
  content_type: string | null;
  expected_sha256: string | null;
  actual_sha256: string | null;
  media_protocol: string;
  queue_position: number;
  scheduled_for: string | null;
  device_id: string | null;
  execution_target: ExecutionTarget;
  error_message: string | null;
  created_at: string;
  updated_at: string;
  completed_at: string | null;
}

export interface AppSettings {
  id: number;
  default_profile: DownloadProfileId;
  default_download_dir: string;
  max_concurrent_downloads: number;
  speed_limit_kbps: number;
  auto_retry: number;
  max_retries: number;
  retry_delay_seconds: number;
  verify_sha256: number;
  schedule_enabled: number;
  schedule_start_hhmm: string;
  schedule_end_hhmm: string;
  local_engine_url: string;
  central_server_url: string;
  detect_duplicates: number;
  ffmpeg_enabled: number;
  updated_at: string;
}

export interface DeviceRecord {
  id: string;
  name: string;
  platform: 'windows' | 'android' | 'web';
  token_prefix: string;
  engine_version: string;
  status: string;
  last_seen_at: string;
  created_at: string;
}

export interface HistoryRecord {
  id: string;
  job_id: string;
  filename: string;
  url: string;
  profile: DownloadProfileId;
  final_status: string;
  total_bytes: number | null;
  avg_speed_bps: number;
  duration_seconds: number;
  sha256: string | null;
  device_name: string;
  recorded_at: string;
}

export interface AnalyticsSummary {
  totals: {
    total_jobs: number;
    active_jobs: number;
    queued_jobs: number;
    completed_jobs: number;
    failed_jobs: number;
    total_downloaded_bytes: number;
    aggregate_speed_bps: number;
  };
  byProfile: Array<{ profile: DownloadProfileId; count: number; bytes: number }>;
  byProtocol: Array<{ protocol: string; count: number; bytes: number }>;
}

export interface TelemetryPoint {
  timestamp: string;
  speedBps: number;
  activeConnections: number;
}

export function formatBytes(bytes: number | null | undefined): string {
  if (bytes === null || bytes === undefined || Number.isNaN(bytes)) return 'Unknown';
  if (bytes === 0) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  const idx = Math.min(units.length - 1, Math.floor(Math.log(bytes) / Math.log(1024)));
  const value = bytes / Math.pow(1024, idx);
  return `${value >= 100 ? value.toFixed(0) : value.toFixed(idx === 0 ? 0 : 1)} ${units[idx]}`;
}

export function formatSpeed(bps: number | null | undefined): string {
  if (!bps || bps <= 0) return '0 B/s';
  return `${formatBytes(bps)}/s`;
}

export function formatEta(totalBytes: number | null, downloadedBytes: number, speedBps: number): string {
  if (!totalBytes || totalBytes <= 0 || speedBps <= 0) return '—';
  const remaining = Math.max(0, totalBytes - downloadedBytes);
  const seconds = Math.ceil(remaining / speedBps);
  if (seconds < 60) return `${seconds}s`;
  const mins = Math.floor(seconds / 60);
  const secs = seconds % 60;
  if (mins < 60) return `${mins}m ${secs}s`;
  const hours = Math.floor(mins / 60);
  return `${hours}h ${mins % 60}m`;
}

export function formatDuration(seconds: number): string {
  if (!seconds || seconds <= 0) return '0s';
  if (seconds < 60) return `${seconds}s`;
  const mins = Math.floor(seconds / 60);
  const secs = seconds % 60;
  return mins < 60 ? `${mins}m ${secs}s` : `${Math.floor(mins / 60)}h ${mins % 60}m`;
}

export function formatTimestamp(iso: string | null | undefined): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleString(undefined, {
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

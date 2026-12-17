export type DownloadProfileId = 'max_speed' | 'balanced';
export type ChunkMode = 'automatic' | 'manual';
export type ChunkSizeMode = 'automatic' | 'manual';
export type ThemeMode = 'light' | 'dark' | 'system';

export type ChunkStatus =
  | 'PENDING'
  | 'CONNECTING'
  | 'DOWNLOADING'
  | 'RETRYING'
  | 'PAUSED'
  | 'COMPLETED'
  | 'FAILED'
  | 'CANCELLED';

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

export type QueuePriority = 'high' | 'normal' | 'low';
export type DuplicateAction = 'ask' | 'skip' | 'rename' | 'replace' | 'keep_both';
export type BandwidthAllocationMode = 'equal' | 'priority';
export type FileCategory =
  | 'Documents'
  | 'Images'
  | 'Videos'
  | 'Audio'
  | 'Software'
  | 'Archives'
  | 'Other';

export interface BandwidthScheduleRule {
  id: string;
  name: string;
  enabled: boolean;
  days: number[]; // 0=Mon..6=Sun
  start_hhmm: string;
  end_hhmm: string;
  action: 'unlimited' | 'limit' | 'pause_queue';
  limit_kbps: number;
}

export interface OrganizationRule {
  id: string;
  name: string;
  match_type: 'extension' | 'keyword' | 'domain';
  pattern: string;
  target_category: FileCategory;
  target_subfolder?: string;
  enabled: boolean;
  priority: number;
}

export interface OrganizationHistoryRecord {
  id: string;
  job_id: string;
  filename: string;
  category: string;
  original_path: string;
  organized_path: string;
  matched_rule: string | null;
  duplicate_action: string | null;
  undone: number;
  moved_at: string;
}

export interface BandwidthTelemetryRecord {
  id: number;
  total_speed_bps: number;
  active_downloads: number;
  effective_limit_kbps: number;
  active_rule: string | null;
  recorded_at: string;
}

export type ScreenId =
  | 'dashboard'
  | 'new-download'
  | 'active-downloads'
  | 'download-queue'
  | 'completed-downloads'
  | 'download-history'
  | 'download-analytics'
  | 'download-profiles'
  | 'connection-settings'
  | 'bandwidth-control'
  | 'file-organization'
  | 'device-management'
  | 'application-settings'
  | 'about';

export interface DownloadConfigValues {
  profile: DownloadProfileId;
  chunk_mode: ChunkMode;
  requested_chunks: number;
  chunk_size_mode: ChunkSizeMode;
  manual_chunk_size_kb: number;
  max_concurrent_downloads: number;
  max_retries: number;
  connection_timeout_seconds: number;
  speed_limit_kbps: number;
  auto_adjust_connections: boolean;
}

export interface ChunkRecord {
  job_id: string;
  chunk_index: number;
  chunk_id: string;
  start_byte: number;
  end_byte: number;
  downloaded_bytes: number;
  status: ChunkStatus;
  connection_id: string | null;
  http_status: number | null;
  retry_count: number;
  speed_bps: number;
  last_error: string | null;
  updated_at: string;
}

export interface DownloadEventRecord {
  id: string;
  job_id: string;
  event_type: string;
  http_status: number | null;
  message: string;
  created_at: string;
}

export interface SpeedSampleRecord {
  id: number;
  job_id: string;
  speed_bps: number;
  downloaded_bytes: number;
  active_connections: number;
  recorded_at: string;
}

export interface DownloadJob {
  id: string;
  url: string;
  filename: string;
  destination_dir: string;
  profile: DownloadProfileId;
  status: DownloadStatus;
  chunk_mode: ChunkMode;
  requested_chunks: number;
  effective_chunks: number;
  chunk_size_mode: ChunkSizeMode;
  manual_chunk_size_kb: number;
  max_retries: number;
  connection_timeout_seconds: number;
  speed_limit_kbps: number;
  auto_adjust_connections: number;
  constraint_notice: string | null;
  total_bytes: number | null;
  downloaded_bytes: number;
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
  failure_count: number;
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
  priority?: QueuePriority;
  source?: string;
  category?: FileCategory | string | null;
  organized_path?: string | null;
  original_path?: string | null;
  duplicate_status?: string;
  duplicate_action?: DuplicateAction;
  started_at: string | null;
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
  chunk_mode: ChunkMode;
  manual_chunk_count: number;
  chunk_size_mode: ChunkSizeMode;
  manual_chunk_size_kb: number;
  connection_timeout_seconds: number;
  auto_adjust_connections: number;
  theme_mode?: ThemeMode;
  creator_name?: string;
  creator_github_url?: string;
  clipboard_watch_enabled?: number;
  browser_capture_enabled?: number;
  max_queued_downloads?: number;
  default_priority?: QueuePriority;
  auto_start_queue?: number;
  queue_paused?: number;
  max_total_connections?: number;
  schedule_pause_outside_window?: number;
  bandwidth_allocation_mode?: BandwidthAllocationMode;
  bandwidth_schedules_json?: string;
  android_wifi_only?: number;
  android_allow_mobile_data?: number;
  android_pause_on_metered?: number;
  android_background_execution?: number;
  auto_organize_enabled?: number;
  organization_naming_pattern?: string;
  duplicate_policy?: DuplicateAction;
  category_folders_json?: string;
  organization_rules_json?: string;
  sync_device_paths?: number;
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
  destination_dir: string;
  profile: DownloadProfileId;
  final_status: string;
  total_bytes: number | null;
  avg_speed_bps: number;
  peak_speed_bps: number;
  duration_seconds: number;
  wall_clock_seconds: number;
  configured_connections: number;
  actual_connections: number;
  chunk_mode: ChunkMode;
  retry_count: number;
  failure_count: number;
  verification_status: string;
  sha256: string | null;
  device_name: string;
  started_at: string | null;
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
    highest_peak_speed_bps: number;
  };
  historicalStats?: {
    recorded_runs: number;
    mean_avg_speed_bps: number;
    all_time_peak_bps: number;
    total_retries: number;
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
  if (!totalBytes || totalBytes <= 0 || speedBps <= 0) return 'Unknown';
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
  const whole = Math.round(seconds);
  if (whole < 60) return `${whole}s`;
  const mins = Math.floor(whole / 60);
  const secs = whole % 60;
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
    second: '2-digit',
  });
}

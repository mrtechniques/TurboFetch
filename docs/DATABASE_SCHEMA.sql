-- TURBOFETCH Central & Local Database Schema
-- Compatible with PostgreSQL 15+ and SQLite 3.40+

CREATE TABLE IF NOT EXISTS users (
  id TEXT PRIMARY KEY,
  email TEXT NOT NULL UNIQUE,
  password_hash TEXT NOT NULL,
  default_profile TEXT NOT NULL DEFAULT 'max_speed' CHECK (default_profile IN ('max_speed', 'balanced')),
  chunk_mode TEXT NOT NULL DEFAULT 'automatic' CHECK (chunk_mode IN ('automatic', 'manual')),
  manual_chunk_count INTEGER NOT NULL DEFAULT 8,
  chunk_size_mode TEXT NOT NULL DEFAULT 'automatic' CHECK (chunk_size_mode IN ('automatic', 'manual')),
  manual_chunk_size_kb INTEGER NOT NULL DEFAULT 1024,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS devices (
  id TEXT PRIMARY KEY,
  user_id TEXT REFERENCES users(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  platform TEXT NOT NULL CHECK (platform IN ('windows', 'android', 'web')),
  token_hash TEXT NOT NULL UNIQUE,
  token_prefix TEXT NOT NULL,
  engine_version TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'paired',
  last_seen_at TEXT NOT NULL,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS download_jobs (
  id TEXT PRIMARY KEY,
  user_id TEXT REFERENCES users(id) ON DELETE CASCADE,
  device_id TEXT REFERENCES devices(id) ON DELETE SET NULL,
  url TEXT NOT NULL,
  filename TEXT NOT NULL,
  destination_dir TEXT NOT NULL,
  profile TEXT NOT NULL DEFAULT 'max_speed' CHECK (profile IN ('max_speed', 'balanced')),
  status TEXT NOT NULL CHECK (status IN (
    'queued', 'probing', 'downloading', 'paused', 'verifying', 'completed', 'failed', 'cancelled'
  )),
  chunk_mode TEXT NOT NULL DEFAULT 'automatic',
  requested_chunks INTEGER NOT NULL DEFAULT 8,
  effective_chunks INTEGER NOT NULL DEFAULT 8,
  chunk_size_mode TEXT NOT NULL DEFAULT 'automatic',
  manual_chunk_size_kb INTEGER NOT NULL DEFAULT 1024,
  max_retries INTEGER NOT NULL DEFAULT 5,
  connection_timeout_seconds INTEGER NOT NULL DEFAULT 15,
  speed_limit_kbps INTEGER NOT NULL DEFAULT 0,
  auto_adjust_connections INTEGER NOT NULL DEFAULT 1,
  constraint_notice TEXT,
  total_bytes INTEGER,
  downloaded_bytes INTEGER NOT NULL DEFAULT 0,
  speed_bps INTEGER NOT NULL DEFAULT 0,
  average_speed_bps INTEGER NOT NULL DEFAULT 0,
  peak_speed_bps INTEGER NOT NULL DEFAULT 0,
  active_elapsed_seconds REAL NOT NULL DEFAULT 0,
  wall_clock_seconds REAL NOT NULL DEFAULT 0,
  verification_duration_seconds REAL NOT NULL DEFAULT 0,
  http_status INTEGER,
  health_status TEXT NOT NULL DEFAULT 'healthy',
  verification_status TEXT NOT NULL DEFAULT 'pending',
  retry_count INTEGER NOT NULL DEFAULT 0,
  failure_count INTEGER NOT NULL DEFAULT 0,
  active_connections INTEGER NOT NULL DEFAULT 0,
  supports_ranges INTEGER NOT NULL DEFAULT 0,
  etag TEXT,
  last_modified TEXT,
  content_type TEXT,
  expected_sha256 TEXT,
  actual_sha256 TEXT,
  media_protocol TEXT NOT NULL DEFAULT 'http',
  priority TEXT NOT NULL DEFAULT 'normal' CHECK (priority IN ('high', 'normal', 'low')),
  source TEXT NOT NULL DEFAULT 'manual',
  category TEXT NOT NULL DEFAULT 'Other',
  organized_path TEXT,
  original_path TEXT,
  duplicate_status TEXT,
  duplicate_action TEXT,
  queue_position INTEGER NOT NULL DEFAULT 0,
  scheduled_for TEXT,
  execution_target TEXT NOT NULL DEFAULT 'device_queue',
  error_message TEXT,
  started_at TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  completed_at TEXT
);

CREATE TABLE IF NOT EXISTS download_chunks (
  job_id TEXT NOT NULL REFERENCES download_jobs(id) ON DELETE CASCADE,
  chunk_index INTEGER NOT NULL,
  chunk_id TEXT NOT NULL,
  start_byte INTEGER NOT NULL,
  end_byte INTEGER NOT NULL,
  downloaded_bytes INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL CHECK (status IN (
    'PENDING', 'CONNECTING', 'DOWNLOADING', 'RETRYING', 'PAUSED', 'COMPLETED', 'FAILED', 'CANCELLED'
  )),
  connection_id TEXT,
  http_status INTEGER,
  retry_count INTEGER NOT NULL DEFAULT 0,
  speed_bps INTEGER NOT NULL DEFAULT 0,
  last_error TEXT,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (job_id, chunk_index)
);

CREATE TABLE IF NOT EXISTS download_events (
  id TEXT PRIMARY KEY,
  job_id TEXT NOT NULL REFERENCES download_jobs(id) ON DELETE CASCADE,
  event_type TEXT NOT NULL,
  http_status INTEGER,
  message TEXT NOT NULL,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS download_history (
  id TEXT PRIMARY KEY,
  job_id TEXT NOT NULL,
  filename TEXT NOT NULL,
  url TEXT NOT NULL,
  destination_dir TEXT NOT NULL,
  profile TEXT NOT NULL,
  final_status TEXT NOT NULL,
  total_bytes INTEGER,
  avg_speed_bps INTEGER NOT NULL DEFAULT 0,
  peak_speed_bps INTEGER NOT NULL DEFAULT 0,
  duration_seconds INTEGER NOT NULL DEFAULT 0,
  wall_clock_seconds INTEGER NOT NULL DEFAULT 0,
  configured_connections INTEGER NOT NULL DEFAULT 8,
  actual_connections INTEGER NOT NULL DEFAULT 1,
  chunk_mode TEXT NOT NULL DEFAULT 'automatic',
  retry_count INTEGER NOT NULL DEFAULT 0,
  failure_count INTEGER NOT NULL DEFAULT 0,
  verification_status TEXT NOT NULL DEFAULT 'pending',
  sha256 TEXT,
  device_name TEXT NOT NULL,
  started_at TEXT,
  recorded_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS organization_history (
  id TEXT PRIMARY KEY,
  job_id TEXT NOT NULL,
  filename TEXT NOT NULL,
  source_path TEXT NOT NULL,
  target_path TEXT NOT NULL,
  category TEXT NOT NULL,
  action TEXT NOT NULL,
  sha256 TEXT,
  undone INTEGER NOT NULL DEFAULT 0,
  moved_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS bandwidth_telemetry (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  recorded_at TEXT NOT NULL,
  global_limit_kbps INTEGER NOT NULL DEFAULT 0,
  active_speed_bps INTEGER NOT NULL DEFAULT 0,
  active_jobs INTEGER NOT NULL DEFAULT 0,
  allocation_mode TEXT NOT NULL DEFAULT 'priority'
);


-- TURBOFETCH Central & Local Database Schema
-- Compatible with PostgreSQL 15+ and SQLite 3.40+

CREATE TABLE IF NOT EXISTS users (
  id TEXT PRIMARY KEY,
  email TEXT NOT NULL UNIQUE,
  password_hash TEXT NOT NULL,
  default_profile TEXT NOT NULL DEFAULT 'max_speed' CHECK (default_profile IN ('max_speed', 'balanced')),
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
  total_bytes INTEGER,
  downloaded_bytes INTEGER NOT NULL DEFAULT 0,
  speed_bps INTEGER NOT NULL DEFAULT 0,
  active_connections INTEGER NOT NULL DEFAULT 0,
  supports_ranges INTEGER NOT NULL DEFAULT 0,
  etag TEXT,
  last_modified TEXT,
  content_type TEXT,
  expected_sha256 TEXT,
  actual_sha256 TEXT,
  media_protocol TEXT NOT NULL DEFAULT 'http',
  queue_position INTEGER NOT NULL DEFAULT 0,
  scheduled_for TEXT,
  execution_target TEXT NOT NULL DEFAULT 'device_queue',
  error_message TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  completed_at TEXT
);

CREATE TABLE IF NOT EXISTS local_chunks (
  job_id TEXT NOT NULL REFERENCES download_jobs(id) ON DELETE CASCADE,
  chunk_index INTEGER NOT NULL,
  start_byte INTEGER NOT NULL,
  end_byte INTEGER NOT NULL,
  downloaded_bytes INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL CHECK (status IN ('pending', 'active', 'completed', 'invalidated')),
  updated_at TEXT NOT NULL,
  PRIMARY KEY (job_id, chunk_index)
);

CREATE TABLE IF NOT EXISTS download_history (
  id TEXT PRIMARY KEY,
  job_id TEXT NOT NULL,
  filename TEXT NOT NULL,
  url TEXT NOT NULL,
  profile TEXT NOT NULL,
  final_status TEXT NOT NULL,
  total_bytes INTEGER,
  avg_speed_bps INTEGER NOT NULL DEFAULT 0,
  duration_seconds INTEGER NOT NULL DEFAULT 0,
  sha256 TEXT,
  device_name TEXT NOT NULL,
  recorded_at TEXT NOT NULL
);

import Database from 'better-sqlite3';
import fs from 'fs';
import path from 'path';
import crypto from 'crypto';

const DB_PATH = path.resolve(process.env.TURBOFETCH_DB_PATH || './data/turbofetch.db');
fs.mkdirSync(path.dirname(DB_PATH), { recursive: true });

export const db = new Database(DB_PATH);
db.pragma('journal_mode = WAL');
db.pragma('foreign_keys = ON');

export function initDatabase(): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS app_settings (
      id INTEGER PRIMARY KEY CHECK (id = 1),
      default_profile TEXT NOT NULL DEFAULT 'max_speed',
      default_download_dir TEXT NOT NULL DEFAULT '~/Downloads/TurboFetch',
      max_concurrent_downloads INTEGER NOT NULL DEFAULT 3,
      speed_limit_kbps INTEGER NOT NULL DEFAULT 0,
      auto_retry INTEGER NOT NULL DEFAULT 1,
      max_retries INTEGER NOT NULL DEFAULT 5,
      retry_delay_seconds INTEGER NOT NULL DEFAULT 4,
      verify_sha256 INTEGER NOT NULL DEFAULT 1,
      schedule_enabled INTEGER NOT NULL DEFAULT 0,
      schedule_start_hhmm TEXT NOT NULL DEFAULT '01:00',
      schedule_end_hhmm TEXT NOT NULL DEFAULT '06:00',
      local_engine_url TEXT NOT NULL DEFAULT 'http://127.0.0.1:47820',
      central_server_url TEXT NOT NULL DEFAULT 'https://api.instabox.sh',
      detect_duplicates INTEGER NOT NULL DEFAULT 1,
      ffmpeg_enabled INTEGER NOT NULL DEFAULT 1,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS devices (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      platform TEXT NOT NULL CHECK (platform IN ('windows', 'android', 'web')),
      token_hash TEXT NOT NULL UNIQUE,
      token_prefix TEXT NOT NULL,
      engine_version TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'offline',
      last_seen_at TEXT NOT NULL,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS download_jobs (
      id TEXT PRIMARY KEY,
      url TEXT NOT NULL,
      filename TEXT NOT NULL,
      destination_dir TEXT NOT NULL,
      profile TEXT NOT NULL CHECK (profile IN ('max_speed', 'balanced')),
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
      device_id TEXT,
      execution_target TEXT NOT NULL DEFAULT 'device_queue',
      error_message TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      completed_at TEXT,
      FOREIGN KEY (device_id) REFERENCES devices(id) ON DELETE SET NULL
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

    CREATE INDEX IF NOT EXISTS idx_jobs_status ON download_jobs(status);
    CREATE INDEX IF NOT EXISTS idx_jobs_queue ON download_jobs(queue_position);
    CREATE INDEX IF NOT EXISTS idx_history_recorded ON download_history(recorded_at DESC);
  `);

  const now = new Date().toISOString();
  const settingsRow = db.prepare('SELECT id FROM app_settings WHERE id = 1').get();
  if (!settingsRow) {
    db.prepare(`
      INSERT INTO app_settings (id, updated_at) VALUES (1, ?)
    `).run(now);
  }

  const deviceCount = db.prepare('SELECT COUNT(*) as cnt FROM devices').get() as { cnt: number };
  if (deviceCount.cnt === 0) {
    const rawWebToken = crypto.randomBytes(24).toString('hex');
    const hash = crypto.createHash('sha256').update(rawWebToken).digest('hex');
    db.prepare(`
      INSERT INTO devices (id, name, platform, token_hash, token_prefix, engine_version, status, last_seen_at, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      'dev-web-console',
      'Web Control Plane (Browser)',
      'web',
      hash,
      'tf_web_local',
      '1.0.0',
      'connected',
      now,
      now
    );
  }
}

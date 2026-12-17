import Database from 'better-sqlite3';
import fs from 'fs';
import path from 'path';
import crypto from 'crypto';

const DB_PATH = path.resolve(process.env.TURBOFETCH_DB_PATH || './data/turbofetch.db');
fs.mkdirSync(path.dirname(DB_PATH), { recursive: true });

export const db = new Database(DB_PATH);
db.pragma('journal_mode = WAL');
db.pragma('foreign_keys = ON');

function ensureColumn(table: string, column: string, definition: string): void {
  const cols = db.prepare(`PRAGMA table_info(${table})`).all() as Array<{ name: string }>;
  if (!cols.some((c) => c.name === column)) {
    db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${definition}`);
  }
}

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
      chunk_mode TEXT NOT NULL DEFAULT 'automatic',
      manual_chunk_count INTEGER NOT NULL DEFAULT 8,
      chunk_size_mode TEXT NOT NULL DEFAULT 'automatic',
      manual_chunk_size_kb INTEGER NOT NULL DEFAULT 1024,
      connection_timeout_seconds INTEGER NOT NULL DEFAULT 15,
      auto_adjust_connections INTEGER NOT NULL DEFAULT 1,
      theme_mode TEXT NOT NULL DEFAULT 'light',
      creator_name TEXT NOT NULL DEFAULT 'Shajith',
      creator_github_url TEXT NOT NULL DEFAULT '',
      clipboard_watch_enabled INTEGER NOT NULL DEFAULT 0,
      browser_capture_enabled INTEGER NOT NULL DEFAULT 0,
      max_queued_downloads INTEGER NOT NULL DEFAULT 200,
      default_priority TEXT NOT NULL DEFAULT 'normal',
      auto_start_queue INTEGER NOT NULL DEFAULT 1,
      queue_paused INTEGER NOT NULL DEFAULT 0,
      max_total_connections INTEGER NOT NULL DEFAULT 64,
      schedule_pause_outside_window INTEGER NOT NULL DEFAULT 1,
      bandwidth_allocation_mode TEXT NOT NULL DEFAULT 'priority',
      bandwidth_schedules_json TEXT NOT NULL DEFAULT '[]',
      android_wifi_only INTEGER NOT NULL DEFAULT 0,
      android_allow_mobile_data INTEGER NOT NULL DEFAULT 1,
      android_pause_on_metered INTEGER NOT NULL DEFAULT 0,
      android_background_execution INTEGER NOT NULL DEFAULT 1,
      auto_organize_enabled INTEGER NOT NULL DEFAULT 1,
      organization_naming_pattern TEXT NOT NULL DEFAULT '{filename}',
      duplicate_policy TEXT NOT NULL DEFAULT 'rename',
      category_folders_json TEXT NOT NULL DEFAULT '{"Documents":"Documents","Images":"Images","Videos":"Videos","Audio":"Audio","Software":"Software","Archives":"Archives","Other":"Other"}',
      organization_rules_json TEXT NOT NULL DEFAULT '[]',
      sync_device_paths INTEGER NOT NULL DEFAULT 0,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS operator_auth (
      id INTEGER PRIMARY KEY CHECK (id = 1),
      operator_email TEXT,
      passcode_hash TEXT NOT NULL,
      token_version INTEGER NOT NULL DEFAULT 1,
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
      queue_position INTEGER NOT NULL DEFAULT 0,
      scheduled_for TEXT,
      device_id TEXT,
      execution_target TEXT NOT NULL DEFAULT 'device_queue',
      error_message TEXT,
      priority TEXT NOT NULL DEFAULT 'normal',
      source TEXT NOT NULL DEFAULT 'manual',
      category TEXT,
      organized_path TEXT,
      original_path TEXT,
      duplicate_status TEXT NOT NULL DEFAULT 'none',
      duplicate_action TEXT NOT NULL DEFAULT 'ask',
      started_at TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      completed_at TEXT,
      FOREIGN KEY (device_id) REFERENCES devices(id) ON DELETE SET NULL
    );

    CREATE TABLE IF NOT EXISTS download_chunks (
      job_id TEXT NOT NULL,
      chunk_index INTEGER NOT NULL,
      chunk_id TEXT NOT NULL DEFAULT '',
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
      PRIMARY KEY (job_id, chunk_index),
      FOREIGN KEY (job_id) REFERENCES download_jobs(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS download_events (
      id TEXT PRIMARY KEY,
      job_id TEXT NOT NULL,
      event_type TEXT NOT NULL,
      http_status INTEGER,
      message TEXT NOT NULL,
      created_at TEXT NOT NULL,
      FOREIGN KEY (job_id) REFERENCES download_jobs(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS download_speed_samples (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      job_id TEXT NOT NULL,
      speed_bps INTEGER NOT NULL,
      downloaded_bytes INTEGER NOT NULL,
      active_connections INTEGER NOT NULL,
      recorded_at TEXT NOT NULL,
      FOREIGN KEY (job_id) REFERENCES download_jobs(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS download_history (
      id TEXT PRIMARY KEY,
      job_id TEXT NOT NULL,
      filename TEXT NOT NULL,
      url TEXT NOT NULL,
      destination_dir TEXT NOT NULL DEFAULT '~/Downloads/TurboFetch',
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
      category TEXT NOT NULL,
      original_path TEXT NOT NULL,
      organized_path TEXT NOT NULL,
      matched_rule TEXT,
      duplicate_action TEXT,
      undone INTEGER NOT NULL DEFAULT 0,
      moved_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS bandwidth_telemetry (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      total_speed_bps INTEGER NOT NULL,
      active_downloads INTEGER NOT NULL,
      effective_limit_kbps INTEGER NOT NULL DEFAULT 0,
      active_rule TEXT,
      recorded_at TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_jobs_status ON download_jobs(status);
    CREATE INDEX IF NOT EXISTS idx_jobs_queue ON download_jobs(queue_position);
    CREATE INDEX IF NOT EXISTS idx_chunks_job ON download_chunks(job_id, chunk_index);
    CREATE INDEX IF NOT EXISTS idx_events_job ON download_events(job_id, created_at DESC);
    CREATE INDEX IF NOT EXISTS idx_samples_job ON download_speed_samples(job_id, id DESC);
    CREATE INDEX IF NOT EXISTS idx_history_recorded ON download_history(recorded_at DESC);
    CREATE INDEX IF NOT EXISTS idx_org_history_moved ON organization_history(moved_at DESC);
    CREATE INDEX IF NOT EXISTS idx_bw_telemetry_time ON bandwidth_telemetry(id DESC);
  `);

  // Migrate legacy download_chunks CHECK constraint if an earlier schema exists
  const chunksSchema = db
    .prepare("SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'download_chunks'")
    .get() as { sql?: string } | undefined;
  if (chunksSchema?.sql && chunksSchema.sql.includes("'invalidated'")) {
    db.exec(`
      CREATE TABLE download_chunks_v2 (
        job_id TEXT NOT NULL,
        chunk_index INTEGER NOT NULL,
        chunk_id TEXT NOT NULL DEFAULT '',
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
        PRIMARY KEY (job_id, chunk_index),
        FOREIGN KEY (job_id) REFERENCES download_jobs(id) ON DELETE CASCADE
      );
      INSERT INTO download_chunks_v2 (
        job_id, chunk_index, chunk_id, start_byte, end_byte, downloaded_bytes, status, updated_at
      )
      SELECT
        job_id,
        chunk_index,
        job_id || ':chunk_' || chunk_index,
        start_byte,
        end_byte,
        downloaded_bytes,
        CASE LOWER(status)
          WHEN 'active' THEN 'DOWNLOADING'
          WHEN 'completed' THEN 'COMPLETED'
          WHEN 'invalidated' THEN 'FAILED'
          ELSE 'PENDING'
        END,
        updated_at
      FROM download_chunks;
      DROP TABLE download_chunks;
      ALTER TABLE download_chunks_v2 RENAME TO download_chunks;
      CREATE INDEX IF NOT EXISTS idx_chunks_job ON download_chunks(job_id, chunk_index);
    `);
  }

  // Safe idempotent column migrations for existing DBs
  ensureColumn('app_settings', 'chunk_mode', "TEXT NOT NULL DEFAULT 'automatic'");
  ensureColumn('app_settings', 'manual_chunk_count', 'INTEGER NOT NULL DEFAULT 8');
  ensureColumn('app_settings', 'chunk_size_mode', "TEXT NOT NULL DEFAULT 'automatic'");
  ensureColumn('app_settings', 'manual_chunk_size_kb', 'INTEGER NOT NULL DEFAULT 1024');
  ensureColumn('app_settings', 'connection_timeout_seconds', 'INTEGER NOT NULL DEFAULT 15');
  ensureColumn('app_settings', 'auto_adjust_connections', 'INTEGER NOT NULL DEFAULT 1');
  ensureColumn('app_settings', 'theme_mode', "TEXT NOT NULL DEFAULT 'light'");
  ensureColumn('app_settings', 'creator_name', "TEXT NOT NULL DEFAULT 'Shajith'");
  ensureColumn('app_settings', 'creator_github_url', "TEXT NOT NULL DEFAULT ''");
  ensureColumn('app_settings', 'clipboard_watch_enabled', 'INTEGER NOT NULL DEFAULT 0');
  ensureColumn('app_settings', 'browser_capture_enabled', 'INTEGER NOT NULL DEFAULT 0');
  ensureColumn('app_settings', 'max_queued_downloads', 'INTEGER NOT NULL DEFAULT 200');
  ensureColumn('app_settings', 'default_priority', "TEXT NOT NULL DEFAULT 'normal'");
  ensureColumn('app_settings', 'auto_start_queue', 'INTEGER NOT NULL DEFAULT 1');
  ensureColumn('app_settings', 'queue_paused', 'INTEGER NOT NULL DEFAULT 0');
  ensureColumn('app_settings', 'max_total_connections', 'INTEGER NOT NULL DEFAULT 64');
  ensureColumn('app_settings', 'schedule_pause_outside_window', 'INTEGER NOT NULL DEFAULT 1');
  ensureColumn('app_settings', 'bandwidth_allocation_mode', "TEXT NOT NULL DEFAULT 'priority'");
  ensureColumn('app_settings', 'bandwidth_schedules_json', "TEXT NOT NULL DEFAULT '[]'");
  ensureColumn('app_settings', 'android_wifi_only', 'INTEGER NOT NULL DEFAULT 0');
  ensureColumn('app_settings', 'android_allow_mobile_data', 'INTEGER NOT NULL DEFAULT 1');
  ensureColumn('app_settings', 'android_pause_on_metered', 'INTEGER NOT NULL DEFAULT 0');
  ensureColumn('app_settings', 'android_background_execution', 'INTEGER NOT NULL DEFAULT 1');
  ensureColumn('app_settings', 'auto_organize_enabled', 'INTEGER NOT NULL DEFAULT 1');
  ensureColumn('app_settings', 'organization_naming_pattern', "TEXT NOT NULL DEFAULT '{filename}'");
  ensureColumn('app_settings', 'duplicate_policy', "TEXT NOT NULL DEFAULT 'rename'");
  ensureColumn(
    'app_settings',
    'category_folders_json',
    `TEXT NOT NULL DEFAULT '{"Documents":"Documents","Images":"Images","Videos":"Videos","Audio":"Audio","Software":"Software","Archives":"Archives","Other":"Other"}'`
  );
  ensureColumn('app_settings', 'organization_rules_json', "TEXT NOT NULL DEFAULT '[]'");
  ensureColumn('app_settings', 'sync_device_paths', 'INTEGER NOT NULL DEFAULT 0');

  ensureColumn('download_jobs', 'chunk_mode', "TEXT NOT NULL DEFAULT 'automatic'");
  ensureColumn('download_jobs', 'requested_chunks', 'INTEGER NOT NULL DEFAULT 8');
  ensureColumn('download_jobs', 'effective_chunks', 'INTEGER NOT NULL DEFAULT 8');
  ensureColumn('download_jobs', 'chunk_size_mode', "TEXT NOT NULL DEFAULT 'automatic'");
  ensureColumn('download_jobs', 'manual_chunk_size_kb', 'INTEGER NOT NULL DEFAULT 1024');
  ensureColumn('download_jobs', 'max_retries', 'INTEGER NOT NULL DEFAULT 5');
  ensureColumn('download_jobs', 'connection_timeout_seconds', 'INTEGER NOT NULL DEFAULT 15');
  ensureColumn('download_jobs', 'speed_limit_kbps', 'INTEGER NOT NULL DEFAULT 0');
  ensureColumn('download_jobs', 'auto_adjust_connections', 'INTEGER NOT NULL DEFAULT 1');
  ensureColumn('download_jobs', 'constraint_notice', 'TEXT');
  ensureColumn('download_jobs', 'average_speed_bps', 'INTEGER NOT NULL DEFAULT 0');
  ensureColumn('download_jobs', 'peak_speed_bps', 'INTEGER NOT NULL DEFAULT 0');
  ensureColumn('download_jobs', 'active_elapsed_seconds', 'REAL NOT NULL DEFAULT 0');
  ensureColumn('download_jobs', 'wall_clock_seconds', 'REAL NOT NULL DEFAULT 0');
  ensureColumn('download_jobs', 'verification_duration_seconds', 'REAL NOT NULL DEFAULT 0');
  ensureColumn('download_jobs', 'http_status', 'INTEGER');
  ensureColumn('download_jobs', 'health_status', "TEXT NOT NULL DEFAULT 'healthy'");
  ensureColumn('download_jobs', 'verification_status', "TEXT NOT NULL DEFAULT 'pending'");
  ensureColumn('download_jobs', 'retry_count', 'INTEGER NOT NULL DEFAULT 0');
  ensureColumn('download_jobs', 'failure_count', 'INTEGER NOT NULL DEFAULT 0');
  ensureColumn('download_jobs', 'priority', "TEXT NOT NULL DEFAULT 'normal'");
  ensureColumn('download_jobs', 'source', "TEXT NOT NULL DEFAULT 'manual'");
  ensureColumn('download_jobs', 'category', 'TEXT');
  ensureColumn('download_jobs', 'organized_path', 'TEXT');
  ensureColumn('download_jobs', 'original_path', 'TEXT');
  ensureColumn('download_jobs', 'duplicate_status', "TEXT NOT NULL DEFAULT 'none'");
  ensureColumn('download_jobs', 'duplicate_action', "TEXT NOT NULL DEFAULT 'ask'");
  ensureColumn('download_jobs', 'started_at', 'TEXT');

  ensureColumn('download_chunks', 'chunk_id', "TEXT NOT NULL DEFAULT ''");
  ensureColumn('download_chunks', 'connection_id', 'TEXT');
  ensureColumn('download_chunks', 'http_status', 'INTEGER');
  ensureColumn('download_chunks', 'retry_count', 'INTEGER NOT NULL DEFAULT 0');
  ensureColumn('download_chunks', 'speed_bps', 'INTEGER NOT NULL DEFAULT 0');
  ensureColumn('download_chunks', 'last_error', 'TEXT');

  ensureColumn('download_history', 'destination_dir', "TEXT NOT NULL DEFAULT '~/Downloads/TurboFetch'");
  ensureColumn('download_history', 'peak_speed_bps', 'INTEGER NOT NULL DEFAULT 0');
  ensureColumn('download_history', 'wall_clock_seconds', 'INTEGER NOT NULL DEFAULT 0');
  ensureColumn('download_history', 'configured_connections', 'INTEGER NOT NULL DEFAULT 8');
  ensureColumn('download_history', 'actual_connections', 'INTEGER NOT NULL DEFAULT 1');
  ensureColumn('download_history', 'chunk_mode', "TEXT NOT NULL DEFAULT 'automatic'");
  ensureColumn('download_history', 'retry_count', 'INTEGER NOT NULL DEFAULT 0');
  ensureColumn('download_history', 'failure_count', 'INTEGER NOT NULL DEFAULT 0');
  ensureColumn('download_history', 'verification_status', "TEXT NOT NULL DEFAULT 'pending'");
  ensureColumn('download_history', 'started_at', 'TEXT');

  const now = new Date().toISOString();
  const settingsRow = db.prepare('SELECT id FROM app_settings WHERE id = 1').get();
  if (!settingsRow) {
    db.prepare('INSERT INTO app_settings (id, updated_at) VALUES (1, ?)').run(now);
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

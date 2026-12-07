import { Router } from 'express';
import crypto from 'crypto';
import { db } from './db.ts';
import {
  apiRateLimiter,
  hashToken,
  sanitizeDirectoryPath,
  sanitizeFilename,
  validateSafePublicUrl,
} from './security.ts';

export type WsBroadcaster = (event: string, payload: unknown) => void;

export function createApiRouter(broadcast: WsBroadcaster): Router {
  const router = Router();
  router.use(apiRateLimiter(180));

  router.get('/health', (_req, res) => {
    res.json({
      service: 'turbofetch-control-plane',
      status: 'operational',
      fileProxyEnabled: false,
      timestamp: new Date().toISOString(),
    });
  });

  router.get('/bootstrap', (_req, res) => {
    const settings = db.prepare('SELECT * FROM app_settings WHERE id = 1').get();
    const devices = db
      .prepare('SELECT id, name, platform, token_prefix, engine_version, status, last_seen_at, created_at FROM devices ORDER BY created_at ASC')
      .all();
    const jobs = db
      .prepare('SELECT * FROM download_jobs ORDER BY queue_position ASC, created_at DESC')
      .all();
    const history = db
      .prepare('SELECT * FROM download_history ORDER BY recorded_at DESC LIMIT 200')
      .all();

    res.json({ settings, devices, jobs, history });
  });

  // SSRF-guarded URL validation + optional metadata HEAD check (never downloads/proxies payload bytes)
  router.post('/inspect', async (req, res) => {
    const rawUrl = typeof req.body?.url === 'string' ? req.body.url : '';
    const check = await validateSafePublicUrl(rawUrl);
    if (!check.ok) {
      res.status(check.status).json({ error: check.reason, ssrfSafe: false });
      return;
    }

    const urlObj = check.url;
    const pathName = decodeURIComponent(urlObj.pathname.split('/').pop() || '');
    const inferredName = sanitizeFilename(pathName || 'download.bin');
    const lowerUrl = urlObj.href.toLowerCase();
    const mediaProtocol = lowerUrl.includes('.m3u8')
      ? 'hls'
      : lowerUrl.includes('.mpd')
        ? 'dash'
        : urlObj.protocol === 'https:'
          ? 'https'
          : 'http';

    const duplicate = db
      .prepare("SELECT id, filename, status FROM download_jobs WHERE url = ? AND status NOT IN ('cancelled', 'failed') LIMIT 1")
      .get(urlObj.href) as { id: string; filename: string; status: string } | undefined;

    res.json({
      ssrfSafe: true,
      validatedUrl: urlObj.href,
      suggestedFilename: inferredName,
      mediaProtocol,
      duplicateJob: duplicate || null,
      note: 'URL validated against SSRF policies. Actual range probing & byte transfer occur directly from the device engine.',
    });
  });

  router.get('/jobs', (_req, res) => {
    const jobs = db
      .prepare('SELECT * FROM download_jobs ORDER BY queue_position ASC, created_at DESC')
      .all();
    res.json({ jobs });
  });

  router.post('/jobs', async (req, res) => {
    const rawUrl = typeof req.body?.url === 'string' ? req.body.url : '';
    const check = await validateSafePublicUrl(rawUrl);
    if (!check.ok) {
      res.status(check.status).json({ error: check.reason });
      return;
    }

    const profile = req.body?.profile === 'balanced' ? 'balanced' : 'max_speed';
    const filename = sanitizeFilename(
      typeof req.body?.filename === 'string' && req.body.filename.trim()
        ? req.body.filename
        : check.url.pathname.split('/').pop() || 'download.bin'
    );
    const destinationDir = sanitizeDirectoryPath(
      typeof req.body?.destination_dir === 'string' ? req.body.destination_dir : '~/Downloads/TurboFetch'
    );
    const executionTarget =
      req.body?.execution_target === 'local_python_engine' || req.body?.execution_target === 'browser_single_stream'
        ? req.body.execution_target
        : 'device_queue';

    const deviceId = typeof req.body?.device_id === 'string' ? req.body.device_id : 'dev-web-console';
    const expectedSha256 =
      typeof req.body?.expected_sha256 === 'string' && /^[a-fA-F0-9]{64}$/.test(req.body.expected_sha256.trim())
        ? req.body.expected_sha256.trim().toLowerCase()
        : null;
    const scheduledFor = typeof req.body?.scheduled_for === 'string' && req.body.scheduled_for ? req.body.scheduled_for : null;

    const settings = db.prepare('SELECT detect_duplicates FROM app_settings WHERE id = 1').get() as { detect_duplicates: number };
    if (settings?.detect_duplicates && !req.body?.allow_duplicate) {
      const existing = db
        .prepare("SELECT id, filename, status FROM download_jobs WHERE url = ? AND status IN ('queued', 'downloading', 'paused') LIMIT 1")
        .get(check.url.href) as { id: string; filename: string; status: string } | undefined;
      if (existing) {
        res.status(409).json({
          error: `Duplicate download detected (${existing.filename} is currently ${existing.status}).`,
          duplicateJob: existing,
        });
        return;
      }
    }

    const maxPos = db.prepare('SELECT COALESCE(MAX(queue_position), 0) as maxPos FROM download_jobs').get() as { maxPos: number };
    const now = new Date().toISOString();
    const id = `job_${crypto.randomUUID().slice(0, 12)}`;
    const lowerHref = check.url.href.toLowerCase();
    const mediaProtocol = lowerHref.includes('.m3u8')
      ? 'hls'
      : lowerHref.includes('.mpd')
        ? 'dash'
        : check.url.protocol === 'https:'
          ? 'https'
          : 'http';

    const initialStatus = req.body?.status === 'downloading' ? 'downloading' : 'queued';

    db.prepare(`
      INSERT INTO download_jobs (
        id, url, filename, destination_dir, profile, status,
        total_bytes, downloaded_bytes, speed_bps, active_connections,
        supports_ranges, media_protocol, queue_position, scheduled_for,
        device_id, execution_target, expected_sha256, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      id,
      check.url.href,
      filename,
      destinationDir,
      profile,
      initialStatus,
      typeof req.body?.total_bytes === 'number' ? req.body.total_bytes : null,
      0,
      0,
      0,
      0,
      mediaProtocol,
      maxPos.maxPos + 1,
      scheduledFor,
      deviceId,
      executionTarget,
      expectedSha256,
      now,
      now
    );

    const job = db.prepare('SELECT * FROM download_jobs WHERE id = ?').get(id);
    broadcast('job.created', job);
    res.status(201).json({ job });
  });

  router.patch('/jobs/:id', (req, res) => {
    const existing = db.prepare('SELECT * FROM download_jobs WHERE id = ?').get(req.params.id) as Record<string, unknown> | undefined;
    if (!existing) {
      res.status(404).json({ error: 'Download job not found' });
      return;
    }

    const allowedStatuses = new Set(['queued', 'probing', 'downloading', 'paused', 'verifying', 'completed', 'failed', 'cancelled']);
    const nextStatus = typeof req.body?.status === 'string' && allowedStatuses.has(req.body.status)
      ? req.body.status
      : (existing.status as string);
    const downloadedBytes = typeof req.body?.downloaded_bytes === 'number' && req.body.downloaded_bytes >= 0
      ? Math.floor(req.body.downloaded_bytes)
      : (existing.downloaded_bytes as number);
    const totalBytes = typeof req.body?.total_bytes === 'number' && req.body.total_bytes >= 0
      ? Math.floor(req.body.total_bytes)
      : (existing.total_bytes as number | null);
    const speedBps = typeof req.body?.speed_bps === 'number' && req.body.speed_bps >= 0
      ? Math.floor(req.body.speed_bps)
      : (existing.speed_bps as number);
    const activeConns = typeof req.body?.active_connections === 'number' && req.body.active_connections >= 0
      ? Math.floor(req.body.active_connections)
      : (existing.active_connections as number);
    const actualSha256 = typeof req.body?.actual_sha256 === 'string' ? req.body.actual_sha256 : (existing.actual_sha256 as string | null);
    const errorMessage = typeof req.body?.error_message === 'string' ? req.body.error_message : (existing.error_message as string | null);
    const supportsRanges = typeof req.body?.supports_ranges === 'boolean' ? (req.body.supports_ranges ? 1 : 0) : (existing.supports_ranges as number);

    const now = new Date().toISOString();
    const completedAt = nextStatus === 'completed' ? now : (existing.completed_at as string | null);

    db.prepare(`
      UPDATE download_jobs
      SET status = ?, downloaded_bytes = ?, total_bytes = ?, speed_bps = ?,
          active_connections = ?, supports_ranges = ?, actual_sha256 = ?,
          error_message = ?, updated_at = ?, completed_at = ?
      WHERE id = ?
    `).run(
      nextStatus,
      downloadedBytes,
      totalBytes,
      speedBps,
      activeConns,
      supportsRanges,
      actualSha256,
      errorMessage,
      now,
      completedAt,
      req.params.id
    );

    if (nextStatus === 'completed' || nextStatus === 'failed' || nextStatus === 'cancelled') {
      const alreadyLogged = db.prepare('SELECT id FROM download_history WHERE job_id = ?').get(req.params.id);
      if (!alreadyLogged) {
        const device = db.prepare('SELECT name FROM devices WHERE id = ?').get(existing.device_id) as { name: string } | undefined;
        const createdMs = Date.parse(existing.created_at as string);
        const durationSec = Number.isFinite(createdMs) ? Math.max(1, Math.round((Date.now() - createdMs) / 1000)) : 1;
        db.prepare(`
          INSERT INTO download_history (
            id, job_id, filename, url, profile, final_status,
            total_bytes, avg_speed_bps, duration_seconds, sha256, device_name, recorded_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        `).run(
          `hist_${crypto.randomUUID().slice(0, 10)}`,
          req.params.id,
          existing.filename,
          existing.url,
          existing.profile,
          nextStatus,
          totalBytes || downloadedBytes,
          durationSec > 0 ? Math.round(downloadedBytes / durationSec) : 0,
          durationSec,
          actualSha256,
          device?.name || 'Web Control Plane',
          now
        );
      }
    }

    const updated = db.prepare('SELECT * FROM download_jobs WHERE id = ?').get(req.params.id);
    broadcast('job.updated', updated);
    res.json({ job: updated });
  });

  router.post('/jobs/:id/action', (req, res) => {
    const job = db.prepare('SELECT * FROM download_jobs WHERE id = ?').get(req.params.id) as Record<string, unknown> | undefined;
    if (!job) {
      res.status(404).json({ error: 'Job not found' });
      return;
    }

    const action = req.body?.action;
    const now = new Date().toISOString();

    if (action === 'pause') {
      db.prepare("UPDATE download_jobs SET status = 'paused', speed_bps = 0, active_connections = 0, updated_at = ? WHERE id = ?").run(now, req.params.id);
    } else if (action === 'resume') {
      db.prepare("UPDATE download_jobs SET status = 'queued', error_message = NULL, updated_at = ? WHERE id = ?").run(now, req.params.id);
    } else if (action === 'cancel') {
      db.prepare("UPDATE download_jobs SET status = 'cancelled', speed_bps = 0, active_connections = 0, updated_at = ? WHERE id = ?").run(now, req.params.id);
    } else if (action === 'retry') {
      db.prepare("UPDATE download_jobs SET status = 'queued', error_message = NULL, speed_bps = 0, updated_at = ? WHERE id = ?").run(now, req.params.id);
    } else if (action === 'move_up' || action === 'move_down') {
      const currentPos = job.queue_position as number;
      const neighbor = db
        .prepare(
          action === 'move_up'
            ? 'SELECT id, queue_position FROM download_jobs WHERE queue_position < ? ORDER BY queue_position DESC LIMIT 1'
            : 'SELECT id, queue_position FROM download_jobs WHERE queue_position > ? ORDER BY queue_position ASC LIMIT 1'
        )
        .get(currentPos) as { id: string; queue_position: number } | undefined;
      if (neighbor) {
        const tx = db.transaction(() => {
          db.prepare('UPDATE download_jobs SET queue_position = ? WHERE id = ?').run(neighbor.queue_position, req.params.id);
          db.prepare('UPDATE download_jobs SET queue_position = ? WHERE id = ?').run(currentPos, neighbor.id);
        });
        tx();
      }
    } else {
      res.status(400).json({ error: 'Unsupported job action' });
      return;
    }

    const updated = db.prepare('SELECT * FROM download_jobs WHERE id = ?').get(req.params.id);
    broadcast('job.updated', updated);
    res.json({ job: updated });
  });

  router.delete('/jobs/:id', (req, res) => {
    const info = db.prepare('DELETE FROM download_jobs WHERE id = ?').run(req.params.id);
    if (info.changes === 0) {
      res.status(404).json({ error: 'Job not found' });
      return;
    }
    broadcast('job.deleted', { id: req.params.id });
    res.json({ deleted: true, id: req.params.id });
  });

  router.get('/history', (_req, res) => {
    const history = db.prepare('SELECT * FROM download_history ORDER BY recorded_at DESC LIMIT 200').all();
    res.json({ history });
  });

  router.delete('/history', (_req, res) => {
    db.prepare('DELETE FROM download_history').run();
    broadcast('history.cleared', {});
    res.json({ cleared: true });
  });

  router.get('/devices', (_req, res) => {
    const devices = db
      .prepare('SELECT id, name, platform, token_prefix, engine_version, status, last_seen_at, created_at FROM devices ORDER BY created_at ASC')
      .all();
    res.json({ devices });
  });

  router.post('/devices', (req, res) => {
    const name = typeof req.body?.name === 'string' ? req.body.name.trim().slice(0, 120) : '';
    const platform = req.body?.platform;
    if (name.length < 2 || !['windows', 'android', 'web'].includes(platform)) {
      res.status(400).json({ error: 'Valid device name and platform (windows, android, web) are required' });
      return;
    }

    const rawToken = `tf_${platform}_${crypto.randomBytes(24).toString('hex')}`;
    const tokenHash = hashToken(rawToken);
    const id = `dev_${crypto.randomUUID().slice(0, 10)}`;
    const now = new Date().toISOString();

    db.prepare(`
      INSERT INTO devices (id, name, platform, token_hash, token_prefix, engine_version, status, last_seen_at, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      id,
      name,
      platform,
      tokenHash,
      rawToken.slice(0, 14),
      typeof req.body?.engine_version === 'string' ? req.body.engine_version.slice(0, 32) : '1.0.0',
      'paired',
      now,
      now
    );

    const device = db
      .prepare('SELECT id, name, platform, token_prefix, engine_version, status, last_seen_at, created_at FROM devices WHERE id = ?')
      .get(id);
    broadcast('device.registered', device);
    res.status(201).json({ device, issuedTokenOnce: rawToken });
  });

  router.delete('/devices/:id', (req, res) => {
    if (req.params.id === 'dev-web-console') {
      res.status(400).json({ error: 'Cannot remove primary Web Control Plane device' });
      return;
    }
    const info = db.prepare('DELETE FROM devices WHERE id = ?').run(req.params.id);
    if (info.changes === 0) {
      res.status(404).json({ error: 'Device not found' });
      return;
    }
    broadcast('device.deleted', { id: req.params.id });
    res.json({ deleted: true });
  });

  router.get('/settings', (_req, res) => {
    const settings = db.prepare('SELECT * FROM app_settings WHERE id = 1').get();
    res.json({ settings });
  });

  router.patch('/settings', (req, res) => {
    const current = db.prepare('SELECT * FROM app_settings WHERE id = 1').get() as Record<string, unknown>;
    const next = {
      default_profile: req.body?.default_profile === 'balanced' ? 'balanced' : (req.body?.default_profile === 'max_speed' ? 'max_speed' : current.default_profile),
      default_download_dir: typeof req.body?.default_download_dir === 'string' ? sanitizeDirectoryPath(req.body.default_download_dir) : current.default_download_dir,
      max_concurrent_downloads: typeof req.body?.max_concurrent_downloads === 'number'
        ? Math.min(12, Math.max(1, Math.floor(req.body.max_concurrent_downloads)))
        : current.max_concurrent_downloads,
      speed_limit_kbps: typeof req.body?.speed_limit_kbps === 'number'
        ? Math.max(0, Math.floor(req.body.speed_limit_kbps))
        : current.speed_limit_kbps,
      auto_retry: typeof req.body?.auto_retry === 'boolean' ? (req.body.auto_retry ? 1 : 0) : current.auto_retry,
      max_retries: typeof req.body?.max_retries === 'number'
        ? Math.min(20, Math.max(0, Math.floor(req.body.max_retries)))
        : current.max_retries,
      retry_delay_seconds: typeof req.body?.retry_delay_seconds === 'number'
        ? Math.min(120, Math.max(1, Math.floor(req.body.retry_delay_seconds)))
        : current.retry_delay_seconds,
      verify_sha256: typeof req.body?.verify_sha256 === 'boolean' ? (req.body.verify_sha256 ? 1 : 0) : current.verify_sha256,
      schedule_enabled: typeof req.body?.schedule_enabled === 'boolean' ? (req.body.schedule_enabled ? 1 : 0) : current.schedule_enabled,
      schedule_start_hhmm: typeof req.body?.schedule_start_hhmm === 'string' ? req.body.schedule_start_hhmm.slice(0, 5) : current.schedule_start_hhmm,
      schedule_end_hhmm: typeof req.body?.schedule_end_hhmm === 'string' ? req.body.schedule_end_hhmm.slice(0, 5) : current.schedule_end_hhmm,
      local_engine_url: typeof req.body?.local_engine_url === 'string' ? req.body.local_engine_url.slice(0, 120) : current.local_engine_url,
      central_server_url: typeof req.body?.central_server_url === 'string' ? req.body.central_server_url.slice(0, 160) : current.central_server_url,
      detect_duplicates: typeof req.body?.detect_duplicates === 'boolean' ? (req.body.detect_duplicates ? 1 : 0) : current.detect_duplicates,
      ffmpeg_enabled: typeof req.body?.ffmpeg_enabled === 'boolean' ? (req.body.ffmpeg_enabled ? 1 : 0) : current.ffmpeg_enabled,
      updated_at: new Date().toISOString(),
    };

    db.prepare(`
      UPDATE app_settings SET
        default_profile = @default_profile,
        default_download_dir = @default_download_dir,
        max_concurrent_downloads = @max_concurrent_downloads,
        speed_limit_kbps = @speed_limit_kbps,
        auto_retry = @auto_retry,
        max_retries = @max_retries,
        retry_delay_seconds = @retry_delay_seconds,
        verify_sha256 = @verify_sha256,
        schedule_enabled = @schedule_enabled,
        schedule_start_hhmm = @schedule_start_hhmm,
        schedule_end_hhmm = @schedule_end_hhmm,
        local_engine_url = @local_engine_url,
        central_server_url = @central_server_url,
        detect_duplicates = @detect_duplicates,
        ffmpeg_enabled = @ffmpeg_enabled,
        updated_at = @updated_at
      WHERE id = 1
    `).run(next);

    const updated = db.prepare('SELECT * FROM app_settings WHERE id = 1').get();
    broadcast('settings.updated', updated);
    res.json({ settings: updated });
  });

  router.get('/analytics', (_req, res) => {
    const totals = db.prepare(`
      SELECT
        COUNT(*) as total_jobs,
        SUM(CASE WHEN status = 'downloading' THEN 1 ELSE 0 END) as active_jobs,
        SUM(CASE WHEN status = 'queued' THEN 1 ELSE 0 END) as queued_jobs,
        SUM(CASE WHEN status = 'completed' THEN 1 ELSE 0 END) as completed_jobs,
        SUM(CASE WHEN status = 'failed' THEN 1 ELSE 0 END) as failed_jobs,
        COALESCE(SUM(downloaded_bytes), 0) as total_downloaded_bytes,
        COALESCE(SUM(CASE WHEN status = 'downloading' THEN speed_bps ELSE 0 END), 0) as aggregate_speed_bps
      FROM download_jobs
    `).get();

    const byProfile = db.prepare(`
      SELECT profile, COUNT(*) as count, COALESCE(SUM(downloaded_bytes), 0) as bytes
      FROM download_jobs
      GROUP BY profile
    `).all();

    const byProtocol = db.prepare(`
      SELECT media_protocol as protocol, COUNT(*) as count, COALESCE(SUM(downloaded_bytes), 0) as bytes
      FROM download_jobs
      GROUP BY media_protocol
    `).all();

    res.json({ totals, byProfile, byProtocol });
  });

  router.get('/openapi.json', (_req, res) => {
    res.json({
      openapi: '3.1.0',
      info: {
        title: 'TurboFetch Control Plane API',
        version: '1.0.0',
        description: 'Direct-to-device download orchestration API. Never acts as a file proxy.',
      },
      paths: {
        '/api/v1/health': { get: { summary: 'Service health check' } },
        '/api/v1/inspect': { post: { summary: 'SSRF-guarded URL validation & protocol detection' } },
        '/api/v1/jobs': { get: { summary: 'List download jobs' }, post: { summary: 'Register download job' } },
        '/api/v1/jobs/{id}': { patch: { summary: 'Sync transfer metrics & state' }, delete: { summary: 'Delete job' } },
        '/api/v1/jobs/{id}/action': { post: { summary: 'Pause, resume, retry, cancel, or reorder queue' } },
        '/api/v1/devices': { get: { summary: 'List paired devices' }, post: { summary: 'Register device & issue token' } },
        '/api/v1/settings': { get: { summary: 'Fetch user preferences' }, patch: { summary: 'Update engine & profile settings' } },
        '/api/v1/analytics': { get: { summary: 'Query aggregated transfer statistics' } },
      },
    });
  });

  return router;
}

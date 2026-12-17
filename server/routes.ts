import { Router } from 'express';
import crypto from 'crypto';
import { db } from './db.ts';
import {
  authenticateToken,
  canAccessJob,
  getOperatorAuthState,
  getPrincipal,
  issueOperatorSessionToken,
  requireAuth,
  requireOperator,
  revokeOperatorSessions,
  setupInitialOperatorPasscode,
  verifyOperatorPasscode,
} from './auth.ts';
import {
  apiRateLimiter,
  extractBearerFromHeader,
  hashToken,
  isValidCentralServerUrl,
  isValidGitHubUrl,
  isValidLocalEngineUrl,
  sanitizeDirectoryPath,
  sanitizeFilename,
  validateSafePublicUrl,
} from './security.ts';

export type WsBroadcaster = (event: string, payload: unknown) => void;
export type AuthRevokedHandler = (target: { role: 'operator' } | { role: 'device'; deviceId: string }) => void;

const VALID_CHUNK_STATUSES = new Set([
  'PENDING',
  'CONNECTING',
  'DOWNLOADING',
  'RETRYING',
  'PAUSED',
  'COMPLETED',
  'FAILED',
  'CANCELLED',
]);

function clampInt(val: unknown, min: number, max: number, fallback: number): number {
  if (typeof val !== 'number' || Number.isNaN(val)) return fallback;
  return Math.min(max, Math.max(min, Math.floor(val)));
}

function getChunksGroupedByJob(): Record<string, unknown[]> {
  const rows = db
    .prepare('SELECT * FROM download_chunks ORDER BY job_id ASC, chunk_index ASC')
    .all() as Array<{ job_id: string }>;
  const map: Record<string, unknown[]> = {};
  for (const row of rows) {
    if (!map[row.job_id]) map[row.job_id] = [];
    map[row.job_id].push(row);
  }
  return map;
}

function getEventsGroupedByJob(): Record<string, unknown[]> {
  const rows = db
    .prepare('SELECT * FROM download_events ORDER BY created_at DESC LIMIT 400')
    .all() as Array<{ job_id: string }>;
  const map: Record<string, unknown[]> = {};
  for (const row of rows) {
    if (!map[row.job_id]) map[row.job_id] = [];
    if (map[row.job_id].length < 25) map[row.job_id].push(row);
  }
  return map;
}

function getSpeedSamplesGroupedByJob(): Record<string, unknown[]> {
  const rows = db
    .prepare('SELECT * FROM download_speed_samples ORDER BY id DESC LIMIT 1000')
    .all() as Array<{ job_id: string }>;
  const map: Record<string, unknown[]> = {};
  for (const row of rows) {
    if (!map[row.job_id]) map[row.job_id] = [];
    if (map[row.job_id].length < 40) map[row.job_id].push(row);
  }
  for (const key of Object.keys(map)) {
    map[key].reverse();
  }
  return map;
}

function recordJobEvent(jobId: string, eventType: string, message: string, httpStatus?: number | null): void {
  db.prepare(`
    INSERT INTO download_events (id, job_id, event_type, http_status, message, created_at)
    VALUES (?, ?, ?, ?, ?, ?)
  `).run(
    `evt_${crypto.randomUUID().slice(0, 10)}`,
    jobId,
    eventType,
    httpStatus ?? null,
    message.slice(0, 400),
    new Date().toISOString()
  );
}

export function createApiRouter(
  broadcast: WsBroadcaster,
  onAuthRevoked?: AuthRevokedHandler
): Router {
  const router = Router();
  router.use(apiRateLimiter(240));

  router.get('/health', (_req, res) => {
    res.json({
      service: 'turbofetch-control-plane',
      status: 'operational',
      fileProxyEnabled: false,
      timestamp: new Date().toISOString(),
    });
  });

  router.get('/auth/status', (req, res) => {
    const state = getOperatorAuthState();
    const token = extractBearerFromHeader(req.headers.authorization);
    const principal = authenticateToken(token);
    res.json({
      initialized: state.initialized,
      mode: state.mode,
      authenticated: Boolean(principal),
      role: principal?.role ?? null,
      deviceId: principal?.deviceId ?? null,
    });
  });

  const authRateLimit = apiRateLimiter(20);

  router.post('/auth/setup', authRateLimit, (req, res) => {
    const passcode = typeof req.body?.passcode === 'string' ? req.body.passcode : '';
    const email = typeof req.body?.email === 'string' ? req.body.email : null;
    const result = setupInitialOperatorPasscode(passcode, email);
    if (!result.ok) {
      res.status(result.status).json({ error: result.error });
      return;
    }
    res.status(201).json({
      token: result.token,
      role: 'operator',
      mode: result.mode,
      expiresInSeconds: 12 * 3600,
    });
  });

  router.post('/auth/login', authRateLimit, (req, res) => {
    const state = getOperatorAuthState();
    if (!state.initialized) {
      res.status(409).json({
        error: 'Control plane operator passcode has not been configured yet. Complete initial setup first.',
      });
      return;
    }
    const passcode = typeof req.body?.passcode === 'string' ? req.body.passcode : '';
    if (!verifyOperatorPasscode(passcode)) {
      res.status(401).json({ error: 'Invalid operator passcode.' });
      return;
    }
    res.json({
      token: issueOperatorSessionToken(),
      role: 'operator',
      mode: state.mode,
      expiresInSeconds: 12 * 3600,
    });
  });

  router.use(requireAuth);

  router.post('/auth/logout', requireOperator, (_req, res) => {
    revokeOperatorSessions();
    onAuthRevoked?.({ role: 'operator' });
    res.json({ loggedOut: true });
  });

  router.get('/bootstrap', requireOperator, (_req, res) => {
    const settings = db.prepare('SELECT * FROM app_settings WHERE id = 1').get();
    const devices = db
      .prepare('SELECT id, name, platform, token_prefix, engine_version, status, last_seen_at, created_at FROM devices ORDER BY created_at ASC')
      .all();
    const jobs = db
      .prepare(`
        SELECT * FROM download_jobs
        ORDER BY queue_position ASC,
          CASE priority WHEN 'high' THEN 0 WHEN 'normal' THEN 1 ELSE 2 END ASC,
          created_at DESC
      `)
      .all();
    const chunksByJob = getChunksGroupedByJob();
    const eventsByJob = getEventsGroupedByJob();
    const samplesByJob = getSpeedSamplesGroupedByJob();
    const history = db
      .prepare('SELECT * FROM download_history ORDER BY recorded_at DESC LIMIT 200')
      .all();
    const organizationHistory = db
      .prepare('SELECT * FROM organization_history ORDER BY moved_at DESC LIMIT 100')
      .all();
    const bandwidthHistory = db
      .prepare('SELECT * FROM bandwidth_telemetry ORDER BY id DESC LIMIT 120')
      .all()
      .reverse();

    res.json({
      settings,
      devices,
      jobs,
      chunksByJob,
      eventsByJob,
      samplesByJob,
      history,
      organizationHistory,
      bandwidthHistory,
    });
  });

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

  router.get('/jobs', (req, res) => {
    const principal = getPrincipal(req);
    const isDevice = principal?.role === 'device';
    const jobs = (
      isDevice
        ? db
            .prepare(`
              SELECT * FROM download_jobs
              WHERE device_id = ?
              ORDER BY queue_position ASC,
                CASE priority WHEN 'high' THEN 0 WHEN 'normal' THEN 1 ELSE 2 END ASC,
                created_at DESC
            `)
            .all(principal.deviceId)
        : db
            .prepare(`
              SELECT * FROM download_jobs
              ORDER BY queue_position ASC,
                CASE priority WHEN 'high' THEN 0 WHEN 'normal' THEN 1 ELSE 2 END ASC,
                created_at DESC
            `)
            .all()
    ) as Array<{ id: string }>;

    const allChunks = getChunksGroupedByJob();
    const allEvents = getEventsGroupedByJob();
    const allSamples = getSpeedSamplesGroupedByJob();

    if (!isDevice) {
      res.json({
        jobs,
        chunksByJob: allChunks,
        eventsByJob: allEvents,
        samplesByJob: allSamples,
      });
      return;
    }

    const allowedIds = new Set(jobs.map((j) => j.id));
    const filterByJobId = (map: Record<string, unknown[]>): Record<string, unknown[]> => {
      const out: Record<string, unknown[]> = {};
      for (const jobId of allowedIds) {
        if (map[jobId]) out[jobId] = map[jobId];
      }
      return out;
    };

    res.json({
      jobs,
      chunksByJob: filterByJobId(allChunks),
      eventsByJob: filterByJobId(allEvents),
      samplesByJob: filterByJobId(allSamples),
    });
  });

  router.post('/jobs', async (req, res) => {
    const rawUrl = typeof req.body?.url === 'string' ? req.body.url : '';
    const check = await validateSafePublicUrl(rawUrl);
    if (!check.ok) {
      res.status(check.status).json({ error: check.reason });
      return;
    }

    const settings = db.prepare('SELECT * FROM app_settings WHERE id = 1').get() as Record<string, unknown>;

    const profile = req.body?.profile === 'balanced' ? 'balanced' : 'max_speed';
    const filename = sanitizeFilename(
      typeof req.body?.filename === 'string' && req.body.filename.trim()
        ? req.body.filename
        : check.url.pathname.split('/').pop() || 'download.bin'
    );
    const destinationDir = sanitizeDirectoryPath(
      typeof req.body?.destination_dir === 'string'
        ? req.body.destination_dir
        : String(settings.default_download_dir || '~/Downloads/TurboFetch')
    );
    const executionTarget =
      req.body?.execution_target === 'local_python_engine' || req.body?.execution_target === 'browser_single_stream'
        ? req.body.execution_target
        : 'device_queue';

    const chunkMode =
      req.body?.chunk_mode === 'manual'
        ? 'manual'
        : req.body?.chunk_mode === 'automatic'
          ? 'automatic'
          : String(settings.chunk_mode || 'automatic');

    const requestedChunks = clampInt(
      req.body?.requested_chunks,
      1,
      64,
      chunkMode === 'manual'
        ? Number(settings.manual_chunk_count || 8)
        : profile === 'max_speed'
          ? 8
          : 4
    );

    const effectiveChunks = executionTarget === 'browser_single_stream' ? 1 : requestedChunks;
    let constraintNotice: string | null = null;
    if (executionTarget === 'browser_single_stream' && requestedChunks > 1) {
      constraintNotice = `Requested ${requestedChunks} connections, but Browser Single-Stream fallback is limited to 1 connection. Connect Local Python Engine for ${requestedChunks}-connection Range transfers.`;
    }

    const chunkSizeMode =
      req.body?.chunk_size_mode === 'manual'
        ? 'manual'
        : req.body?.chunk_size_mode === 'automatic'
          ? 'automatic'
          : String(settings.chunk_size_mode || 'automatic');

    const manualChunkSizeKb = clampInt(
      req.body?.manual_chunk_size_kb,
      64,
      65536,
      Number(settings.manual_chunk_size_kb || 1024)
    );
    const maxRetries = clampInt(req.body?.max_retries, 0, 20, Number(settings.max_retries || 5));
    const timeoutSec = clampInt(
      req.body?.connection_timeout_seconds,
      5,
      120,
      Number(settings.connection_timeout_seconds || 15)
    );
    const speedLimitKbps = clampInt(
      req.body?.speed_limit_kbps,
      0,
      10_000_000,
      Number(settings.speed_limit_kbps || 0)
    );
    const autoAdjust =
      typeof req.body?.auto_adjust_connections === 'boolean'
        ? req.body.auto_adjust_connections
          ? 1
          : 0
        : Number(settings.auto_adjust_connections ?? 1);

    const principal = getPrincipal(req);
    let deviceId = 'dev-web-console';
    if (principal?.role === 'device' && principal.deviceId) {
      deviceId = principal.deviceId;
    } else {
      const requestedDeviceId =
        typeof req.body?.device_id === 'string' && req.body.device_id.trim()
          ? req.body.device_id.trim()
          : 'dev-web-console';
      const existingDevice = db
        .prepare('SELECT id FROM devices WHERE id = ?')
        .get(requestedDeviceId) as { id: string } | undefined;
      deviceId = existingDevice ? existingDevice.id : 'dev-web-console';
    }
    const expectedSha256 =
      typeof req.body?.expected_sha256 === 'string' && /^[a-fA-F0-9]{64}$/.test(req.body.expected_sha256.trim())
        ? req.body.expected_sha256.trim().toLowerCase()
        : null;
    const rawSched = typeof req.body?.scheduled_for === 'string' ? req.body.scheduled_for.trim() : '';
    const scheduledFor = rawSched && !Number.isNaN(Date.parse(rawSched)) ? rawSched : null;

    const rawPriority = typeof req.body?.priority === 'string' ? req.body.priority.toLowerCase() : String(settings.default_priority || 'normal');
    const priority = ['high', 'normal', 'low'].includes(rawPriority) ? rawPriority : 'normal';
    const source = typeof req.body?.source === 'string' && req.body.source.trim() ? req.body.source.trim().slice(0, 40) : 'manual';
    const category =
      typeof req.body?.category === 'string' && ['Documents', 'Images', 'Videos', 'Audio', 'Software', 'Archives', 'Other'].includes(req.body.category)
        ? req.body.category
        : null;
    const rawDupAction = typeof req.body?.duplicate_action === 'string' ? req.body.duplicate_action.toLowerCase() : String(settings.duplicate_policy || 'ask');
    const duplicateAction = ['ask', 'skip', 'rename', 'replace', 'keep_both'].includes(rawDupAction) ? rawDupAction : 'ask';

    const maxQueued = clampInt(Number(settings.max_queued_downloads ?? 200), 1, 2000, 200);
    const queuedCountRow = db
      .prepare("SELECT COUNT(*) as cnt FROM download_jobs WHERE status IN ('queued', 'paused')")
      .get() as { cnt: number };
    if (queuedCountRow.cnt >= maxQueued) {
      res.status(409).json({
        error: `Queue capacity limit reached (${maxQueued} queued/paused downloads). Adjust Queue Capacity or clear old tasks.`,
      });
      return;
    }

    let duplicateStatus = 'none';
    if (settings?.detect_duplicates && !req.body?.allow_duplicate) {
      const existing = db
        .prepare("SELECT id, filename, status FROM download_jobs WHERE url = ? AND status IN ('queued', 'downloading', 'paused') LIMIT 1")
        .get(check.url.href) as { id: string; filename: string; status: string } | undefined;
      if (existing) {
        if (duplicateAction === 'skip') {
          res.status(409).json({
            error: `Duplicate download skipped (${existing.filename} is currently ${existing.status}).`,
            duplicateJob: existing,
          });
          return;
        }
        if (duplicateAction === 'ask') {
          res.status(409).json({
            error: `Duplicate download detected (${existing.filename} is currently ${existing.status}).`,
            duplicateJob: existing,
          });
          return;
        }
        duplicateStatus = 'resolved';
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
        chunk_mode, requested_chunks, effective_chunks, chunk_size_mode,
        manual_chunk_size_kb, max_retries, connection_timeout_seconds,
        speed_limit_kbps, auto_adjust_connections, constraint_notice,
        total_bytes, downloaded_bytes, speed_bps, active_connections,
        supports_ranges, media_protocol, queue_position, scheduled_for,
        device_id, execution_target, expected_sha256,
        priority, source, category, organized_path, original_path, duplicate_status, duplicate_action,
        started_at, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      id,
      check.url.href,
      filename,
      destinationDir,
      profile,
      initialStatus,
      chunkMode,
      requestedChunks,
      effectiveChunks,
      chunkSizeMode,
      manualChunkSizeKb,
      maxRetries,
      timeoutSec,
      speedLimitKbps,
      autoAdjust,
      constraintNotice,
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
      priority,
      source,
      category,
      null,
      null,
      duplicateStatus,
      duplicateAction,
      now,
      now,
      now
    );

    recordJobEvent(
      id,
      'job_created',
      `Registered [${priority.toUpperCase()} priority] with ${profile === 'max_speed' ? 'Maximum Speed' : 'Balanced'} profile (${chunkMode}, ${effectiveChunks} connections)`
    );

    const job = db.prepare('SELECT * FROM download_jobs WHERE id = ?').get(id);
    broadcast('job.created', job);
    res.status(201).json({ job });
  });

  router.patch('/jobs/:id/config', (req, res) => {
    const existing = db.prepare('SELECT * FROM download_jobs WHERE id = ?').get(req.params.id) as Record<string, unknown> | undefined;
    if (!existing) {
      res.status(404).json({ error: 'Download job not found' });
      return;
    }
    if (!canAccessJob(getPrincipal(req), existing.device_id)) {
      res.status(403).json({ error: 'Device token cannot modify another device job configuration.' });
      return;
    }

    const isActiveOrPaused = ['downloading', 'paused', 'probing', 'verifying'].includes(String(existing.status));
    const profile =
      req.body?.profile === 'balanced'
        ? 'balanced'
        : req.body?.profile === 'max_speed'
          ? 'max_speed'
          : String(existing.profile);
    const chunkMode =
      req.body?.chunk_mode === 'manual'
        ? 'manual'
        : req.body?.chunk_mode === 'automatic'
          ? 'automatic'
          : String(existing.chunk_mode);
    const requestedChunks = clampInt(req.body?.requested_chunks, 1, 64, Number(existing.requested_chunks || 8));
    const chunkSizeMode =
      req.body?.chunk_size_mode === 'manual'
        ? 'manual'
        : req.body?.chunk_size_mode === 'automatic'
          ? 'automatic'
          : String(existing.chunk_size_mode || 'automatic');
    const manualChunkSizeKb = clampInt(req.body?.manual_chunk_size_kb, 64, 65536, Number(existing.manual_chunk_size_kb || 1024));
    const maxRetries = clampInt(req.body?.max_retries, 0, 20, Number(existing.max_retries || 5));
    const timeoutSec = clampInt(req.body?.connection_timeout_seconds, 5, 120, Number(existing.connection_timeout_seconds || 15));
    const speedLimitKbps = clampInt(req.body?.speed_limit_kbps, 0, 10_000_000, Number(existing.speed_limit_kbps || 0));
    const autoAdjust =
      typeof req.body?.auto_adjust_connections === 'boolean'
        ? req.body.auto_adjust_connections
          ? 1
          : 0
        : Number(existing.auto_adjust_connections ?? 1);

    let effectiveChunks = requestedChunks;
    let constraintNotice: string | null = (existing.constraint_notice as string | null) || null;

    if (existing.execution_target === 'browser_single_stream' && requestedChunks > 1) {
      effectiveChunks = 1;
      constraintNotice = `Requested ${requestedChunks} connections, but Browser Single-Stream mode is limited to 1 connection.`;
    } else if (isActiveOrPaused) {
      effectiveChunks = Number(existing.effective_chunks || requestedChunks);
      constraintNotice =
        'Updated safely during transfer: completed chunks and existing byte boundaries preserved.';
    } else {
      constraintNotice = null;
    }

    const priority =
      typeof req.body?.priority === 'string' && ['high', 'normal', 'low'].includes(req.body.priority)
        ? req.body.priority
        : String(existing.priority || 'normal');
    const category =
      typeof req.body?.category === 'string' && ['Documents', 'Images', 'Videos', 'Audio', 'Software', 'Archives', 'Other'].includes(req.body.category)
        ? req.body.category
        : (existing.category as string | null);
    const duplicateAction =
      typeof req.body?.duplicate_action === 'string' && ['ask', 'skip', 'rename', 'replace', 'keep_both'].includes(req.body.duplicate_action)
        ? req.body.duplicate_action
        : String(existing.duplicate_action || 'ask');

    const now = new Date().toISOString();
    db.prepare(`
      UPDATE download_jobs
      SET profile = ?, chunk_mode = ?, requested_chunks = ?, effective_chunks = ?,
          chunk_size_mode = ?, manual_chunk_size_kb = ?, max_retries = ?,
          connection_timeout_seconds = ?, speed_limit_kbps = ?, auto_adjust_connections = ?,
          constraint_notice = ?, priority = ?, category = ?, duplicate_action = ?, updated_at = ?
      WHERE id = ?
    `).run(
      profile,
      chunkMode,
      requestedChunks,
      effectiveChunks,
      chunkSizeMode,
      manualChunkSizeKb,
      maxRetries,
      timeoutSec,
      speedLimitKbps,
      autoAdjust,
      constraintNotice,
      priority,
      category,
      duplicateAction,
      now,
      req.params.id
    );

    recordJobEvent(req.params.id, 'config_updated', constraintNotice || `Updated configuration (${chunkMode}, ${requestedChunks} conn, priority=${priority})`);

    const updated = db.prepare('SELECT * FROM download_jobs WHERE id = ?').get(req.params.id);
    broadcast('job.updated', updated);
    res.json({ job: updated });
  });

  router.patch('/jobs/:id', (req, res) => {
    const existing = db.prepare('SELECT * FROM download_jobs WHERE id = ?').get(req.params.id) as Record<string, unknown> | undefined;
    if (!existing) {
      res.status(404).json({ error: 'Download job not found' });
      return;
    }
    if (!canAccessJob(getPrincipal(req), existing.device_id)) {
      res.status(403).json({ error: 'Device token cannot update another device job.' });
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
    const averageSpeedBps = typeof req.body?.average_speed_bps === 'number' && req.body.average_speed_bps >= 0
      ? Math.floor(req.body.average_speed_bps)
      : (existing.average_speed_bps as number);
    const peakSpeedBps = typeof req.body?.peak_speed_bps === 'number' && req.body.peak_speed_bps >= 0
      ? Math.max(Number(existing.peak_speed_bps || 0), Math.floor(req.body.peak_speed_bps))
      : (existing.peak_speed_bps as number);
    const activeElapsedSec = typeof req.body?.active_elapsed_seconds === 'number' && req.body.active_elapsed_seconds >= 0
      ? req.body.active_elapsed_seconds
      : (existing.active_elapsed_seconds as number);
    const wallClockSec = typeof req.body?.wall_clock_seconds === 'number' && req.body.wall_clock_seconds >= 0
      ? req.body.wall_clock_seconds
      : (existing.wall_clock_seconds as number);
    const verificationDurationSec = typeof req.body?.verification_duration_seconds === 'number' && req.body.verification_duration_seconds >= 0
      ? req.body.verification_duration_seconds
      : (existing.verification_duration_seconds as number);
    const httpStatus = typeof req.body?.http_status === 'number' ? req.body.http_status : (existing.http_status as number | null);
    const healthStatus = typeof req.body?.health_status === 'string' ? req.body.health_status.slice(0, 32) : (existing.health_status as string);
    const verificationStatus = typeof req.body?.verification_status === 'string'
      ? req.body.verification_status.slice(0, 48)
      : (existing.verification_status as string);
    const retryCount = typeof req.body?.retry_count === 'number' && req.body.retry_count >= 0
      ? Math.floor(req.body.retry_count)
      : (existing.retry_count as number);
    const failureCount = typeof req.body?.failure_count === 'number' && req.body.failure_count >= 0
      ? Math.floor(req.body.failure_count)
      : (nextStatus === 'failed' && existing.status !== 'failed' ? Number(existing.failure_count || 0) + 1 : Number(existing.failure_count || 0));
    const activeConns = typeof req.body?.active_connections === 'number' && req.body.active_connections >= 0
      ? Math.floor(req.body.active_connections)
      : (existing.active_connections as number);
    const effectiveChunks = typeof req.body?.effective_chunks === 'number' && req.body.effective_chunks >= 1
      ? Math.min(64, Math.floor(req.body.effective_chunks))
      : (existing.effective_chunks as number);
    const constraintNotice = typeof req.body?.constraint_notice === 'string'
      ? req.body.constraint_notice
      : (existing.constraint_notice as string | null);
    const actualSha256 = typeof req.body?.actual_sha256 === 'string' ? req.body.actual_sha256 : (existing.actual_sha256 as string | null);
    const errorMessage = typeof req.body?.error_message === 'string' ? req.body.error_message : (existing.error_message as string | null);
    const supportsRanges = typeof req.body?.supports_ranges === 'boolean' ? (req.body.supports_ranges ? 1 : 0) : (existing.supports_ranges as number);

    const category = typeof req.body?.category === 'string' ? req.body.category.slice(0, 40) : (existing.category as string | null);
    const organizedPath = typeof req.body?.organized_path === 'string' ? req.body.organized_path.slice(0, 512) : (existing.organized_path as string | null);
    const originalPath = typeof req.body?.original_path === 'string' ? req.body.original_path.slice(0, 512) : (existing.original_path as string | null);
    const duplicateStatus = typeof req.body?.duplicate_status === 'string' ? req.body.duplicate_status.slice(0, 24) : String(existing.duplicate_status || 'none');

    const now = new Date().toISOString();
    const completedAt = nextStatus === 'completed' ? now : (existing.completed_at as string | null);

    db.prepare(`
      UPDATE download_jobs
      SET status = ?, downloaded_bytes = ?, total_bytes = ?, speed_bps = ?,
          average_speed_bps = ?, peak_speed_bps = ?, active_elapsed_seconds = ?,
          wall_clock_seconds = ?, verification_duration_seconds = ?, http_status = ?,
          health_status = ?, verification_status = ?, retry_count = ?, failure_count = ?,
          active_connections = ?, effective_chunks = ?, constraint_notice = ?,
          supports_ranges = ?, actual_sha256 = ?, error_message = ?,
          category = ?, organized_path = ?, original_path = ?, duplicate_status = ?,
          updated_at = ?, completed_at = ?
      WHERE id = ?
    `).run(
      nextStatus,
      downloadedBytes,
      totalBytes,
      speedBps,
      averageSpeedBps,
      peakSpeedBps,
      activeElapsedSec,
      wallClockSec,
      verificationDurationSec,
      httpStatus,
      healthStatus,
      verificationStatus,
      retryCount,
      failureCount,
      activeConns,
      effectiveChunks,
      constraintNotice,
      supportsRanges,
      actualSha256,
      errorMessage,
      category,
      organizedPath,
      originalPath,
      duplicateStatus,
      now,
      completedAt,
      req.params.id
    );

    if (organizedPath && organizedPath !== existing.organized_path && category) {
      db.prepare(`
        INSERT INTO organization_history (id, job_id, filename, category, original_path, organized_path, matched_rule, duplicate_action, undone, moved_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, 0, ?)
      `).run(
        `org_${crypto.randomUUID().slice(0, 10)}`,
        req.params.id,
        existing.filename,
        category,
        originalPath || `${existing.destination_dir}/${existing.filename}`,
        organizedPath,
        typeof req.body?.matched_rule === 'string' ? req.body.matched_rule : null,
        typeof req.body?.duplicate_action === 'string' ? req.body.duplicate_action : null,
        now
      );
    }

    if (nextStatus === 'downloading' || (typeof req.body?.speed_bps === 'number' && req.body.speed_bps > 0)) {
      db.prepare(`
        INSERT INTO download_speed_samples (job_id, speed_bps, downloaded_bytes, active_connections, recorded_at)
        VALUES (?, ?, ?, ?, ?)
      `).run(req.params.id, speedBps, downloadedBytes, activeConns, now);

      const agg = db
        .prepare("SELECT COALESCE(SUM(speed_bps), 0) as total_speed, COUNT(*) as active_cnt FROM download_jobs WHERE status = 'downloading'")
        .get() as { total_speed: number; active_cnt: number };
      const curSettings = db.prepare('SELECT speed_limit_kbps FROM app_settings WHERE id = 1').get() as { speed_limit_kbps: number } | undefined;
      db.prepare(`
        INSERT INTO bandwidth_telemetry (total_speed_bps, active_downloads, effective_limit_kbps, active_rule, recorded_at)
        VALUES (?, ?, ?, ?, ?)
      `).run(agg.total_speed, agg.active_cnt, curSettings?.speed_limit_kbps || 0, null, now);
    }

    if (typeof req.body?.event_message === 'string' && req.body.event_message.trim()) {
      recordJobEvent(
        req.params.id,
        typeof req.body?.event_type === 'string' ? req.body.event_type : 'telemetry',
        req.body.event_message,
        httpStatus
      );
    }

    if (Array.isArray(req.body?.chunks)) {
      if (req.body.chunks.length > 128) {
        res.status(400).json({ error: 'Maximum 128 chunks supported per sync payload' });
        return;
      }
      const insertChunk = db.prepare(`
        INSERT INTO download_chunks (
          job_id, chunk_index, chunk_id, start_byte, end_byte,
          downloaded_bytes, status, connection_id, http_status,
          retry_count, speed_bps, last_error, updated_at
        )
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(job_id, chunk_index) DO UPDATE SET
          downloaded_bytes = excluded.downloaded_bytes,
          status = excluded.status,
          connection_id = excluded.connection_id,
          http_status = excluded.http_status,
          retry_count = excluded.retry_count,
          speed_bps = excluded.speed_bps,
          last_error = excluded.last_error,
          updated_at = excluded.updated_at
      `);
      const tx = db.transaction((chunks: Array<Record<string, unknown>>) => {
        for (const c of chunks) {
          const idx = clampInt(Number(c.chunk_index ?? 0), 0, 10000, 0);
          const st = typeof c.status === 'string' && VALID_CHUNK_STATUSES.has(c.status.toUpperCase())
            ? c.status.toUpperCase()
            : 'PENDING';
          insertChunk.run(
            req.params.id,
            idx,
            typeof c.chunk_id === 'string' && c.chunk_id ? c.chunk_id.slice(0, 80) : `${req.params.id}:chunk_${idx}`,
            Math.max(0, Math.floor(Number(c.start_byte ?? c.byte_start ?? 0))),
            Math.max(0, Math.floor(Number(c.end_byte ?? c.byte_end ?? 0))),
            Math.max(0, Math.floor(Number(c.downloaded_bytes ?? 0))),
            st,
            typeof c.connection_id === 'string' ? c.connection_id.slice(0, 64) : null,
            typeof c.http_status === 'number' ? clampInt(c.http_status, 100, 599, 200) : null,
            clampInt(Number(c.retry_count ?? 0), 0, 100, 0),
            Math.max(0, Math.floor(Number(c.speed_bps ?? c.speed ?? 0))),
            typeof c.last_error === 'string' ? c.last_error.slice(0, 300) : (typeof c.error === 'string' ? c.error.slice(0, 300) : null),
            now
          );
        }
      });
      tx(req.body.chunks);
    }

    if (nextStatus === 'completed' || nextStatus === 'failed' || nextStatus === 'cancelled') {
      const device = db.prepare('SELECT name FROM devices WHERE id = ?').get(existing.device_id) as { name: string } | undefined;
      const createdMs = Date.parse(existing.created_at as string);
      const fallbackWall = Number.isFinite(createdMs) ? Math.max(1, Math.round((Date.now() - createdMs) / 1000)) : 1;
      const activeDur = activeElapsedSec > 0 ? Math.round(activeElapsedSec) : fallbackWall;
      const wallDur = wallClockSec > 0 ? Math.round(wallClockSec) : fallbackWall;

      db.prepare('DELETE FROM download_history WHERE job_id = ?').run(req.params.id);
      db.prepare(`
        INSERT INTO download_history (
          id, job_id, filename, url, destination_dir, profile, final_status,
          total_bytes, avg_speed_bps, peak_speed_bps, duration_seconds, wall_clock_seconds,
          configured_connections, actual_connections, chunk_mode, retry_count, failure_count,
          verification_status, sha256, device_name, started_at, recorded_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `).run(
        `hist_${crypto.randomUUID().slice(0, 10)}`,
        req.params.id,
        existing.filename,
        existing.url,
        existing.destination_dir,
        existing.profile,
        nextStatus,
        totalBytes || downloadedBytes,
        averageSpeedBps > 0 ? averageSpeedBps : (activeDur > 0 ? Math.round(downloadedBytes / activeDur) : 0),
        peakSpeedBps,
        activeDur,
        wallDur,
        existing.requested_chunks,
        effectiveChunks,
        existing.chunk_mode,
        retryCount,
        failureCount,
        verificationStatus,
        actualSha256,
        device?.name || 'Web Control Plane',
        existing.started_at || existing.created_at,
        now
      );
    }

    const updated = db.prepare('SELECT * FROM download_jobs WHERE id = ?').get(req.params.id);
    broadcast('job.updated', updated);
    res.json({ job: updated });
  });

  router.post('/jobs/:id/chunks/retry', (req, res) => {
    const job = db.prepare('SELECT * FROM download_jobs WHERE id = ?').get(req.params.id) as Record<string, unknown> | undefined;
    if (!job) {
      res.status(404).json({ error: 'Job not found' });
      return;
    }
    if (!canAccessJob(getPrincipal(req), job.device_id)) {
      res.status(403).json({ error: 'Device token cannot retry chunks for another device job.' });
      return;
    }
    const now = new Date().toISOString();
    const info = db
      .prepare("UPDATE download_chunks SET status = 'PENDING', last_error = NULL, updated_at = ? WHERE job_id = ? AND status = 'FAILED'")
      .run(now, req.params.id);

    db.prepare("UPDATE download_jobs SET status = 'queued', error_message = NULL, health_status = 'retrying', updated_at = ? WHERE id = ?").run(
      now,
      req.params.id
    );
    recordJobEvent(req.params.id, 'chunk_retry', `Queued ${info.changes} failed chunk(s) for independent retry`);
    const updated = db.prepare('SELECT * FROM download_jobs WHERE id = ?').get(req.params.id);
    broadcast('job.updated', updated);
    res.json({ job: updated, retriedChunks: info.changes });
  });

  router.post('/jobs/:id/action', (req, res) => {
    const job = db.prepare('SELECT * FROM download_jobs WHERE id = ?').get(req.params.id) as Record<string, unknown> | undefined;
    if (!job) {
      res.status(404).json({ error: 'Job not found' });
      return;
    }
    const principal = getPrincipal(req);
    if (!canAccessJob(principal, job.device_id)) {
      res.status(403).json({ error: 'Device token cannot control another device job.' });
      return;
    }

    const action = req.body?.action;
    if ((action === 'move_up' || action === 'move_down') && principal?.role !== 'operator') {
      res.status(403).json({ error: 'Operator privileges are required to reorder the global queue.' });
      return;
    }
    const now = new Date().toISOString();

    if (action === 'pause') {
      db.prepare("UPDATE download_jobs SET status = 'paused', speed_bps = 0, active_connections = 0, updated_at = ? WHERE id = ?").run(now, req.params.id);
      db.prepare("UPDATE download_chunks SET status = 'PAUSED', speed_bps = 0, updated_at = ? WHERE job_id = ? AND status IN ('CONNECTING', 'DOWNLOADING', 'RETRYING')").run(now, req.params.id);
      recordJobEvent(req.params.id, 'paused', 'Transfer paused by user');
    } else if (action === 'resume') {
      db.prepare("UPDATE download_jobs SET status = 'queued', error_message = NULL, updated_at = ? WHERE id = ?").run(now, req.params.id);
      db.prepare("UPDATE download_chunks SET status = 'PENDING', updated_at = ? WHERE job_id = ? AND status = 'PAUSED'").run(now, req.params.id);
      recordJobEvent(req.params.id, 'resumed', 'Transfer resumed');
    } else if (action === 'cancel') {
      db.prepare("UPDATE download_jobs SET status = 'cancelled', speed_bps = 0, active_connections = 0, updated_at = ? WHERE id = ?").run(now, req.params.id);
      db.prepare("UPDATE download_chunks SET status = 'CANCELLED', speed_bps = 0, updated_at = ? WHERE job_id = ? AND status != 'COMPLETED'").run(now, req.params.id);
      recordJobEvent(req.params.id, 'cancelled', 'Transfer cancelled by user');
    } else if (action === 'retry') {
      db.prepare("UPDATE download_jobs SET status = 'queued', error_message = NULL, speed_bps = 0, updated_at = ? WHERE id = ?").run(now, req.params.id);
      db.prepare("UPDATE download_chunks SET status = 'PENDING', last_error = NULL, updated_at = ? WHERE job_id = ? AND status IN ('FAILED', 'PAUSED')").run(now, req.params.id);
      recordJobEvent(req.params.id, 'retry', 'Retrying interrupted transfer');
    } else if (action === 'restart') {
      const tx = db.transaction(() => {
        db.prepare('DELETE FROM download_chunks WHERE job_id = ?').run(req.params.id);
        db.prepare('DELETE FROM download_speed_samples WHERE job_id = ?').run(req.params.id);
        db.prepare(`
          UPDATE download_jobs
          SET status = 'queued', downloaded_bytes = 0, speed_bps = 0, average_speed_bps = 0,
              peak_speed_bps = 0, active_elapsed_seconds = 0, wall_clock_seconds = 0,
              verification_duration_seconds = 0, verification_status = 'pending',
              actual_sha256 = NULL, retry_count = 0, active_connections = 0,
              error_message = NULL, started_at = ?, updated_at = ?, completed_at = NULL
          WHERE id = ?
        `).run(now, now, req.params.id);
      });
      tx();
      recordJobEvent(req.params.id, 'restarted', 'Download reset and re-queued from byte 0');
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

  router.post('/jobs/reorder', requireOperator, (req, res) => {
    const orderedIds = Array.isArray(req.body?.orderedIds) ? req.body.orderedIds.map(String) : null;
    if (!orderedIds || orderedIds.length === 0) {
      res.status(400).json({ error: 'orderedIds array is required' });
      return;
    }
    const tx = db.transaction((ids: string[]) => {
      let pos = 1;
      const seen = new Set<string>();
      for (const id of ids) {
        if (!seen.has(id)) {
          db.prepare('UPDATE download_jobs SET queue_position = ? WHERE id = ?').run(pos++, id);
          seen.add(id);
        }
      }
      const rest = db.prepare('SELECT id FROM download_jobs ORDER BY queue_position ASC').all() as Array<{ id: string }>;
      for (const row of rest) {
        if (!seen.has(row.id)) {
          db.prepare('UPDATE download_jobs SET queue_position = ? WHERE id = ?').run(pos++, row.id);
        }
      }
    });
    tx(orderedIds);
    const jobs = db.prepare('SELECT * FROM download_jobs ORDER BY queue_position ASC').all();
    broadcast('queue.reordered', { orderedIds });
    res.json({ jobs });
  });

  router.post('/queue/action', requireOperator, (req, res) => {
    const action = req.body?.action;
    const now = new Date().toISOString();
    if (action === 'pause_queue') {
      db.prepare('UPDATE app_settings SET queue_paused = 1, updated_at = ? WHERE id = 1').run(now);
      db.prepare("UPDATE download_jobs SET status = 'paused', speed_bps = 0, active_connections = 0, updated_at = ? WHERE status = 'downloading'").run(now);
      const settings = db.prepare('SELECT * FROM app_settings WHERE id = 1').get();
      broadcast('settings.updated', settings);
      res.json({ status: 'ok', queue_paused: true, settings });
      return;
    }
    if (action === 'resume_queue') {
      db.prepare('UPDATE app_settings SET queue_paused = 0, updated_at = ? WHERE id = 1').run(now);
      db.prepare("UPDATE download_jobs SET status = 'queued', updated_at = ? WHERE status = 'paused'").run(now);
      const settings = db.prepare('SELECT * FROM app_settings WHERE id = 1').get();
      broadcast('settings.updated', settings);
      res.json({ status: 'ok', queue_paused: false, settings });
      return;
    }
    if (action === 'clear_completed') {
      const info = db.prepare("DELETE FROM download_jobs WHERE status = 'completed'").run();
      broadcast('queue.cleared', { status: 'completed', count: info.changes });
      res.json({ status: 'ok', cleared: info.changes });
      return;
    }
    if (action === 'clear_failed') {
      const info = db.prepare("DELETE FROM download_jobs WHERE status IN ('failed', 'cancelled')").run();
      broadcast('queue.cleared', { status: 'failed', count: info.changes });
      res.json({ status: 'ok', cleared: info.changes });
      return;
    }
    res.status(400).json({ error: 'Unsupported queue action' });
  });

  router.post('/jobs/:id/duplicate-resolve', (req, res) => {
    const job = db.prepare('SELECT * FROM download_jobs WHERE id = ?').get(req.params.id) as Record<string, unknown> | undefined;
    if (!job) {
      res.status(404).json({ error: 'Job not found' });
      return;
    }
    if (!canAccessJob(getPrincipal(req), job.device_id)) {
      res.status(403).json({ error: 'Device token cannot resolve duplicates for another device job.' });
      return;
    }
    const action = req.body?.action;
    if (!['skip', 'rename', 'replace', 'keep_both'].includes(action)) {
      res.status(400).json({ error: 'action must be skip, rename, replace, or keep_both' });
      return;
    }
    const now = new Date().toISOString();
    let nextFilename = String(job.filename);
    if ((action === 'rename' || action === 'keep_both') && !/ \(\d+\)(\.[^.]+)?$/.test(nextFilename)) {
      const dot = nextFilename.lastIndexOf('.');
      nextFilename = dot > 0 ? `${nextFilename.slice(0, dot)} (1)${nextFilename.slice(dot)}` : `${nextFilename} (1)`;
    }
    db.prepare(`
      UPDATE download_jobs
      SET filename = ?, duplicate_action = ?, duplicate_status = 'resolved',
          constraint_notice = ?, updated_at = ?
      WHERE id = ?
    `).run(nextFilename, action, `Duplicate resolved via ${action}`, now, req.params.id);
    recordJobEvent(req.params.id, 'duplicate_resolved', `Duplicate conflict resolved (${action})`);
    const updated = db.prepare('SELECT * FROM download_jobs WHERE id = ?').get(req.params.id);
    broadcast('job.updated', updated);
    res.json({ job: updated });
  });

  router.post('/jobs/:id/undo-organize', (req, res) => {
    const job = db.prepare('SELECT * FROM download_jobs WHERE id = ?').get(req.params.id) as Record<string, unknown> | undefined;
    if (!job) {
      res.status(404).json({ error: 'Job not found' });
      return;
    }
    if (!canAccessJob(getPrincipal(req), job.device_id)) {
      res.status(403).json({ error: 'Device token cannot undo file organization for another device job.' });
      return;
    }
    const now = new Date().toISOString();
    db.prepare('UPDATE organization_history SET undone = 1 WHERE job_id = ?').run(req.params.id);
    db.prepare(`
      UPDATE download_jobs
      SET organized_path = original_path, constraint_notice = 'File organization undone', updated_at = ?
      WHERE id = ?
    `).run(now, req.params.id);
    recordJobEvent(req.params.id, 'organization_undone', 'Reverted automatic file organization path');
    const updated = db.prepare('SELECT * FROM download_jobs WHERE id = ?').get(req.params.id);
    broadcast('job.updated', updated);
    res.json({ job: updated });
  });

  router.delete('/jobs/:id', requireOperator, (req, res) => {
    const info = db.prepare('DELETE FROM download_jobs WHERE id = ?').run(req.params.id);
    if (info.changes === 0) {
      res.status(404).json({ error: 'Job not found' });
      return;
    }
    broadcast('job.deleted', { id: req.params.id });
    res.json({ deleted: true, id: req.params.id });
  });

  router.get('/history', requireOperator, (_req, res) => {
    const history = db.prepare('SELECT * FROM download_history ORDER BY recorded_at DESC LIMIT 200').all();
    res.json({ history });
  });

  router.delete('/history', requireOperator, (_req, res) => {
    db.prepare('DELETE FROM download_history').run();
    broadcast('history.cleared', {});
    res.json({ cleared: true });
  });

  router.get('/devices', requireOperator, (_req, res) => {
    const devices = db
      .prepare('SELECT id, name, platform, token_prefix, engine_version, status, last_seen_at, created_at FROM devices ORDER BY created_at ASC')
      .all();
    res.json({ devices });
  });

  router.post('/devices', requireOperator, (req, res) => {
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

  router.delete('/devices/:id', requireOperator, (req, res) => {
    if (req.params.id === 'dev-web-console') {
      res.status(400).json({ error: 'Cannot remove primary Web Control Plane device' });
      return;
    }
    const info = db.prepare('DELETE FROM devices WHERE id = ?').run(req.params.id);
    if (info.changes === 0) {
      res.status(404).json({ error: 'Device not found' });
      return;
    }
    onAuthRevoked?.({ role: 'device', deviceId: req.params.id });
    broadcast('device.deleted', { id: req.params.id });
    res.json({ deleted: true });
  });

  router.get('/settings', (_req, res) => {
    const settings = db.prepare('SELECT * FROM app_settings WHERE id = 1').get();
    res.json({ settings });
  });

  router.patch('/settings', requireOperator, (req, res) => {
    const current = db.prepare('SELECT * FROM app_settings WHERE id = 1').get() as Record<string, unknown>;

    if (typeof req.body?.local_engine_url === 'string' && !isValidLocalEngineUrl(req.body.local_engine_url)) {
      res.status(400).json({ error: 'Local engine endpoint must target localhost or 127.0.0.1 over http/https' });
      return;
    }
    if (typeof req.body?.central_server_url === 'string' && !isValidCentralServerUrl(req.body.central_server_url)) {
      res.status(400).json({ error: 'Central server URL must use https:// (or http://localhost for local dev)' });
      return;
    }
    if (typeof req.body?.creator_github_url === 'string' && !isValidGitHubUrl(req.body.creator_github_url)) {
      res.status(400).json({ error: 'GitHub link must be a valid https://github.com/<username> or repository URL' });
      return;
    }

    const next = {
      default_profile: req.body?.default_profile === 'balanced' ? 'balanced' : (req.body?.default_profile === 'max_speed' ? 'max_speed' : current.default_profile),
      default_download_dir: typeof req.body?.default_download_dir === 'string' ? sanitizeDirectoryPath(req.body.default_download_dir) : current.default_download_dir,
      max_concurrent_downloads: clampInt(req.body?.max_concurrent_downloads, 1, 12, Number(current.max_concurrent_downloads)),
      speed_limit_kbps: clampInt(req.body?.speed_limit_kbps, 0, 10_000_000, Number(current.speed_limit_kbps)),
      auto_retry: typeof req.body?.auto_retry === 'boolean' ? (req.body.auto_retry ? 1 : 0) : current.auto_retry,
      max_retries: clampInt(req.body?.max_retries, 0, 20, Number(current.max_retries)),
      retry_delay_seconds: clampInt(req.body?.retry_delay_seconds, 1, 120, Number(current.retry_delay_seconds)),
      verify_sha256: typeof req.body?.verify_sha256 === 'boolean' ? (req.body.verify_sha256 ? 1 : 0) : current.verify_sha256,
      schedule_enabled: typeof req.body?.schedule_enabled === 'boolean' ? (req.body.schedule_enabled ? 1 : 0) : current.schedule_enabled,
      schedule_start_hhmm: typeof req.body?.schedule_start_hhmm === 'string' ? req.body.schedule_start_hhmm.slice(0, 5) : current.schedule_start_hhmm,
      schedule_end_hhmm: typeof req.body?.schedule_end_hhmm === 'string' ? req.body.schedule_end_hhmm.slice(0, 5) : current.schedule_end_hhmm,
      local_engine_url: typeof req.body?.local_engine_url === 'string' ? req.body.local_engine_url.trim().slice(0, 120) : current.local_engine_url,
      central_server_url: typeof req.body?.central_server_url === 'string' ? req.body.central_server_url.trim().slice(0, 160) : current.central_server_url,
      detect_duplicates: typeof req.body?.detect_duplicates === 'boolean' ? (req.body.detect_duplicates ? 1 : 0) : current.detect_duplicates,
      ffmpeg_enabled: typeof req.body?.ffmpeg_enabled === 'boolean' ? (req.body.ffmpeg_enabled ? 1 : 0) : current.ffmpeg_enabled,
      chunk_mode: req.body?.chunk_mode === 'manual' ? 'manual' : (req.body?.chunk_mode === 'automatic' ? 'automatic' : current.chunk_mode),
      manual_chunk_count: clampInt(req.body?.manual_chunk_count, 1, 64, Number(current.manual_chunk_count || 8)),
      chunk_size_mode: req.body?.chunk_size_mode === 'manual' ? 'manual' : (req.body?.chunk_size_mode === 'automatic' ? 'automatic' : current.chunk_size_mode),
      manual_chunk_size_kb: clampInt(req.body?.manual_chunk_size_kb, 64, 65536, Number(current.manual_chunk_size_kb || 1024)),
      connection_timeout_seconds: clampInt(req.body?.connection_timeout_seconds, 5, 120, Number(current.connection_timeout_seconds || 15)),
      auto_adjust_connections: typeof req.body?.auto_adjust_connections === 'boolean' ? (req.body.auto_adjust_connections ? 1 : 0) : current.auto_adjust_connections,
      theme_mode:
        req.body?.theme_mode === 'dark' || req.body?.theme_mode === 'system' || req.body?.theme_mode === 'light'
          ? req.body.theme_mode
          : (current.theme_mode || 'light'),
      creator_name:
        typeof req.body?.creator_name === 'string' && req.body.creator_name.trim()
          ? req.body.creator_name.trim().slice(0, 80)
          : (current.creator_name || 'Shajith'),
      creator_github_url:
        typeof req.body?.creator_github_url === 'string'
          ? req.body.creator_github_url.trim().slice(0, 200)
          : (current.creator_github_url || ''),
      clipboard_watch_enabled:
        typeof req.body?.clipboard_watch_enabled === 'boolean'
          ? (req.body.clipboard_watch_enabled ? 1 : 0)
          : current.clipboard_watch_enabled,
      browser_capture_enabled:
        typeof req.body?.browser_capture_enabled === 'boolean'
          ? (req.body.browser_capture_enabled ? 1 : 0)
          : current.browser_capture_enabled,
      max_queued_downloads: clampInt(req.body?.max_queued_downloads, 1, 2000, Number(current.max_queued_downloads || 200)),
      default_priority:
        typeof req.body?.default_priority === 'string' && ['high', 'normal', 'low'].includes(req.body.default_priority)
          ? req.body.default_priority
          : (current.default_priority || 'normal'),
      auto_start_queue:
        typeof req.body?.auto_start_queue === 'boolean'
          ? (req.body.auto_start_queue ? 1 : 0)
          : Number(current.auto_start_queue ?? 1),
      queue_paused:
        typeof req.body?.queue_paused === 'boolean'
          ? (req.body.queue_paused ? 1 : 0)
          : Number(current.queue_paused ?? 0),
      max_total_connections: clampInt(req.body?.max_total_connections, 1, 256, Number(current.max_total_connections || 64)),
      schedule_pause_outside_window:
        typeof req.body?.schedule_pause_outside_window === 'boolean'
          ? (req.body.schedule_pause_outside_window ? 1 : 0)
          : Number(current.schedule_pause_outside_window ?? 1),
      bandwidth_allocation_mode:
        req.body?.bandwidth_allocation_mode === 'equal' || req.body?.bandwidth_allocation_mode === 'priority'
          ? req.body.bandwidth_allocation_mode
          : (current.bandwidth_allocation_mode || 'priority'),
      bandwidth_schedules_json: Array.isArray(req.body?.bandwidth_schedules)
        ? JSON.stringify(req.body.bandwidth_schedules.slice(0, 32))
        : typeof req.body?.bandwidth_schedules_json === 'string'
          ? req.body.bandwidth_schedules_json.slice(0, 16000)
          : (current.bandwidth_schedules_json || '[]'),
      android_wifi_only:
        typeof req.body?.android_wifi_only === 'boolean'
          ? (req.body.android_wifi_only ? 1 : 0)
          : Number(current.android_wifi_only ?? 0),
      android_allow_mobile_data:
        typeof req.body?.android_allow_mobile_data === 'boolean'
          ? (req.body.android_allow_mobile_data ? 1 : 0)
          : Number(current.android_allow_mobile_data ?? 1),
      android_pause_on_metered:
        typeof req.body?.android_pause_on_metered === 'boolean'
          ? (req.body.android_pause_on_metered ? 1 : 0)
          : Number(current.android_pause_on_metered ?? 0),
      android_background_execution:
        typeof req.body?.android_background_execution === 'boolean'
          ? (req.body.android_background_execution ? 1 : 0)
          : Number(current.android_background_execution ?? 1),
      auto_organize_enabled:
        typeof req.body?.auto_organize_enabled === 'boolean'
          ? (req.body.auto_organize_enabled ? 1 : 0)
          : Number(current.auto_organize_enabled ?? 1),
      organization_naming_pattern:
        typeof req.body?.organization_naming_pattern === 'string' && req.body.organization_naming_pattern.trim()
          ? req.body.organization_naming_pattern.trim().slice(0, 120)
          : (current.organization_naming_pattern || '{filename}'),
      duplicate_policy:
        typeof req.body?.duplicate_policy === 'string' && ['ask', 'skip', 'rename', 'replace', 'keep_both'].includes(req.body.duplicate_policy)
          ? req.body.duplicate_policy
          : (current.duplicate_policy || 'rename'),
      category_folders_json:
        req.body?.category_folders && typeof req.body.category_folders === 'object'
          ? JSON.stringify(req.body.category_folders)
          : typeof req.body?.category_folders_json === 'string'
            ? req.body.category_folders_json.slice(0, 4000)
            : (current.category_folders_json || '{"Documents":"Documents","Images":"Images","Videos":"Videos","Audio":"Audio","Software":"Software","Archives":"Archives","Other":"Other"}'),
      organization_rules_json: Array.isArray(req.body?.organization_rules)
        ? JSON.stringify(req.body.organization_rules.slice(0, 64))
        : typeof req.body?.organization_rules_json === 'string'
          ? req.body.organization_rules_json.slice(0, 16000)
          : (current.organization_rules_json || '[]'),
      sync_device_paths:
        typeof req.body?.sync_device_paths === 'boolean'
          ? (req.body.sync_device_paths ? 1 : 0)
          : Number(current.sync_device_paths ?? 0),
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
        chunk_mode = @chunk_mode,
        manual_chunk_count = @manual_chunk_count,
        chunk_size_mode = @chunk_size_mode,
        manual_chunk_size_kb = @manual_chunk_size_kb,
        connection_timeout_seconds = @connection_timeout_seconds,
        auto_adjust_connections = @auto_adjust_connections,
        theme_mode = @theme_mode,
        creator_name = @creator_name,
        creator_github_url = @creator_github_url,
        clipboard_watch_enabled = @clipboard_watch_enabled,
        browser_capture_enabled = @browser_capture_enabled,
        max_queued_downloads = @max_queued_downloads,
        default_priority = @default_priority,
        auto_start_queue = @auto_start_queue,
        queue_paused = @queue_paused,
        max_total_connections = @max_total_connections,
        schedule_pause_outside_window = @schedule_pause_outside_window,
        bandwidth_allocation_mode = @bandwidth_allocation_mode,
        bandwidth_schedules_json = @bandwidth_schedules_json,
        android_wifi_only = @android_wifi_only,
        android_allow_mobile_data = @android_allow_mobile_data,
        android_pause_on_metered = @android_pause_on_metered,
        android_background_execution = @android_background_execution,
        auto_organize_enabled = @auto_organize_enabled,
        organization_naming_pattern = @organization_naming_pattern,
        duplicate_policy = @duplicate_policy,
        category_folders_json = @category_folders_json,
        organization_rules_json = @organization_rules_json,
        sync_device_paths = @sync_device_paths,
        updated_at = @updated_at
      WHERE id = 1
    `).run(next);

    const updated = db.prepare('SELECT * FROM app_settings WHERE id = 1').get();
    broadcast('settings.updated', updated);
    res.json({ settings: updated });
  });

  router.get('/bandwidth/history', requireOperator, (_req, res) => {
    const samples = db.prepare('SELECT * FROM bandwidth_telemetry ORDER BY id DESC LIMIT 120').all().reverse();
    res.json({ samples });
  });

  router.get('/organization/history', requireOperator, (_req, res) => {
    const history = db.prepare('SELECT * FROM organization_history ORDER BY moved_at DESC LIMIT 100').all();
    res.json({ history });
  });

  router.get('/sync/snapshot', requireOperator, (req, res) => {
    const settings = db.prepare('SELECT * FROM app_settings WHERE id = 1').get() as Record<string, unknown>;
    const includeLocalPaths = req.query.includeLocalPaths === 'true' && Boolean(settings?.sync_device_paths);
    const portableSettings = { ...settings };
    if (!includeLocalPaths) {
      delete portableSettings.default_download_dir;
      delete portableSettings.local_engine_url;
    }
    const jobs = db
      .prepare('SELECT * FROM download_jobs ORDER BY queue_position ASC, created_at DESC LIMIT 200')
      .all();
    res.json({
      generatedAt: new Date().toISOString(),
      settings: portableSettings,
      jobs,
    });
  });

  router.post('/sync/merge', requireOperator, (req, res) => {
    const currentSettings = db.prepare('SELECT * FROM app_settings WHERE id = 1').get() as Record<string, unknown>;
    const incomingSettings = req.body?.settings as Record<string, unknown> | undefined;
    const incomingJobs = Array.isArray(req.body?.jobs) ? (req.body.jobs as Array<Record<string, unknown>>) : [];

    let settingsApplied = false;
    let settingsConflictReason: string | null = null;

    if (incomingSettings && typeof incomingSettings.updated_at === 'string') {
      const curTs = Date.parse(String(currentSettings.updated_at || '')) || 0;
      const incTs = Date.parse(incomingSettings.updated_at) || 0;
      if (incTs > curTs) {
        const allowPaths = Boolean(currentSettings.sync_device_paths);
        const now = new Date().toISOString();
        db.prepare(`
          UPDATE app_settings SET
            default_profile = COALESCE(?, default_profile),
            max_concurrent_downloads = COALESCE(?, max_concurrent_downloads),
            speed_limit_kbps = COALESCE(?, speed_limit_kbps),
            bandwidth_allocation_mode = COALESCE(?, bandwidth_allocation_mode),
            bandwidth_schedules_json = COALESCE(?, bandwidth_schedules_json),
            auto_organize_enabled = COALESCE(?, auto_organize_enabled),
            organization_naming_pattern = COALESCE(?, organization_naming_pattern),
            duplicate_policy = COALESCE(?, duplicate_policy),
            category_folders_json = COALESCE(?, category_folders_json),
            organization_rules_json = COALESCE(?, organization_rules_json),
            theme_mode = COALESCE(?, theme_mode),
            default_download_dir = CASE WHEN ? = 1 AND ? IS NOT NULL THEN ? ELSE default_download_dir END,
            updated_at = ?
          WHERE id = 1
        `).run(
          incomingSettings.default_profile === 'balanced' || incomingSettings.default_profile === 'max_speed' ? incomingSettings.default_profile : null,
          typeof incomingSettings.max_concurrent_downloads === 'number' ? clampInt(incomingSettings.max_concurrent_downloads, 1, 12, Number(currentSettings.max_concurrent_downloads)) : null,
          typeof incomingSettings.speed_limit_kbps === 'number' ? clampInt(incomingSettings.speed_limit_kbps, 0, 10_000_000, Number(currentSettings.speed_limit_kbps)) : null,
          incomingSettings.bandwidth_allocation_mode === 'equal' || incomingSettings.bandwidth_allocation_mode === 'priority' ? incomingSettings.bandwidth_allocation_mode : null,
          typeof incomingSettings.bandwidth_schedules_json === 'string' ? incomingSettings.bandwidth_schedules_json : null,
          typeof incomingSettings.auto_organize_enabled === 'number' ? (incomingSettings.auto_organize_enabled ? 1 : 0) : null,
          typeof incomingSettings.organization_naming_pattern === 'string' ? incomingSettings.organization_naming_pattern.slice(0, 120) : null,
          typeof incomingSettings.duplicate_policy === 'string' ? incomingSettings.duplicate_policy : null,
          typeof incomingSettings.category_folders_json === 'string' ? incomingSettings.category_folders_json : null,
          typeof incomingSettings.organization_rules_json === 'string' ? incomingSettings.organization_rules_json : null,
          typeof incomingSettings.theme_mode === 'string' ? incomingSettings.theme_mode : null,
          allowPaths ? 1 : 0,
          typeof incomingSettings.default_download_dir === 'string' ? sanitizeDirectoryPath(incomingSettings.default_download_dir) : null,
          typeof incomingSettings.default_download_dir === 'string' ? sanitizeDirectoryPath(incomingSettings.default_download_dir) : null,
          now
        );
        settingsApplied = true;
      } else {
        settingsConflictReason = 'Ignored stale settings snapshot (local timestamp is newer or equal)';
      }
    }

    let mergedJobs = 0;
    let skippedStaleOrDuplicate = 0;
    for (const inc of incomingJobs) {
      const id = typeof inc.id === 'string' ? inc.id.slice(0, 64) : '';
      const rawUrl = typeof inc.url === 'string' ? inc.url : '';
      if (!id || !rawUrl || !/^https?:\/\//i.test(rawUrl)) {
        skippedStaleOrDuplicate++;
        continue;
      }
      const existingById = db.prepare('SELECT id, updated_at, status FROM download_jobs WHERE id = ?').get(id) as
        | { id: string; updated_at: string; status: string }
        | undefined;
      if (existingById) {
        const curJobTs = Date.parse(existingById.updated_at || '') || 0;
        const incJobTs = Date.parse(String(inc.updated_at || '')) || 0;
        if (incJobTs <= curJobTs) {
          skippedStaleOrDuplicate++;
          continue;
        }
        const nextStatus = typeof inc.status === 'string' ? inc.status : existingById.status;
        db.prepare('UPDATE download_jobs SET status = ?, priority = COALESCE(?, priority), updated_at = ? WHERE id = ?').run(
          nextStatus,
          typeof inc.priority === 'string' && ['high', 'normal', 'low'].includes(inc.priority) ? inc.priority : null,
          new Date().toISOString(),
          id
        );
        mergedJobs++;
      } else {
        const dupActive = db
          .prepare("SELECT id FROM download_jobs WHERE url = ? AND status IN ('queued', 'downloading', 'paused') LIMIT 1")
          .get(rawUrl);
        if (dupActive) {
          skippedStaleOrDuplicate++;
          continue;
        }
        const now = new Date().toISOString();
        const maxPos = db.prepare('SELECT COALESCE(MAX(queue_position), 0) as maxPos FROM download_jobs').get() as { maxPos: number };
        db.prepare(`
          INSERT INTO download_jobs (
            id, url, filename, destination_dir, profile, status, priority, source,
            queue_position, device_id, execution_target, created_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, 'queued', ?, 'sync', ?, 'dev-web-console', 'device_queue', ?, ?)
        `).run(
          id,
          rawUrl,
          sanitizeFilename(String(inc.filename || 'download.bin')),
          String(currentSettings.default_download_dir || '~/Downloads/TurboFetch'),
          inc.profile === 'balanced' ? 'balanced' : 'max_speed',
          typeof inc.priority === 'string' && ['high', 'normal', 'low'].includes(inc.priority) ? inc.priority : 'normal',
          maxPos.maxPos + 1,
          now,
          now
        );
        mergedJobs++;
      }
    }

    const updatedSettings = db.prepare('SELECT * FROM app_settings WHERE id = 1').get();
    if (settingsApplied || mergedJobs > 0) {
      broadcast('sync.merged', { settingsApplied, mergedJobs });
    }
    res.json({
      settingsApplied,
      settingsConflictReason,
      mergedJobs,
      skippedStaleOrDuplicate,
      settings: updatedSettings,
    });
  });

  router.get('/analytics', requireOperator, (_req, res) => {
    const totals = db.prepare(`
      SELECT
        COUNT(*) as total_jobs,
        SUM(CASE WHEN status = 'downloading' THEN 1 ELSE 0 END) as active_jobs,
        SUM(CASE WHEN status = 'queued' THEN 1 ELSE 0 END) as queued_jobs,
        SUM(CASE WHEN status = 'completed' THEN 1 ELSE 0 END) as completed_jobs,
        SUM(CASE WHEN status = 'failed' THEN 1 ELSE 0 END) as failed_jobs,
        COALESCE(SUM(downloaded_bytes), 0) as total_downloaded_bytes,
        COALESCE(SUM(CASE WHEN status = 'downloading' THEN speed_bps ELSE 0 END), 0) as aggregate_speed_bps,
        COALESCE(MAX(peak_speed_bps), 0) as highest_peak_speed_bps
      FROM download_jobs
    `).get();

    const historicalStats = db.prepare(`
      SELECT
        COUNT(*) as recorded_runs,
        COALESCE(AVG(avg_speed_bps), 0) as mean_avg_speed_bps,
        COALESCE(MAX(peak_speed_bps), 0) as all_time_peak_bps,
        COALESCE(SUM(retry_count), 0) as total_retries
      FROM download_history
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

    res.json({ totals, historicalStats, byProfile, byProtocol });
  });

  router.get('/openapi.json', requireOperator, (_req, res) => {
    res.json({
      openapi: '3.1.0',
      info: {
        title: 'TurboFetch Control Plane API',
        version: '1.3.0',
        description: 'Direct-to-device download orchestration API with Smart Queue, Bandwidth Control, File Organization, Automatic/Manual chunk management, and SHA-256 verification. Never acts as a file proxy.',
      },
      paths: {
        '/api/v1/health': { get: { summary: 'Service health check' } },
        '/api/v1/auth/status': { get: { summary: 'Check operator setup status and current Bearer credential state' } },
        '/api/v1/auth/setup': { post: { summary: 'One-time initial operator passcode claim' } },
        '/api/v1/auth/login': { post: { summary: 'Authenticate operator passcode for signed session token' } },
        '/api/v1/auth/logout': { post: { summary: 'Revoke active operator session tokens' } },
        '/api/v1/inspect': { post: { summary: 'SSRF-guarded URL validation & protocol detection' } },
        '/api/v1/jobs': { get: { summary: 'List download jobs, chunks, events, and speed samples' }, post: { summary: 'Register download job with queue priority and organization metadata' } },
        '/api/v1/jobs/reorder': { post: { summary: 'Persist drag-and-drop queue ordering' } },
        '/api/v1/queue/action': { post: { summary: 'Pause queue, resume queue, or clear completed/failed items' } },
        '/api/v1/jobs/{id}/config': { patch: { summary: 'Safely update chunk/connection config, priority, or category without breaking completed chunks' } },
        '/api/v1/jobs/{id}/chunks/retry': { post: { summary: 'Independently retry failed chunks' } },
        '/api/v1/jobs/{id}/duplicate-resolve': { post: { summary: 'Resolve pending duplicate file conflict (skip, rename, replace, keep_both)' } },
        '/api/v1/jobs/{id}/undo-organize': { post: { summary: 'Undo automatic file move and log reversal' } },
        '/api/v1/jobs/{id}': { patch: { summary: 'Sync transfer, speed samples, and chunk metrics' }, delete: { summary: 'Delete job' } },
        '/api/v1/jobs/{id}/action': { post: { summary: 'Pause, resume, retry, restart, cancel, or reorder queue' } },
        '/api/v1/devices': { get: { summary: 'List paired devices' }, post: { summary: 'Register device & issue token' } },
        '/api/v1/settings': { get: { summary: 'Fetch user preferences' }, patch: { summary: 'Update engine, queue, bandwidth, organization, and theme settings' } },
        '/api/v1/bandwidth/history': { get: { summary: 'Query bandwidth telemetry history' } },
        '/api/v1/organization/history': { get: { summary: 'Query file organization move log' } },
        '/api/v1/sync/snapshot': { get: { summary: 'Export portable cross-device settings and queue snapshot' } },
        '/api/v1/sync/merge': { post: { summary: 'Merge cross-device snapshot with timestamp conflict protection' } },
        '/api/v1/analytics': { get: { summary: 'Query aggregated transfer and historical speed statistics' } },
      },
    });
  });

  return router;
}

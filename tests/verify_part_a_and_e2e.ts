import assert from 'node:assert/strict';
import express from 'express';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import type { AddressInfo } from 'node:net';

import {
  classifySmartLink,
  sanitizeUrlForDisplay,
} from '../src/utils/smartLinkDetector.ts';

const require = createRequire(import.meta.url);

function testSmartLinkDetection(): void {
  console.log('1. Testing Smart Link Detection...');

  // 1) Direct file URL
  const direct = classifySmartLink('https://releases.ubuntu.com/24.04/ubuntu-24.04-desktop-amd64.iso');
  assert.equal(direct.detected, true);
  assert.equal(direct.reason, 'direct_extension');
  assert.equal(direct.suggestedFilename, 'ubuntu-24.04-desktop-amd64.iso');

  // 2) URL with query parameters
  const query = classifySmartLink('https://cdn.example.com/export?dl=1&filename=quarterly-report.pdf');
  assert.equal(query.detected, true);
  assert.equal(query.reason, 'download_query');
  assert.equal(query.suggestedFilename, 'quarterly-report.pdf');

  // 3) Redirect / release CDN path without extension
  const redirectPath = classifySmartLink('https://github.com/shajith/turbofetch/releases/download/v2.0/installer');
  assert.equal(redirectPath.detected, true);
  assert.equal(redirectPath.reason, 'release_or_cdn_path');

  // 4) Auth token redaction without mutating raw engine URL
  const signedRaw =
    'https://files.example.com/build.zip?X-Amz-Signature=supersecret_sig_999&token=bearer_secret_abc&expires=1900000000';
  const signed = classifySmartLink(signedRaw);
  assert.equal(signed.detected, true);
  assert.equal(signed.hasAuthParams, true);
  assert.equal(signed.url, signedRaw);
  assert.ok(!signed.redactedDisplayUrl.includes('supersecret_sig_999'));
  assert.ok(!signed.redactedDisplayUrl.includes('bearer_secret_abc'));
  assert.ok(signed.redactedDisplayUrl.includes('%5BREDACTED%5D') || signed.redactedDisplayUrl.includes('[REDACTED]'));
  const sanitized = sanitizeUrlForDisplay('https://user:pass123@example.com/a.zip?secret=top');
  assert.equal(sanitized.hasAuthParams, true);
  assert.ok(!sanitized.redacted.includes('pass123'));
  assert.ok(!sanitized.redacted.includes('top'));

  // 5) Non-downloadable website URL (auto-watch rejects, manual check accepts)
  const webAuto = classifySmartLink('https://github.com/shajith/turbofetch/issues/14');
  assert.equal(webAuto.detected, false);
  const webManual = classifySmartLink('https://github.com/shajith/turbofetch/issues/14', {
    manualCheck: true,
  });
  assert.equal(webManual.detected, true);
  assert.equal(webManual.reason, 'manual_url');

  // 6) Invalid / credentials / loopback / metadata URLs rejected
  assert.equal(classifySmartLink('hello world not a url').detected, false);
  assert.equal(classifySmartLink('https://alice:hunter2@example.com/file.zip').detected, false);
  assert.equal(classifySmartLink('http://127.0.0.1:47820/jobs').detected, false);
  assert.equal(classifySmartLink('http://169.254.169.254/latest/meta-data').detected, false);

  // 7) Repeated clipboard events produce deterministic normalizedKey for duplicate suppression
  const rep1 = classifySmartLink('https://cdn.example.com/video.mp4?v=1');
  const rep2 = classifySmartLink('  https://cdn.example.com/video.mp4?v=1  ');
  assert.equal(rep1.normalizedKey, rep2.normalizedKey);

  console.log('   PASS: Smart Link Detection passed all 7 scenarios.');
}

async function testBrowserExtensionSuite(): Promise<void> {
  console.log('2. Testing Chrome & Edge MV3 Browser Extension...');

  const manifestRaw = fs.readFileSync(
    path.resolve('clients/browser_extension/manifest.json'),
    'utf-8'
  );
  const manifest = JSON.parse(manifestRaw);
  assert.equal(manifest.manifest_version, 3);
  assert.ok(manifest.permissions.includes('alarms'));
  assert.ok(manifest.permissions.includes('downloads'));
  assert.ok(manifest.permissions.includes('contextMenus'));
  assert.ok(manifest.permissions.includes('storage'));
  assert.equal(manifest.permissions.includes('history'), false);
  assert.equal(manifest.permissions.includes('cookies'), false);
  assert.ok(manifest.optional_permissions.includes('cookies'));

  // Setup mock Chrome/Edge extension environment
  let storageState: Record<string, unknown> = {
    enabled: true,
    localEngineUrl: 'http://127.0.0.1:47820',
    ipcToken: 'test-ipc-token-123',
    controlPlaneUrl: '',
    profile: 'max_speed',
    forwardCookies: false,
    preventDuplicates: true,
    recentHandoffs: [],
    pendingHandoffs: [],
    engineConnected: false,
    lastError: '',
  };

  let cookiesGranted = false;
  let cancelledDownloadIds: number[] = [];
  let alarmListeners: Array<(alarm: { name: string }) => void> = [];
  let downloadListeners: Array<(item: Record<string, unknown>) => Promise<void>> = [];
  let postedJobs: Array<{ url: string; headers?: Record<string, string>; authorization?: string }> = [];
  let existingEngineJobs: Array<{ url: string; status: string }> = [];
  let desktopOnline = true;

  (globalThis as Record<string, unknown>).chrome = {
    storage: {
      local: {
        get: async (defaults: Record<string, unknown>) => ({ ...defaults, ...storageState }),
        set: async (patch: Record<string, unknown>) => {
          storageState = { ...storageState, ...patch };
        },
      },
    },
    action: {
      setBadgeText: async () => {},
      setBadgeBackgroundColor: async () => {},
    },
    permissions: {
      contains: async (opts: { permissions?: string[] }) =>
        Boolean(opts.permissions?.includes('cookies') && cookiesGranted),
    },
    cookies: {
      getAll: async () => [{ name: 'sid', value: 'cookie_secret_val' }],
    },
    tabs: {
      create: async () => {},
    },
    contextMenus: {
      create: () => {},
      onClicked: { addListener: () => {} },
    },
    alarms: {
      create: () => {},
      onAlarm: {
        addListener: (fn: (alarm: { name: string }) => void) => {
          alarmListeners.push(fn);
        },
      },
    },
    runtime: {
      onInstalled: { addListener: () => {} },
      onStartup: { addListener: () => {} },
      onMessage: { addListener: () => {} },
    },
    downloads: {
      onCreated: {
        addListener: (fn: (item: Record<string, unknown>) => Promise<void>) => {
          downloadListeners.push(fn);
        },
      },
      cancel: async (id: number) => {
        cancelledDownloadIds.push(id);
      },
      erase: async () => {},
    },
  };

  const origFetch = globalThis.fetch;
  globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
    const reqUrl = typeof input === 'string' ? input : input.toString();
    if (!desktopOnline) {
      throw new Error('ECONNREFUSED');
    }
    if (reqUrl.endsWith('/health')) {
      return new Response(JSON.stringify({ status: 'ok', engine: 'turbofetch-core' }), { status: 200 });
    }
    if (reqUrl.endsWith('/jobs') && (!init?.method || init.method === 'GET')) {
      return new Response(JSON.stringify({ jobs: existingEngineJobs }), { status: 200 });
    }
    if (reqUrl.endsWith('/jobs') && init?.method === 'POST') {
      const body = JSON.parse(String(init.body || '{}'));
      const headersObj = (init.headers || {}) as Record<string, string>;
      postedJobs.push({
        url: body.url,
        headers: body.headers,
        authorization: headersObj.Authorization,
      });
      return new Response(JSON.stringify({ job: { id: `local_${postedJobs.length}` } }), { status: 201 });
    }
    return new Response('{}', { status: 404 });
  }) as typeof fetch;

  try {
    const ext = require('../clients/browser_extension/background.js');

    // Scenario A: Direct handoff while desktop is online
    const resOk = await ext.dispatchDownload('https://93.184.216.34/archive.tar.gz', 'archive.tar.gz');
    assert.equal(resOk.ok, true);
    assert.equal(postedJobs.length, 1);
    assert.equal(postedJobs[0].authorization, 'Bearer test-ipc-token-123');
    assert.equal(postedJobs[0].headers?.Cookie, undefined);

    // Scenario B: Duplicate suppression against recentHandoffs & engine /jobs
    const resDupRecent = await ext.dispatchDownload('https://93.184.216.34/archive.tar.gz', 'archive.tar.gz');
    assert.equal(resDupRecent.deduplicated, true);
    assert.equal(postedJobs.length, 1);

    existingEngineJobs = [{ url: 'https://1.1.1.1/already-active.iso', status: 'downloading' }];
    const resDupEngine = await ext.dispatchDownload('https://1.1.1.1/already-active.iso', 'already-active.iso');
    assert.equal(resDupEngine.deduplicated, true);
    assert.equal(postedJobs.length, 1);

    // Scenario C: Redirect resolution (finalUrl preferred) + Chrome/Edge browser onCreated
    cancelledDownloadIds = [];
    await downloadListeners[0]({
      id: 42,
      url: 'https://93.184.216.34/redirect-hop',
      finalUrl: 'https://93.184.216.34/final-build.zip',
      filename: 'final-build.zip',
      referrer: 'https://93.184.216.34/downloads',
    });
    assert.equal(postedJobs.length, 2);
    assert.equal(postedJobs[1].url, 'https://93.184.216.34/final-build.zip');
    assert.deepEqual(cancelledDownloadIds, [42]);

    // Scenario D: Cookie forwarding only when explicitly enabled AND permission granted
    storageState.forwardCookies = true;
    cookiesGranted = true;
    const resCookie = await ext.dispatchDownload('https://93.184.216.34/private.zip', 'private.zip');
    assert.equal(resCookie.ok, true);
    assert.equal(postedJobs[2].headers?.Cookie, 'sid=cookie_secret_val');
    storageState.forwardCookies = false;
    cookiesGranted = false;

    // Scenario E: Desktop offline during browser download -> native browser download preserved (not cancelled!)
    desktopOnline = false;
    cancelledDownloadIds = [];
    await downloadListeners[0]({
      id: 77,
      url: 'https://93.184.216.34/native-fallback.mp4',
      filename: 'native-fallback.mp4',
    });
    assert.deepEqual(cancelledDownloadIds, []);

    // Scenario F: Manual handoff while Desktop closed -> queued in pendingHandoffs -> flushed on reconnect alarm
    const queuedOffline = await ext.dispatchDownload('https://93.184.216.34/queued-later.deb', 'queued-later.deb', {
      queueOnFailure: true,
    });
    assert.equal(queuedOffline.ok, false);
    assert.equal((storageState.pendingHandoffs as unknown[]).length, 1);

    desktopOnline = true;
    await ext.flushPendingHandoffs();
    assert.equal((storageState.pendingHandoffs as unknown[]).length, 0);
    assert.equal(postedJobs.length, 4);
    assert.equal(postedJobs[3].url, 'https://93.184.216.34/queued-later.deb');

    // Scenario G: Block loopback/private download targets & redact token display
    assert.equal(ext.isSafeDownloadUrl('http://127.0.0.1:47820/jobs'), false);
    assert.equal(ext.isSafeDownloadUrl('http://192.168.1.50/secret.bin'), false);
    assert.ok(!ext.redactUrlForDisplay('https://93.184.216.34/f.zip?token=abc999').includes('abc999'));

    console.log('   PASS: Chrome & Edge extension verified across all 7 scenarios.');
  } finally {
    globalThis.fetch = origFetch;
  }
}

async function testExpressControlPlaneAndMigrations(): Promise<void> {
  console.log('3. Testing Express Control Plane, Queue, Bandwidth, Organization & Multi-Device Sync...');

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'turbofetch-test-'));
  const tmpDb = path.join(tmpDir, 'control-plane-test.db');
  process.env.TURBOFETCH_DB_PATH = tmpDb;

  const { db, initDatabase } = await import('../server/db.ts');
  const { createApiRouter } = await import('../server/routes.ts');

  initDatabase();

  const app = express();
  app.use(express.json());
  app.use('/api/v1', createApiRouter(() => {}));

  const server = await new Promise<ReturnType<typeof app.listen>>((resolve) => {
    const s = app.listen(0, '127.0.0.1', () => resolve(s));
  });

  const addr = server.address() as AddressInfo;
  const baseUrl = `http://127.0.0.1:${addr.port}/api/v1`;

  try {
    const health = await fetch(`${baseUrl}/health`).then((r) => r.json());
    assert.equal(health.fileProxyEnabled, false);

    // Unauthenticated operator calls must be rejected cleanly with 401
    const unauthBootstrap = await fetch(`${baseUrl}/bootstrap`);
    assert.equal(unauthBootstrap.status, 401);

    // Claim initial operator access for this isolated test DB
    const setupRes = await fetch(`${baseUrl}/auth/setup`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ passcode: 'TurboFetch#Test2026', email: 'test-op@example.com' }),
    });
    assert.equal(setupRes.status, 201);
    const { token: operatorToken } = (await setupRes.json()) as { token: string };
    assert.ok(operatorToken.startsWith('tf_op.'));

    const authHeaders = {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${operatorToken}`,
    };
    const bearerOnly = {
      Authorization: `Bearer ${operatorToken}`,
    };

    // Register two jobs with different priorities & categories
    const j1Res = await fetch(`${baseUrl}/jobs`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({
        url: 'https://93.184.216.34/report.pdf',
        filename: 'report.pdf',
        destination_dir: tmpDir,
        profile: 'max_speed',
        priority: 'low',
        category: 'Documents',
        duplicate_action: 'rename',
      }),
    });
    assert.equal(j1Res.status, 201);
    const j1 = (await j1Res.json()).job;
    assert.equal(j1.priority, 'low');
    assert.equal(j1.category, 'Documents');

    const j2Res = await fetch(`${baseUrl}/jobs`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({
        url: 'https://1.1.1.1/installer.exe',
        filename: 'installer.exe',
        destination_dir: tmpDir,
        profile: 'max_speed',
        priority: 'high',
        category: 'Software',
      }),
    });
    assert.equal(j2Res.status, 201);
    const j2 = (await j2Res.json()).job;

    // SSRF guard blocks private/loopback URLs
    const ssrfRes = await fetch(`${baseUrl}/jobs`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({
        url: 'http://169.254.169.254/latest/meta-data',
        filename: 'meta.txt',
        destination_dir: tmpDir,
        profile: 'balanced',
      }),
    });
    assert.equal(ssrfRes.status, 403);

    // Queue reorder
    const reorderRes = await fetch(`${baseUrl}/jobs/reorder`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({ orderedIds: [j2.id, j1.id] }),
    });
    assert.equal(reorderRes.status, 200);
    const reorderedBody = await reorderRes.json();
    assert.equal(reorderedBody.jobs[0].id, j2.id);

    // Queue actions (pause_queue / resume_queue)
    const pauseAll = await fetch(`${baseUrl}/queue/action`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({ action: 'pause_queue' }),
    }).then((r) => r.json());
    assert.equal(pauseAll.queue_paused, true);

    const resumeAll = await fetch(`${baseUrl}/queue/action`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({ action: 'resume_queue' }),
    }).then((r) => r.json());
    assert.equal(resumeAll.queue_paused, false);

    // Complete j1 with organized path + organization_history record + duplicate resolve + undo
    const origFile = path.join(tmpDir, 'report.pdf');
    const orgFile = path.join(tmpDir, 'Documents', 'report.pdf');

    await fetch(`${baseUrl}/jobs/${j1.id}`, {
      method: 'PATCH',
      headers: authHeaders,
      body: JSON.stringify({
        status: 'completed',
        downloaded_bytes: 9,
        total_bytes: 9,
        speed_bps: 450000,
        category: 'Documents',
        original_path: origFile,
        organized_path: orgFile,
        duplicate_status: 'ask_pending',
        organization_event: {
          source_path: origFile,
          target_path: orgFile,
          category: 'Documents',
          action: 'moved',
        },
      }),
    });

    const dupResolve = await fetch(`${baseUrl}/jobs/${j1.id}/duplicate-resolve`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({ action: 'rename' }),
    });
    assert.equal(dupResolve.status, 200);
    const dupJson = await dupResolve.json();
    assert.equal(dupJson.job.duplicate_status, 'resolved');

    const undoRes = await fetch(`${baseUrl}/jobs/${j1.id}/undo-organize`, {
      method: 'POST',
      headers: bearerOnly,
    });
    assert.equal(undoRes.status, 200);
    const undoJson = await undoRes.json();
    assert.equal(undoJson.job.organized_path, origFile);

    const orgHistory = await fetch(`${baseUrl}/organization/history`, {
      headers: bearerOnly,
    }).then((r) => r.json());
    assert.ok(orgHistory.history.length >= 1);
    assert.equal(orgHistory.history[0].undone, 1);

    const bwHistory = await fetch(`${baseUrl}/bandwidth/history`, {
      headers: bearerOnly,
    }).then((r) => r.json());
    assert.ok(Array.isArray(bwHistory.samples));
    assert.ok(bwHistory.samples.length >= 1);

    // Bandwidth, organization, and Android policy settings update
    const updatedSettings = await fetch(`${baseUrl}/settings`, {
      method: 'PATCH',
      headers: authHeaders,
      body: JSON.stringify({
        speed_limit_kbps: 2048,
        bandwidth_allocation_mode: 'equal',
        android_wifi_only: true,
        auto_organize_enabled: true,
        duplicate_policy: 'keep_both',
        sync_device_paths: false,
      }),
    }).then((r) => r.json());
    assert.equal(updatedSettings.settings.speed_limit_kbps, 2048);
    assert.equal(updatedSettings.settings.bandwidth_allocation_mode, 'equal');

    // Sync snapshot omits local paths when sync_device_paths is false
    const snap = await fetch(`${baseUrl}/sync/snapshot?includeLocalPaths=true`, {
      headers: bearerOnly,
    }).then((r) => r.json());
    assert.equal(snap.settings.default_download_dir, undefined);

    // Sync merge rejects stale settings timestamps & duplicate active URLs
    const staleMerge = await fetch(`${baseUrl}/sync/merge`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({
        settings: {
          updated_at: '2000-01-01T00:00:00.000Z',
          speed_limit_kbps: 999999,
        },
        jobs: [
          {
            id: 'dup-job-from-phone',
            url: 'https://1.1.1.1/installer.exe',
            filename: 'installer.exe',
            updated_at: new Date().toISOString(),
          },
          {
            id: 'new-job-from-phone',
            url: 'https://8.8.8.8/manual.pdf',
            filename: 'manual.pdf',
            priority: 'high',
            updated_at: new Date().toISOString(),
          },
        ],
      }),
    }).then((r) => r.json());

    assert.equal(staleMerge.settingsApplied, false);
    assert.ok(staleMerge.settingsConflictReason.includes('stale'));
    assert.equal(staleMerge.mergedJobs, 1);
    assert.equal(staleMerge.skippedStaleOrDuplicate, 1);
    assert.equal(staleMerge.settings.speed_limit_kbps, 2048);

    console.log('   PASS: Express Control Plane, SQLite Migrations, Sync & Endpoints verified.');
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    db.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}

async function main(): Promise<void> {
  testSmartLinkDetection();
  await testBrowserExtensionSuite();
  await testExpressControlPlaneAndMigrations();
  console.log('\nALL JS/TS INTEGRATION & PART-A CHECKS PASSED.');
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});

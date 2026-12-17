import assert from 'node:assert/strict';
import express from 'express';
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import { WebSocket, WebSocketServer } from 'ws';
import type { AuthPrincipal } from '../server/auth.ts';

async function expectWsUpgradeRejected(wsUrl: string): Promise<number> {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(wsUrl);
    const timer = setTimeout(() => {
      ws.terminate();
      reject(new Error(`Timed out waiting for WS rejection: ${wsUrl}`));
    }, 3000);

    ws.on('open', () => {
      clearTimeout(timer);
      ws.close();
      reject(new Error(`Expected WS rejection, but connection opened: ${wsUrl}`));
    });
    ws.on('unexpected-response', (_req, res) => {
      clearTimeout(timer);
      resolve(res.statusCode || 0);
    });
    ws.on('error', () => {
      // unexpected-response fires prior to error when HTTP status != 101
    });
  });
}

async function expectWsConnects(wsUrl: string): Promise<{ role: string | null; close: () => Promise<void> }> {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(wsUrl);
    const timer = setTimeout(() => {
      ws.terminate();
      reject(new Error(`Timed out waiting for WS open: ${wsUrl}`));
    }, 3000);

    ws.on('message', (data) => {
      clearTimeout(timer);
      const parsed = JSON.parse(String(data)) as { event?: string; payload?: { role?: string | null } };
      resolve({
        role: parsed.payload?.role ?? null,
        close: () =>
          new Promise<void>((resClose) => {
            if (ws.readyState === WebSocket.CLOSED) {
              resClose();
              return;
            }
            ws.once('close', () => resClose());
            ws.close();
          }),
      });
    });
    ws.on('unexpected-response', (_req, res) => {
      clearTimeout(timer);
      reject(new Error(`Expected WS 101 upgrade, got HTTP ${res.statusCode}`));
    });
    ws.on('error', (err) => {
      clearTimeout(timer);
      reject(err);
    });
  });
}

async function main(): Promise<void> {
  console.log('Running Express Control Plane & WebSocket Authentication Security Suite...');

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'turbofetch-auth-test-'));
  const tmpDb = path.join(tmpDir, 'auth-audit.db');
  process.env.TURBOFETCH_DB_PATH = tmpDb;
  delete process.env.TURBOFETCH_OPERATOR_PASSCODE;

  const { db, initDatabase } = await import('../server/db.ts');
  const { createApiRouter } = await import('../server/routes.ts');
  const { authenticateToken } = await import('../server/auth.ts');
  const { extractBearerFromHeader } = await import('../server/security.ts');

  initDatabase();

  const app = express();
  app.use(express.json());
  const server = http.createServer(app);
  const wss = new WebSocketServer({ noServer: true });
  const principals = new WeakMap<WebSocket, AuthPrincipal>();

  server.on('upgrade', (request, socket, head) => {
    const parsed = new URL(request.url || '/', 'http://localhost');
    if (parsed.pathname !== '/ws') {
      socket.destroy();
      return;
    }
    const token =
      parsed.searchParams.get('token')?.trim() ||
      extractBearerFromHeader(request.headers.authorization);
    const principal = authenticateToken(token);
    if (!principal) {
      socket.write('HTTP/1.1 401 Unauthorized\r\nConnection: close\r\n\r\n');
      socket.destroy();
      return;
    }
    wss.handleUpgrade(request, socket, head, (ws) => {
      principals.set(ws, principal);
      wss.emit('connection', ws, request);
    });
  });

  wss.on('connection', (ws) => {
    const principal = principals.get(ws);
    ws.send(JSON.stringify({ event: 'ws.connected', payload: { role: principal?.role ?? null } }));
  });

  app.use('/api/v1', createApiRouter(() => {}));

  await new Promise<void>((resolve) => {
    server.listen(0, '127.0.0.1', () => resolve());
  });
  const addr = server.address() as AddressInfo;
  const baseUrl = `http://127.0.0.1:${addr.port}/api/v1`;
  const wsBaseUrl = `ws://127.0.0.1:${addr.port}/ws`;

  try {
    // 1. Initial status is unclaimed & unauthenticated
    const status0 = await fetch(`${baseUrl}/auth/status`).then((r) => r.json());
    assert.equal(status0.initialized, false);
    assert.equal(status0.mode, 'unclaimed');
    assert.equal(status0.authenticated, false);
    assert.equal(status0.role, null);

    // 2. Unauthenticated requests to ALL sensitive & protected routes MUST fail with 401
    const protectedEndpoints: Array<[string, string, unknown?]> = [
      ['GET', '/bootstrap'],
      ['GET', '/jobs'],
      ['POST', '/jobs', { url: 'https://93.184.216.34/a.bin', filename: 'a.bin' }],
      ['POST', '/jobs/reorder', { orderedIds: ['job_1'] }],
      ['POST', '/queue/action', { action: 'pause_queue' }],
      ['DELETE', '/jobs/job_1'],
      ['GET', '/history'],
      ['DELETE', '/history'],
      ['GET', '/devices'],
      ['POST', '/devices', { name: 'Rogue Device', platform: 'windows' }],
      ['DELETE', '/devices/dev_1'],
      ['GET', '/settings'],
      ['PATCH', '/settings', { speed_limit_kbps: 100 }],
      ['GET', '/sync/snapshot'],
      ['POST', '/sync/merge', { jobs: [] }],
      ['GET', '/analytics'],
      ['GET', '/openapi.json'],
      ['POST', '/auth/logout'],
    ];

    for (const [method, endpoint, body] of protectedEndpoints) {
      const res = await fetch(`${baseUrl}${endpoint}`, {
        method,
        headers: body ? { 'Content-Type': 'application/json' } : undefined,
        body: body ? JSON.stringify(body) : undefined,
      });
      assert.equal(res.status, 401, `Expected 401 for unauthenticated ${method} ${endpoint}, got ${res.status}`);
    }

    // 3. Unauthenticated & invalid WebSocket upgrades MUST fail with 401
    assert.equal(await expectWsUpgradeRejected(wsBaseUrl), 401);
    assert.equal(await expectWsUpgradeRejected(`${wsBaseUrl}?token=forged_token_123`), 401);

    // 4. Reject invalid/tampered Bearer tokens on HTTP routes
    for (const badToken of ['invalid', 'tf_op.tampered.sig', 'tf_windows_nonexistent']) {
      const res = await fetch(`${baseUrl}/bootstrap`, {
        headers: { Authorization: `Bearer ${badToken}` },
      });
      assert.equal(res.status, 401, `Expected 401 for invalid token ${badToken}`);
    }

    // 5. Login before setup fails cleanly (409)
    const loginBeforeSetup = await fetch(`${baseUrl}/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ passcode: 'SomePasscode123' }),
    });
    assert.equal(loginBeforeSetup.status, 409);

    // 6. Weak passcode (<8 chars) rejected with 400
    const weakSetup = await fetch(`${baseUrl}/auth/setup`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ passcode: 'short' }),
    });
    assert.equal(weakSetup.status, 400);

    // 7. One-time initial operator claim succeeds (201), second attempt rejected (409)
    const claimRes = await fetch(`${baseUrl}/auth/setup`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ passcode: 'CorrectHorse!2026', email: 'shajith@example.com' }),
    });
    assert.equal(claimRes.status, 201);
    const claimJson = (await claimRes.json()) as { token: string; role: string };
    assert.equal(claimJson.role, 'operator');
    assert.ok(claimJson.token.startsWith('tf_op.'));

    const secondClaim = await fetch(`${baseUrl}/auth/setup`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ passcode: 'AttackerTakeover!99' }),
    });
    assert.equal(secondClaim.status, 409);

    // 8. Wrong passcode login rejected (401), valid passcode accepted (200)
    const wrongLogin = await fetch(`${baseUrl}/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ passcode: 'WrongPasscode!2026' }),
    });
    assert.equal(wrongLogin.status, 401);

    const validLogin = await fetch(`${baseUrl}/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ passcode: 'CorrectHorse!2026' }),
    });
    assert.equal(validLogin.status, 200);
    const { token: operatorToken } = (await validLogin.json()) as { token: string };

    // 9. Authorized operator can access operator endpoints & register devices
    const opHeaders = {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${operatorToken}`,
    };
    const opBoot = await fetch(`${baseUrl}/bootstrap`, { headers: opHeaders });
    assert.equal(opBoot.status, 200);

    const pairDev1 = await fetch(`${baseUrl}/devices`, {
      method: 'POST',
      headers: opHeaders,
      body: JSON.stringify({ name: 'Windows Rig', platform: 'windows', engine_version: '1.2.0' }),
    });
    assert.equal(pairDev1.status, 201);
    const { device: dev1, issuedTokenOnce: dev1Token } = (await pairDev1.json()) as {
      device: { id: string };
      issuedTokenOnce: string;
    };
    assert.ok(dev1Token.startsWith('tf_windows_'));

    const pairDev2 = await fetch(`${baseUrl}/devices`, {
      method: 'POST',
      headers: opHeaders,
      body: JSON.stringify({ name: 'Android Phone', platform: 'android', engine_version: '1.2.0' }),
    });
    assert.equal(pairDev2.status, 201);
    const { device: dev2, issuedTokenOnce: dev2Token } = (await pairDev2.json()) as {
      device: { id: string };
      issuedTokenOnce: string;
    };

    // 10. Device tokens MUST be rejected with 403 on ALL operator-only routes
    const dev1Headers = {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${dev1Token}`,
    };
    const operatorOnlyRoutes: Array<[string, string, unknown?]> = [
      ['GET', '/bootstrap'],
      ['GET', '/devices'],
      ['POST', '/devices', { name: 'Escalated', platform: 'windows' }],
      ['DELETE', `/devices/${dev2.id}`],
      ['PATCH', '/settings', { speed_limit_kbps: 1 }],
      ['GET', '/history'],
      ['DELETE', '/history'],
      ['GET', '/sync/snapshot'],
      ['POST', '/sync/merge', { jobs: [] }],
      ['POST', '/jobs/reorder', { orderedIds: ['x'] }],
      ['POST', '/queue/action', { action: 'pause_queue' }],
      ['DELETE', '/jobs/nonexistent'],
      ['GET', '/analytics'],
      ['GET', '/openapi.json'],
      ['POST', '/auth/logout'],
    ];

    for (const [method, endpoint, body] of operatorOnlyRoutes) {
      const res = await fetch(`${baseUrl}${endpoint}`, {
        method,
        headers: dev1Headers,
        body: body ? JSON.stringify(body) : undefined,
      });
      assert.equal(
        res.status,
        403,
        `Expected 403 Forbidden for device token on ${method} ${endpoint}, got ${res.status}`
      );
    }

    // 11. Device ownership scoping: device 1 creates a job (even attempting to spoof device_id = dev2.id)
    const dev1JobRes = await fetch(`${baseUrl}/jobs`, {
      method: 'POST',
      headers: dev1Headers,
      body: JSON.stringify({
        url: 'https://93.184.216.34/engine-pkg.zip',
        filename: 'engine-pkg.zip',
        destination_dir: tmpDir,
        profile: 'max_speed',
        device_id: dev2.id,
      }),
    });
    assert.equal(dev1JobRes.status, 201);
    const { job: dev1Job } = (await dev1JobRes.json()) as { job: { id: string; device_id: string } };
    assert.equal(dev1Job.device_id, dev1.id, 'Server must bind device job creation to authenticated deviceId');

    // Device 2 cannot list, patch, configure, retry, or control Device 1's job
    const dev2Headers = {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${dev2Token}`,
    };
    const dev2Jobs = await fetch(`${baseUrl}/jobs`, { headers: dev2Headers }).then((r) => r.json());
    assert.equal(dev2Jobs.jobs.length, 0);

    assert.equal(
      (
        await fetch(`${baseUrl}/jobs/${dev1Job.id}`, {
          method: 'PATCH',
          headers: dev2Headers,
          body: JSON.stringify({ status: 'paused' }),
        })
      ).status,
      403
    );
    assert.equal(
      (
        await fetch(`${baseUrl}/jobs/${dev1Job.id}/config`, {
          method: 'PATCH',
          headers: dev2Headers,
          body: JSON.stringify({ speed_limit_kbps: 100 }),
        })
      ).status,
      403
    );
    assert.equal(
      (
        await fetch(`${baseUrl}/jobs/${dev1Job.id}/action`, {
          method: 'POST',
          headers: dev2Headers,
          body: JSON.stringify({ action: 'cancel' }),
        })
      ).status,
      403
    );

    // Device 1 CAN update and pause its own job, but CANNOT move_up global queue
    assert.equal(
      (
        await fetch(`${baseUrl}/jobs/${dev1Job.id}/action`, {
          method: 'POST',
          headers: dev1Headers,
          body: JSON.stringify({ action: 'pause' }),
        })
      ).status,
      200
    );
    assert.equal(
      (
        await fetch(`${baseUrl}/jobs/${dev1Job.id}/action`, {
          method: 'POST',
          headers: dev1Headers,
          body: JSON.stringify({ action: 'move_up' }),
        })
      ).status,
      403
    );

    // 12. Valid operator & device tokens CAN connect over WebSocket
    const opWs = await expectWsConnects(`${wsBaseUrl}?token=${encodeURIComponent(operatorToken)}`);
    assert.equal(opWs.role, 'operator');
    await opWs.close();

    const devWs = await expectWsConnects(`${wsBaseUrl}?token=${encodeURIComponent(dev1Token)}`);
    assert.equal(devWs.role, 'device');
    await devWs.close();

    // 13. Revoking Device 2 invalidates its token on HTTP & WebSocket
    const revokeDev2 = await fetch(`${baseUrl}/devices/${dev2.id}`, {
      method: 'DELETE',
      headers: opHeaders,
    });
    assert.equal(revokeDev2.status, 200);
    assert.equal((await fetch(`${baseUrl}/jobs`, { headers: dev2Headers })).status, 401);
    assert.equal(await expectWsUpgradeRejected(`${wsBaseUrl}?token=${encodeURIComponent(dev2Token)}`), 401);

    // 14. Operator logout revokes operator token across HTTP & WebSocket; re-login yields a fresh valid token
    const logoutRes = await fetch(`${baseUrl}/auth/logout`, {
      method: 'POST',
      headers: opHeaders,
    });
    assert.equal(logoutRes.status, 200);
    assert.equal((await fetch(`${baseUrl}/bootstrap`, { headers: opHeaders })).status, 401);
    assert.equal(await expectWsUpgradeRejected(`${wsBaseUrl}?token=${encodeURIComponent(operatorToken)}`), 401);

    const reLogin = await fetch(`${baseUrl}/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ passcode: 'CorrectHorse!2026' }),
    });
    assert.equal(reLogin.status, 200);
    const { token: freshToken } = (await reLogin.json()) as { token: string };
    assert.equal(
      (await fetch(`${baseUrl}/bootstrap`, { headers: { Authorization: `Bearer ${freshToken}` } })).status,
      200
    );

    // 15. Env override mode (TURBOFETCH_OPERATOR_PASSCODE)
    process.env.TURBOFETCH_OPERATOR_PASSCODE = 'EnvSecretOverride#99';
    const envStatus = await fetch(`${baseUrl}/auth/status`).then((r) => r.json());
    assert.equal(envStatus.mode, 'env');
    assert.equal(
      (
        await fetch(`${baseUrl}/auth/setup`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ passcode: 'AttemptSetup!99' }),
        })
      ).status,
      409
    );
    const envLoginOk = await fetch(`${baseUrl}/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ passcode: 'EnvSecretOverride#99' }),
    });
    assert.equal(envLoginOk.status, 200);
    delete process.env.TURBOFETCH_OPERATOR_PASSCODE;

    console.log('PASS: All 15 authentication, authorization, device-scoping, revocation & WebSocket tests passed.');
  } finally {
    await new Promise<void>((resolve) => wss.close(() => resolve()));
    await new Promise<void>((resolve) => server.close(() => resolve()));
    db.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});

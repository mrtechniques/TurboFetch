import express from 'express';
import http from 'http';
import path from 'path';
import { WebSocketServer, WebSocket } from 'ws';
import { createServer as createViteServer } from 'vite';
import { initDatabase } from './server/db.ts';
import { createApiRouter } from './server/routes.ts';
import { authenticateToken, type AuthPrincipal } from './server/auth.ts';
import { extractBearerFromHeader } from './server/security.ts';

const PORT = Number(process.env.PORT) || 3000;

const configuredAllowedOrigins = new Set(
  (process.env.TURBOFETCH_ALLOWED_ORIGINS || '')
    .split(',')
    .map((entry) => entry.trim())
    .filter(Boolean)
    .flatMap((entry) => {
      try {
        return [new URL(entry).origin];
      } catch {
        return [];
      }
    })
);

function isOriginAllowed(origin: string | undefined, requestHost: string | undefined): boolean {
  if (!origin) return true;
  try {
    const parsed = new URL(origin);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return false;
    }
    if (requestHost && parsed.host.toLowerCase() === requestHost.toLowerCase()) {
      return true;
    }
    if (configuredAllowedOrigins.has(parsed.origin)) {
      return true;
    }
    if (
      process.env.NODE_ENV !== 'production' &&
      (parsed.hostname === 'localhost' || parsed.hostname === '127.0.0.1')
    ) {
      return true;
    }
    return false;
  } catch {
    return false;
  }
}

function shouldDeliverWsEvent(
  principal: AuthPrincipal | undefined,
  event: string,
  payload: unknown
): boolean {
  if (!principal) return false;
  if (principal.role === 'operator') return true;

  // Paired device sockets receive only global settings updates or job events owned by that device.
  if (event === 'settings.updated') return true;
  if (event.startsWith('job.') && payload && typeof payload === 'object') {
    const jobDeviceId = (payload as { device_id?: unknown }).device_id;
    return typeof jobDeviceId === 'string' && jobDeviceId === principal.deviceId;
  }
  return false;
}

async function startServer(): Promise<void> {
  initDatabase();

  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', 1);
  app.use(express.json({ limit: '1mb' }));

  // Baseline security response headers (preserving iframe preview compatibility)
  app.use((req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
    if (req.secure || req.headers['x-forwarded-proto'] === 'https') {
      res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
    }
    next();
  });

  // Strict origin-allowlist CORS middleware for Vercel -> Instabox VPS requests
  app.use('/api/v1', (req, res, next) => {
    const origin = typeof req.headers.origin === 'string' ? req.headers.origin : undefined;
    res.setHeader('Vary', 'Origin');

    if (origin) {
      const hostHeader =
        typeof req.headers['x-forwarded-host'] === 'string'
          ? req.headers['x-forwarded-host'].split(',')[0].trim()
          : req.headers.host;

      if (!isOriginAllowed(origin, hostHeader)) {
        res.status(403).json({ error: 'Origin not allowed by CORS policy' });
        return;
      }

      res.setHeader('Access-Control-Allow-Origin', origin);
      res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PATCH, DELETE, OPTIONS');
      res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization, X-Requested-With');
      res.setHeader('Access-Control-Max-Age', '86400');

      if (req.method === 'OPTIONS') {
        res.status(204).end();
        return;
      }
    } else if (req.method === 'OPTIONS') {
      res.status(204).end();
      return;
    }

    next();
  });

  const server = http.createServer(app);
  const wss = new WebSocketServer({ noServer: true });
  const clientPrincipals = new WeakMap<WebSocket, AuthPrincipal>();

  server.on('upgrade', (request, socket, head) => {
    try {
      const parsed = new URL(request.url || '/', 'http://localhost');
      if (parsed.pathname !== '/ws') {
        socket.destroy();
        return;
      }
      const origin = typeof request.headers.origin === 'string' ? request.headers.origin : undefined;
      const hostHeader =
        typeof request.headers['x-forwarded-host'] === 'string'
          ? request.headers['x-forwarded-host'].split(',')[0].trim()
          : request.headers.host;
      if (!isOriginAllowed(origin, hostHeader)) {
        socket.write('HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n');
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
        clientPrincipals.set(ws, principal);
        wss.emit('connection', ws, request);
      });
    } catch {
      socket.destroy();
    }
  });

  const broadcast = (event: string, payload: unknown): void => {
    const message = JSON.stringify({ event, payload, timestamp: new Date().toISOString() });
    wss.clients.forEach((client) => {
      if (client.readyState !== WebSocket.OPEN) return;
      const principal = clientPrincipals.get(client);
      if (shouldDeliverWsEvent(principal, event, payload)) {
        client.send(message);
      }
    });
  };

  const revokeWsClients = (target: { role: 'operator' } | { role: 'device'; deviceId: string }): void => {
    wss.clients.forEach((client) => {
      const principal = clientPrincipals.get(client);
      if (!principal) return;
      const matches =
        target.role === 'operator'
          ? principal.role === 'operator'
          : principal.role === 'device' && principal.deviceId === target.deviceId;
      if (matches) {
        client.close(4001, 'Session revoked');
      }
    });
  };

  wss.on('connection', (socket) => {
    const principal = clientPrincipals.get(socket);
    socket.send(
      JSON.stringify({
        event: 'ws.connected',
        payload: {
          service: 'turbofetch-control-plane',
          fileProxy: false,
          role: principal?.role ?? null,
        },
        timestamp: new Date().toISOString(),
      })
    );
  });

  app.use('/api/v1', createApiRouter(broadcast, revokeWsClients));

  // Global JSON error handler: never expose stack traces or internal server details
  app.use((err: unknown, _req: express.Request, res: express.Response, next: express.NextFunction) => {
    if (res.headersSent) {
      next(err);
      return;
    }
    if (err instanceof SyntaxError && 'status' in err && (err as { status?: number }).status === 400) {
      res.status(400).json({ error: 'Invalid JSON request payload' });
      return;
    }
    console.error('Unhandled control-plane API error:', err instanceof Error ? err.message : 'Unknown error');
    res.status(500).json({ error: 'Internal server error' });
  });

  if (process.env.NODE_ENV !== 'production') {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  server.listen(PORT, '0.0.0.0', () => {
    console.log(`TURBOFETCH server listening on http://0.0.0.0:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start TURBOFETCH server:', err);
  process.exit(1);
});

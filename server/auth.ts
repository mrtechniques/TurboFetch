import type { Request, Response, NextFunction } from 'express';
import { db } from './db.ts';
import { extractBearerFromHeader, hashToken } from './security.ts';

export interface AuthPrincipal {
  role: 'operator' | 'device';
  deviceId: string | null;
}

export function authenticateDeviceToken(token: string | null | undefined): AuthPrincipal | null {
  if (!token) return null;

  const tokenHash = hashToken(token);
  const device = db
    .prepare('SELECT id FROM devices WHERE token_hash = ?')
    .get(tokenHash) as { id: string } | undefined;

  if (device) {
    db.prepare('UPDATE devices SET last_seen_at = ? WHERE id = ?').run(
      new Date().toISOString(),
      device.id
    );
    return { role: 'device', deviceId: device.id };
  }

  return null;
}

export function getPrincipal(req: Request): AuthPrincipal | undefined {
  return (req as Request & { authPrincipal?: AuthPrincipal }).authPrincipal;
}

/**
 * Direct control-plane access without an operator login wall, while still
 * validating paired device bearer tokens when supplied by remote clients.
 */
export function requireAuth(req: Request, res: Response, next: NextFunction): void {
  const token = extractBearerFromHeader(req.headers.authorization);
  if (token) {
    const devicePrincipal = authenticateDeviceToken(token);
    if (!devicePrincipal) {
      res.status(401).json({ error: 'Invalid paired device token' });
      return;
    }
    (req as Request & { authPrincipal: AuthPrincipal }).authPrincipal = devicePrincipal;
    next();
    return;
  }

  (req as Request & { authPrincipal: AuthPrincipal }).authPrincipal = {
    role: 'operator',
    deviceId: null,
  };
  next();
}

export function requireOperator(req: Request, res: Response, next: NextFunction): void {
  const principal = getPrincipal(req);
  if (!principal || principal.role !== 'operator') {
    res.status(403).json({ error: 'Control plane access required for this action' });
    return;
  }
  next();
}

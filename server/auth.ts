import type { Request, Response, NextFunction } from 'express';
import { db } from './db.ts';
import { hashToken, verifyOperatorToken } from './security.ts';

export interface OperatorAuthRow {
  id: number;
  operator_email: string | null;
  passcode_hash: string;
  token_version: number;
  updated_at: string;
}

export interface AuthPrincipal {
  role: 'operator' | 'device';
  deviceId: string | null;
}

export type AuthMode = 'env_passcode' | 'claimed' | 'setup_required';

export function getEnvAdminPasscode(): string {
  return (process.env.TURBOFETCH_ADMIN_PASSCODE || '').trim();
}

export function getOperatorAuthRow(): OperatorAuthRow | undefined {
  return db.prepare('SELECT * FROM operator_auth WHERE id = 1').get() as
    | OperatorAuthRow
    | undefined;
}

export function getAuthMode(): AuthMode {
  if (getEnvAdminPasscode().length > 0) return 'env_passcode';
  return getOperatorAuthRow() ? 'claimed' : 'setup_required';
}

export function authenticateBearerToken(token: string | null | undefined): AuthPrincipal | null {
  if (!token) return null;

  const claims = verifyOperatorToken(token);
  if (claims) {
    const row = getOperatorAuthRow();
    const expectedVersion = row?.token_version ?? 1;
    if (claims.ver === expectedVersion) {
      return { role: 'operator', deviceId: null };
    }
    return null;
  }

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

export function requireAuth(req: Request, res: Response, next: NextFunction): void {
  const authHeader = req.headers.authorization;
  const token =
    authHeader && authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : null;
  const principal = authenticateBearerToken(token);
  if (!principal) {
    res.status(401).json({ error: 'Authentication required' });
    return;
  }
  (req as Request & { authPrincipal: AuthPrincipal }).authPrincipal = principal;
  next();
}

export function requireOperator(req: Request, res: Response, next: NextFunction): void {
  const principal = getPrincipal(req);
  if (!principal || principal.role !== 'operator') {
    res.status(403).json({ error: 'Operator privileges required for this action' });
    return;
  }
  next();
}

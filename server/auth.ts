import type { Request, Response, NextFunction } from 'express';
import { db } from './db.ts';
import {
  extractBearerFromHeader,
  hashPasscode,
  hashToken,
  signOperatorToken,
  verifyEnvPasscode,
  verifyOperatorToken,
  verifyPasscode,
} from './security.ts';

export interface AuthPrincipal {
  role: 'operator' | 'device';
  deviceId: string | null;
}

export type OperatorAuthMode = 'env' | 'claimed' | 'unclaimed';

export interface OperatorAuthState {
  mode: OperatorAuthMode;
  initialized: boolean;
  email: string | null;
}

interface OperatorAuthRow {
  id: number;
  operator_email: string | null;
  passcode_hash: string;
  token_version: number;
  updated_at: string;
}

// Tracks session revocation version when TURBOFETCH_OPERATOR_PASSCODE is supplied via env
// without a database row, and keeps a monotonic floor across DB rows.
let envTokenVersionFloor = 1;

function getEnvPasscode(): string | null {
  const raw = process.env.TURBOFETCH_OPERATOR_PASSCODE;
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  return trimmed.length > 0 ? trimmed : null;
}

function getOperatorAuthRow(): OperatorAuthRow | undefined {
  return db
    .prepare('SELECT id, operator_email, passcode_hash, token_version, updated_at FROM operator_auth WHERE id = 1')
    .get() as OperatorAuthRow | undefined;
}

export function getCurrentOperatorTokenVersion(): number {
  if (getEnvPasscode() !== null) {
    return envTokenVersionFloor;
  }
  const row = getOperatorAuthRow();
  return row?.token_version ?? 1;
}

export function getOperatorAuthState(): OperatorAuthState {
  const row = getOperatorAuthRow();
  if (getEnvPasscode() !== null) {
    return {
      mode: 'env',
      initialized: true,
      email: row?.operator_email ?? null,
    };
  }
  if (row?.passcode_hash) {
    return {
      mode: 'claimed',
      initialized: true,
      email: row.operator_email ?? null,
    };
  }
  return {
    mode: 'unclaimed',
    initialized: false,
    email: null,
  };
}

export function setupInitialOperatorPasscode(
  passcode: string,
  email?: string | null
): { ok: true; token: string; mode: 'claimed' } | { ok: false; status: number; error: string } {
  if (getEnvPasscode() !== null) {
    return {
      ok: false,
      status: 409,
      error: 'Operator passcode is configured via server environment; initial web setup is disabled.',
    };
  }

  if (typeof passcode !== 'string' || passcode.length < 8 || passcode.length > 256) {
    return {
      ok: false,
      status: 400,
      error: 'Operator passcode must be between 8 and 256 characters.',
    };
  }

  const sanitizedEmail =
    typeof email === 'string' && email.trim()
      ? email.trim().slice(0, 160).toLowerCase()
      : null;

  const passcodeHash = hashPasscode(passcode);
  const now = new Date().toISOString();

  const txResult = db.transaction((): { ok: true; version: number } | { ok: false } => {
    const existing = db.prepare('SELECT id FROM operator_auth WHERE id = 1').get();
    if (existing) {
      return { ok: false };
    }
    const version = 1;
    db.prepare(`
      INSERT INTO operator_auth (id, operator_email, passcode_hash, token_version, updated_at)
      VALUES (1, ?, ?, ?, ?)
    `).run(sanitizedEmail, passcodeHash, version, now);
    return { ok: true, version };
  })();

  if (!txResult.ok) {
    return {
      ok: false,
      status: 409,
      error: 'Operator access is already initialized. Sign in with your operator passcode.',
    };
  }

  return {
    ok: true,
    token: signOperatorToken(txResult.version),
    mode: 'claimed',
  };
}

export function verifyOperatorPasscode(passcode: string): boolean {
  if (typeof passcode !== 'string' || passcode.length === 0 || passcode.length > 256) {
    return false;
  }
  const envPasscode = getEnvPasscode();
  if (envPasscode !== null) {
    return verifyEnvPasscode(passcode, envPasscode);
  }
  const row = getOperatorAuthRow();
  if (!row?.passcode_hash) {
    return false;
  }
  return verifyPasscode(passcode, row.passcode_hash);
}

export function issueOperatorSessionToken(): string {
  return signOperatorToken(getCurrentOperatorTokenVersion());
}

export function revokeOperatorSessions(): void {
  const now = new Date().toISOString();
  if (getEnvPasscode() !== null) {
    envTokenVersionFloor += 1;
  }
  db.prepare('UPDATE operator_auth SET token_version = token_version + 1, updated_at = ? WHERE id = 1').run(
    now
  );
}

export function authenticateOperatorToken(token: string | null | undefined): AuthPrincipal | null {
  if (!token || !token.startsWith('tf_op.')) return null;

  const state = getOperatorAuthState();
  if (state.mode === 'unclaimed') {
    return null;
  }

  const claims = verifyOperatorToken(token);
  if (!claims) return null;

  if (claims.ver < getCurrentOperatorTokenVersion()) {
    return null;
  }

  return { role: 'operator', deviceId: null };
}

export function authenticateDeviceToken(token: string | null | undefined): AuthPrincipal | null {
  if (!token || token.startsWith('tf_op.')) return null;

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

export function authenticateToken(token: string | null | undefined): AuthPrincipal | null {
  if (!token) return null;
  return authenticateOperatorToken(token) ?? authenticateDeviceToken(token);
}

export function getPrincipal(req: Request): AuthPrincipal | undefined {
  return (req as Request & { authPrincipal?: AuthPrincipal }).authPrincipal;
}

export function canAccessJob(principal: AuthPrincipal | undefined, jobDeviceId: unknown): boolean {
  if (!principal) return false;
  if (principal.role === 'operator') return true;
  return typeof jobDeviceId === 'string' && principal.deviceId !== null && jobDeviceId === principal.deviceId;
}

/**
 * Enforces explicit Bearer token verification on every protected route.
 * Missing, malformed, expired, or revoked credentials are always rejected with 401.
 */
export function requireAuth(req: Request, res: Response, next: NextFunction): void {
  const token = extractBearerFromHeader(req.headers.authorization);
  if (!token) {
    res.status(401).json({ error: 'Authentication required. Supply a valid Bearer token.' });
    return;
  }

  const principal = authenticateToken(token);
  if (!principal) {
    res.status(401).json({ error: 'Invalid, expired, or revoked authentication token.' });
    return;
  }

  (req as Request & { authPrincipal: AuthPrincipal }).authPrincipal = principal;
  next();
}

export function requireOperator(req: Request, res: Response, next: NextFunction): void {
  const principal = getPrincipal(req);
  if (!principal || principal.role !== 'operator') {
    res.status(403).json({ error: 'Operator privileges are required for this action.' });
    return;
  }
  next();
}

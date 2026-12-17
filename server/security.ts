import dns from 'dns/promises';
import net from 'net';
import crypto from 'crypto';
import type { Request, Response, NextFunction } from 'express';

const BLOCKED_HOSTNAMES = new Set([
  'localhost',
  'localhost.localdomain',
  'metadata.google.internal',
  'metadata',
  'instance-data',
]);

// Ephemeral fallback ensures server starts cleanly in preview without hardcoded secrets,
// while production deployments set TURBOFETCH_SESSION_SECRET in server environment.
const SESSION_SECRET =
  process.env.TURBOFETCH_SESSION_SECRET && process.env.TURBOFETCH_SESSION_SECRET.length >= 16
    ? process.env.TURBOFETCH_SESSION_SECRET
    : crypto.randomBytes(32).toString('hex');

export function isPrivateOrReservedIp(ip: string): boolean {
  if (!net.isIP(ip)) return true;

  const normalized = ip.startsWith('::ffff:') ? ip.slice(7) : ip;

  if (net.isIPv4(normalized)) {
    const parts = normalized.split('.').map(Number);
    if (parts.length !== 4 || parts.some((n) => Number.isNaN(n) || n < 0 || n > 255)) return true;
    const [a, b] = parts;
    if (a === 0) return true; // 0.0.0.0/8
    if (a === 10) return true; // 10.0.0.0/8
    if (a === 100 && b >= 64 && b <= 127) return true; // 100.64.0.0/10 CGNAT
    if (a === 127) return true; // 127.0.0.0/8 loopback
    if (a === 169 && b === 254) return true; // 169.254.0.0/16 link-local & cloud metadata
    if (a === 172 && b >= 16 && b <= 31) return true; // 172.16.0.0/12
    if (a === 192 && b === 168) return true; // 192.168.0.0/16
    if (a >= 224) return true; // multicast & reserved
    return false;
  }

  const lower = normalized.toLowerCase();
  if (lower === '::' || lower === '::1') return true;
  if (
    lower.startsWith('fe80:') ||
    lower.startsWith('fc') ||
    lower.startsWith('fd') ||
    lower.startsWith('ff')
  ) {
    return true;
  }
  return false;
}

export async function validateSafePublicUrl(
  rawUrl: string
): Promise<{ ok: true; url: URL } | { ok: false; reason: string; status: number }> {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl.trim());
  } catch {
    return { ok: false, reason: 'Malformed URL syntax', status: 400 };
  }

  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    return { ok: false, reason: 'Only http:// and https:// protocols are allowed', status: 400 };
  }

  if (parsed.username || parsed.password) {
    return {
      ok: false,
      reason: 'Embedded URL credentials are not allowed; use authenticated headers',
      status: 400,
    };
  }

  const hostname = parsed.hostname.toLowerCase();
  if (
    !hostname ||
    BLOCKED_HOSTNAMES.has(hostname) ||
    hostname.endsWith('.local') ||
    hostname.endsWith('.internal')
  ) {
    return { ok: false, reason: 'Blocked internal, loopback, or metadata hostname', status: 403 };
  }

  if (net.isIP(hostname)) {
    if (isPrivateOrReservedIp(hostname)) {
      return { ok: false, reason: 'Direct private or reserved IP targets are blocked', status: 403 };
    }
    return { ok: true, url: parsed };
  }

  try {
    const records = await dns.lookup(hostname, { all: true });
    if (records.length === 0) {
      return { ok: false, reason: 'DNS lookup returned no addresses', status: 400 };
    }
    for (const rec of records) {
      if (isPrivateOrReservedIp(rec.address)) {
        return {
          ok: false,
          reason: 'Hostname resolves to a blocked private or link-local IP range',
          status: 403,
        };
      }
    }
  } catch {
    return { ok: false, reason: 'Could not resolve target hostname via DNS', status: 400 };
  }

  return { ok: true, url: parsed };
}

export function isValidLocalEngineUrl(raw: string): boolean {
  try {
    const u = new URL(raw.trim());
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return false;
    const host = u.hostname.toLowerCase();
    return host === '127.0.0.1' || host === 'localhost' || host === '::1';
  } catch {
    return false;
  }
}

export function isValidCentralServerUrl(raw: string): boolean {
  try {
    const u = new URL(raw.trim());
    if (u.protocol === 'https:') return Boolean(u.hostname);
    if (u.protocol === 'http:') {
      const host = u.hostname.toLowerCase();
      return host === '127.0.0.1' || host === 'localhost';
    }
    return false;
  } catch {
    return false;
  }
}

export function isValidGitHubUrl(raw: string): boolean {
  const trimmed = raw.trim();
  if (!trimmed) return true;
  try {
    const u = new URL(trimmed);
    if (u.protocol !== 'https:') return false;
    const host = u.hostname.toLowerCase();
    if (host !== 'github.com' && host !== 'www.github.com') return false;
    return /^\/[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})(?:\/[A-Za-z0-9._-]+)?\/?$/.test(u.pathname);
  } catch {
    return false;
  }
}

export function sanitizeFilename(raw: string): string {
  const base = raw.split('/').pop()?.split('\\').pop() || '';
  const cleaned = base.replace(/[<>:"/\\|?*\x00-\x1f]/g, '_').trim();
  return cleaned.slice(0, 240) || 'download.bin';
}

export function sanitizeDirectoryPath(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed || trimmed.includes('..') || /[\x00-\x1f]/.test(trimmed)) {
    return '~/Downloads/TurboFetch';
  }
  return trimmed.slice(0, 500);
}

export function hashToken(token: string): string {
  return crypto.createHash('sha256').update(token).digest('hex');
}

export function hashPasscode(passcode: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(passcode, salt, 64).toString('hex');
  return `scrypt$${salt}$${derived}`;
}

export function verifyPasscode(passcode: string, stored: string): boolean {
  if (!stored.startsWith('scrypt$')) return false;
  const parts = stored.split('$');
  if (parts.length !== 3) return false;
  const [, salt, expectedHex] = parts;
  if (!salt || !expectedHex) return false;
  const actualBuf = crypto.scryptSync(passcode, salt, 64);
  const expectedBuf = Buffer.from(expectedHex, 'hex');
  if (actualBuf.length !== expectedBuf.length) return false;
  return crypto.timingSafeEqual(actualBuf, expectedBuf);
}

export function verifyEnvPasscode(candidate: string, configuredPasscode: string): boolean {
  const candDigest = crypto.createHash('sha256').update(candidate).digest();
  const confDigest = crypto.createHash('sha256').update(configuredPasscode).digest();
  return crypto.timingSafeEqual(candDigest, confDigest);
}

export interface OperatorTokenClaims {
  sub: 'operator';
  ver: number;
  iat: number;
  exp: number;
}

export function signOperatorToken(tokenVersion: number, ttlSeconds = 12 * 3600): string {
  const nowSec = Math.floor(Date.now() / 1000);
  const payload: OperatorTokenClaims = {
    sub: 'operator',
    ver: tokenVersion,
    iat: nowSec,
    exp: nowSec + ttlSeconds,
  };
  const payloadB64 = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  const sig = crypto.createHmac('sha256', SESSION_SECRET).update(payloadB64).digest('base64url');
  return `tf_op.${payloadB64}.${sig}`;
}

export function verifyOperatorToken(token: string): OperatorTokenClaims | null {
  if (!token.startsWith('tf_op.')) return null;
  const parts = token.split('.');
  if (parts.length !== 3) return null;
  const [, payloadB64, sigB64] = parts;
  if (!payloadB64 || !sigB64) return null;
  const expectedSig = crypto
    .createHmac('sha256', SESSION_SECRET)
    .update(payloadB64)
    .digest('base64url');
  const actualBuf = Buffer.from(sigB64, 'utf8');
  const expectedBuf = Buffer.from(expectedSig, 'utf8');
  if (actualBuf.length !== expectedBuf.length) return null;
  if (!crypto.timingSafeEqual(actualBuf, expectedBuf)) return null;

  try {
    const parsed = JSON.parse(Buffer.from(payloadB64, 'base64url').toString('utf8')) as OperatorTokenClaims;
    if (parsed.sub !== 'operator' || typeof parsed.ver !== 'number' || typeof parsed.exp !== 'number') {
      return null;
    }
    if (Math.floor(Date.now() / 1000) > parsed.exp) return null;
    return parsed;
  } catch {
    return null;
  }
}

export function extractBearerFromHeader(headerValue: string | undefined): string | null {
  if (!headerValue || !headerValue.startsWith('Bearer ')) return null;
  const token = headerValue.slice(7).trim();
  return token || null;
}

export function apiRateLimiter(maxPerMinute = 120) {
  const rateBuckets = new Map<string, number[]>();

  return (req: Request, res: Response, next: NextFunction): void => {
    const key = `${req.baseUrl || ''}:${req.ip || 'local'}`;
    const now = Date.now();
    const cutoff = now - 60_000;

    if (rateBuckets.size > 2000) {
      for (const [k, timestamps] of rateBuckets.entries()) {
        if (timestamps.every((ts) => ts <= cutoff)) {
          rateBuckets.delete(k);
        }
      }
    }

    const list = (rateBuckets.get(key) || []).filter((ts) => ts > cutoff);
    if (list.length >= maxPerMinute) {
      res.status(429).json({ error: 'Rate limit exceeded. Please retry shortly.' });
      return;
    }
    list.push(now);
    rateBuckets.set(key, list);
    next();
  };
}

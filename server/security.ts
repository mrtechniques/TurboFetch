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

export function isPrivateOrReservedIp(ip: string): boolean {
  if (!net.isIP(ip)) return true;

  // Handle IPv4-mapped IPv6 addresses like ::ffff:127.0.0.1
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
  if (lower.startsWith('fe80:') || lower.startsWith('fc') || lower.startsWith('fd') || lower.startsWith('ff')) {
    return true;
  }
  return false;
}

export async function validateSafePublicUrl(rawUrl: string): Promise<{ ok: true; url: URL } | { ok: false; reason: string; status: number }> {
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
    return { ok: false, reason: 'Embedded URL credentials are not allowed; use authenticated headers', status: 400 };
  }

  const hostname = parsed.hostname.toLowerCase();
  if (!hostname || BLOCKED_HOSTNAMES.has(hostname) || hostname.endsWith('.local') || hostname.endsWith('.internal')) {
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
        return { ok: false, reason: 'Hostname resolves to a blocked private or link-local IP range', status: 403 };
      }
    }
  } catch {
    return { ok: false, reason: 'Could not resolve target hostname via DNS', status: 400 };
  }

  return { ok: true, url: parsed };
}

export function sanitizeFilename(raw: string): string {
  const base = raw.split('/').pop()?.split('\\').pop() || '';
  const cleaned = base.replace(/[<>:"/\\|?*\x00-\x1f]/g, '_').trim();
  return cleaned.slice(0, 240) || 'download.bin';
}

export function sanitizeDirectoryPath(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed || trimmed.includes('..') || trimmed.includes('\0')) {
    return '~/Downloads/TurboFetch';
  }
  return trimmed.slice(0, 500);
}

export function hashToken(token: string): string {
  return crypto.createHash('sha256').update(token).digest('hex');
}

const rateBuckets = new Map<string, number[]>();

export function apiRateLimiter(maxPerMinute = 120) {
  return (req: Request, res: Response, next: NextFunction): void => {
    const key = req.ip || 'local';
    const now = Date.now();
    const cutoff = now - 60_000;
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

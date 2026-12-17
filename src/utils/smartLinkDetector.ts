export type LinkDetectionReason =
  | 'direct_extension'
  | 'download_query'
  | 'release_or_cdn_path'
  | 'signed_download_url'
  | 'manual_url';

export interface SmartLinkDetectionResult {
  detected: boolean;
  url: string;
  normalizedKey: string;
  redactedDisplayUrl: string;
  suggestedFilename: string;
  hasAuthParams: boolean;
  reason?: LinkDetectionReason;
  rejectReason?: string;
}

const DOWNLOADABLE_EXTENSIONS = new Set([
  '.zip', '.rar', '.7z', '.tar', '.gz', '.bz2', '.xz', '.zst', '.tgz',
  '.mp4', '.mkv', '.avi', '.mov', '.webm', '.flv', '.ts', '.m4v',
  '.mp3', '.wav', '.flac', '.aac', '.ogg', '.m4a',
  '.pdf', '.doc', '.docx', '.xls', '.xlsx', '.ppt', '.pptx', '.txt', '.csv', '.rtf', '.odt',
  '.jpg', '.jpeg', '.png', '.gif', '.webp', '.svg',
  '.exe', '.msi', '.apk', '.deb', '.rpm', '.dmg', '.appimage', '.iso', '.img', '.bin',
  '.m3u8', '.mpd',
]);

const SENSITIVE_QUERY_KEYS = new Set([
  'token',
  'access_token',
  'auth',
  'authorization',
  'key',
  'apikey',
  'api_key',
  'secret',
  'password',
  'passwd',
  'sig',
  'signature',
  'x-amz-signature',
  'x-amz-credential',
  'x-amz-security-token',
  'sas',
  'se',
  'sp',
  'sv',
  'sr',
  'expires',
]);

const DOWNLOAD_QUERY_KEYS = new Set([
  'download',
  'dl',
  'filename',
  'file',
  'response-content-disposition',
  'attachment',
  'export',
]);

const BLOCKED_HOSTS = new Set([
  'localhost',
  'localhost.localdomain',
  'metadata.google.internal',
  'metadata',
  'instance-data',
]);

function isPrivateIpv4OrLoopback(hostname: string): boolean {
  const lower = hostname.toLowerCase();
  if (BLOCKED_HOSTS.has(lower) || lower.endsWith('.local') || lower.endsWith('.internal')) {
    return true;
  }
  if (lower === '::1' || lower === '::' || lower.startsWith('[::1]')) {
    return true;
  }
  const m = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(lower);
  if (!m) return false;
  const nums = m.slice(1).map(Number);
  if (nums.some((n) => n < 0 || n > 255)) return true;
  const [a, b] = nums;
  if (a === 0 || a === 10 || a === 127) return true;
  if (a === 169 && b === 254) return true;
  if (a === 172 && b >= 16 && b <= 31) return true;
  if (a === 192 && b === 168) return true;
  if (a === 100 && b >= 64 && b <= 127) return true;
  return a >= 224;
}

/**
 * Redacts credentials and signed query tokens from URLs before showing in logs,
 * capture banners, or audit output, while never mutating the underlying download URL.
 */
export function sanitizeUrlForDisplay(rawUrl: string): { redacted: string; hasAuthParams: boolean } {
  try {
    const parsed = new URL(rawUrl);
    let hasAuthParams = Boolean(parsed.username || parsed.password);
    parsed.username = '';
    parsed.password = '';

    const redactedParams = new URLSearchParams();
    for (const [k, v] of parsed.searchParams.entries()) {
      const lower = k.toLowerCase();
      if (SENSITIVE_QUERY_KEYS.has(lower) || lower.includes('token') || lower.includes('secret')) {
        hasAuthParams = true;
        redactedParams.set(k, '[REDACTED]');
      } else {
        redactedParams.set(k, v);
      }
    }
    const qs = redactedParams.toString();
    const base = `${parsed.protocol}//${parsed.host}${parsed.pathname}${qs ? `?${qs}` : ''}`;
    return { redacted: base, hasAuthParams };
  } catch {
    return { redacted: '[invalid-url]', hasAuthParams: false };
  }
}

export function extractFilenameFromUrl(parsed: URL): string {
  const fromQuery =
    parsed.searchParams.get('filename') ||
    parsed.searchParams.get('file') ||
    parsed.searchParams.get('response-content-disposition');
  if (fromQuery) {
    const match = /filename\*?=(?:UTF-8'')?"?([^";]+)"?/i.exec(fromQuery);
    const candidate = match ? match[1] : fromQuery;
    const cleaned = candidate.split('/').pop()?.split('\\').pop()?.replace(/[<>:"/\\|?*\x00-\x1f]/g, '_').trim();
    if (cleaned) return cleaned.slice(0, 180);
  }
  const pathLast = decodeURIComponent(parsed.pathname.split('/').pop() || '');
  const cleanedPath = pathLast.replace(/[<>:"/\\|?*\x00-\x1f]/g, '_').trim();
  return cleanedPath ? cleanedPath.slice(0, 180) : 'download.bin';
}

export function classifySmartLink(
  rawText: string,
  options: { manualCheck?: boolean } = {}
): SmartLinkDetectionResult {
  const trimmed = rawText.trim();
  const empty = (rejectReason: string): SmartLinkDetectionResult => ({
    detected: false,
    url: '',
    normalizedKey: '',
    redactedDisplayUrl: '',
    suggestedFilename: '',
    hasAuthParams: false,
    rejectReason,
  });

  if (!trimmed || trimmed.length > 2048 || /\s/.test(trimmed)) {
    return empty('Clipboard text is empty, multi-word, or not a standalone URL');
  }

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return empty('Clipboard text is not a valid URL');
  }

  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    return empty(`Unsupported protocol (${parsed.protocol})`);
  }

  if (parsed.username || parsed.password) {
    return empty('URLs with embedded username/password credentials are blocked');
  }

  if (isPrivateIpv4OrLoopback(parsed.hostname)) {
    return empty('Internal, loopback, or private network URLs are ignored');
  }

  const { redacted, hasAuthParams } = sanitizeUrlForDisplay(parsed.href);
  const normalizedKey = `${parsed.origin}${parsed.pathname}${parsed.search}`;
  const lowerPath = parsed.pathname.toLowerCase();
  const extMatch = /(\.[a-z0-9]{1,8})$/.exec(lowerPath);
  const ext = extMatch ? extMatch[1] : '';
  const suggestedFilename = extractFilenameFromUrl(parsed);

  let reason: LinkDetectionReason | undefined;

  if (ext && DOWNLOADABLE_EXTENSIONS.has(ext)) {
    reason = 'direct_extension';
  } else {
    for (const [key, val] of parsed.searchParams.entries()) {
      const lk = key.toLowerCase();
      if (DOWNLOAD_QUERY_KEYS.has(lk) || (lk === 'export' && val.toLowerCase() === 'download')) {
        reason = 'download_query';
        break;
      }
      if (lk === 'format' && DOWNLOADABLE_EXTENSIONS.has(`.${val.toLowerCase()}`)) {
        reason = 'download_query';
        break;
      }
    }
  }

  if (!reason) {
    if (
      /\/(download|downloads|releases\/download|archive|raw|get|export|uc|asset|artifact)(\/|$)/i.test(
        parsed.pathname
      )
    ) {
      reason = 'release_or_cdn_path';
    } else if (hasAuthParams && ext !== '.html' && ext !== '.htm' && parsed.pathname !== '/') {
      reason = 'signed_download_url';
    } else if (options.manualCheck) {
      reason = 'manual_url';
    }
  }

  if (!reason) {
    return {
      detected: false,
      url: parsed.href,
      normalizedKey,
      redactedDisplayUrl: redacted,
      suggestedFilename,
      hasAuthParams,
      rejectReason: 'Standard webpage URL ignored by automatic Smart Link Detection',
    };
  }

  return {
    detected: true,
    url: parsed.href,
    normalizedKey,
    redactedDisplayUrl: redacted,
    suggestedFilename,
    hasAuthParams,
    reason,
  };
}

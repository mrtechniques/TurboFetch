function isLoopbackHost(hostname: string): boolean {
  const lower = hostname.toLowerCase();
  return lower === 'localhost' || lower === '127.0.0.1' || lower === '::1' || lower === '[::1]';
}

function normalizeApiBaseUrl(raw: string | undefined): { value: string; error: string | null } {
  const trimmed = (raw || '').trim();
  if (!trimmed) {
    return { value: '', error: null };
  }

  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
      return {
        value: '',
        error: 'VITE_API_BASE_URL must use https:// (or http:// for localhost development).',
      };
    }

    const isBrowserHttps =
      typeof window !== 'undefined' && window.location.protocol === 'https:';
    if ((import.meta.env.PROD || isBrowserHttps) && parsed.protocol === 'http:' && !isLoopbackHost(parsed.hostname)) {
      return {
        value: '',
        error: 'VITE_API_BASE_URL must use https:// in production.',
      };
    }

    const cleanPath = parsed.pathname.replace(/\/+$/, '').replace(/\/api\/v1$/i, '');
    return {
      value: `${parsed.origin}${cleanPath}`,
      error: null,
    };
  } catch {
    return {
      value: '',
      error: 'VITE_API_BASE_URL is not a valid URL.',
    };
  }
}

function normalizeWsUrl(
  rawWs: string | undefined,
  normalizedApiBase: string
): { value: string | null; error: string | null } {
  const trimmed = (rawWs || '').trim();

  if (trimmed) {
    try {
      const parsed = new URL(trimmed);
      if (parsed.protocol !== 'wss:' && parsed.protocol !== 'ws:') {
        return {
          value: null,
          error: 'VITE_WS_URL must use wss:// (or ws:// for localhost development).',
        };
      }

      const isBrowserHttps =
        typeof window !== 'undefined' && window.location.protocol === 'https:';
      if ((import.meta.env.PROD || isBrowserHttps) && parsed.protocol === 'ws:' && !isLoopbackHost(parsed.hostname)) {
        return {
          value: null,
          error: 'VITE_WS_URL must use wss:// in production.',
        };
      }

      const pathname = parsed.pathname === '/' || !parsed.pathname ? '/ws' : parsed.pathname.replace(/\/+$/, '');
      return {
        value: `${parsed.protocol}//${parsed.host}${pathname}${parsed.search}`,
        error: null,
      };
    } catch {
      return {
        value: null,
        error: 'VITE_WS_URL is not a valid WebSocket URL.',
      };
    }
  }

  if (normalizedApiBase) {
    try {
      const apiParsed = new URL(normalizedApiBase);
      const wsProtocol = apiParsed.protocol === 'https:' ? 'wss:' : 'ws:';
      const basePath = apiParsed.pathname.replace(/\/+$/, '');
      return {
        value: `${wsProtocol}//${apiParsed.host}${basePath}/ws`,
        error: null,
      };
    } catch {
      return { value: null, error: null };
    }
  }

  if (typeof window !== 'undefined') {
    const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    return {
      value: `${protocol}//${window.location.host}/ws`,
      error: null,
    };
  }

  return { value: null, error: null };
}

const apiResolution = normalizeApiBaseUrl(import.meta.env.VITE_API_BASE_URL);
const wsResolution = normalizeWsUrl(import.meta.env.VITE_WS_URL, apiResolution.value);

export const runtimeEnv = {
  apiBaseUrl: apiResolution.value,
  wsBaseUrl: wsResolution.value,
  configError: apiResolution.error || wsResolution.error,
  isProduction: import.meta.env.PROD,
};

export function buildApiUrl(apiPath: string): string {
  const normalizedPath = apiPath.startsWith('/') ? apiPath : `/${apiPath}`;
  if (runtimeEnv.apiBaseUrl) {
    return `${runtimeEnv.apiBaseUrl}${normalizedPath}`;
  }
  return normalizedPath;
}

export function buildWebSocketUrl(token?: string | null): string | null {
  if (!runtimeEnv.wsBaseUrl) return null;
  if (!token || !token.trim()) return runtimeEnv.wsBaseUrl;
  const separator = runtimeEnv.wsBaseUrl.includes('?') ? '&' : '?';
  return `${runtimeEnv.wsBaseUrl}${separator}token=${encodeURIComponent(token.trim())}`;
}

import { getCurrentLanguage, translateApiError } from './i18n';

export const API_BASE =
  process.env.NEXT_PUBLIC_API_BASE_URL || 'http://localhost:4000/api';

// Held strictly in JS memory — NEVER stored in localStorage or sessionStorage
let memoryCsrfToken = '';

export function setMemoryCsrfToken(token: string) {
  memoryCsrfToken = token;
}

export function getMemoryCsrfToken(): string {
  return memoryCsrfToken;
}

export class ApiError extends Error {
  status: number;
  code: string;
  detail?: string;
  details?: unknown;

  constructor(status: number, code: string, message: string, details?: unknown, detail?: string) {
    super(message);
    this.status = status;
    this.code = code;
    this.detail = detail;
    this.details = details;
  }
}

/**
 * Global must-change-password interceptor.
 * When any authenticated request returns MUST_CHANGE_PASSWORD the browser
 * is redirected to /change-password so the user completes the mandatory change.
 * This avoids every individual page needing to handle the code.
 */
function handleGlobalErrorCodes(error: ApiError): void {
  if (
    error.code === 'MUST_CHANGE_PASSWORD' &&
    typeof window !== 'undefined' &&
    !window.location.pathname.includes('/change-password') &&
    !window.location.pathname.includes('/logout')
  ) {
    window.location.replace('/change-password');
  }
}

export async function apiFetch<T>(
  path: string,
  options: RequestInit = {}
): Promise<T> {
  const method = (options.method || 'GET').toUpperCase();
  const headers = new Headers(options.headers || {});

  if (!headers.has('Content-Type') && options.body) {
    headers.set('Content-Type', 'application/json');
  }
  if (!headers.has('x-amhsms-lang')) {
    headers.set('x-amhsms-lang', getCurrentLanguage());
  }
  if (['POST', 'PUT', 'PATCH', 'DELETE'].includes(method) && memoryCsrfToken) {
    headers.set('x-csrf-token', memoryCsrfToken);
  }

  const res = await fetch(`${API_BASE}${path}`, {
    ...options,
    method,
    headers,
    credentials: 'include',
  });

  if (!res.ok) {
    let body: { error?: string; code?: string; detail?: string; details?: unknown } = {};
    try {
      body = (await res.json()) as { error?: string; code?: string; detail?: string; details?: unknown };
    } catch {
      // non-json error
    }
    const rawDetail = typeof body.detail === 'string' ? body.detail : undefined;
    const localizedMsg = translateApiError(body.code, body.error, undefined, rawDetail);
    const resolvedCode = body.code || (res.status === 401 ? 'UNAUTHENTICATED' : res.status === 403 ? 'FORBIDDEN' : 'API_ERROR');
    if (res.status === 401 && typeof window !== 'undefined' && !path.startsWith('/auth/login')) {
      window.dispatchEvent(
        new CustomEvent('amhsms:unauthorized', { detail: { code: resolvedCode, path } })
      );
    }
    const err = new ApiError(
      res.status,
      resolvedCode,
      localizedMsg || `Request failed with status ${res.status}`,
      body.details,
      rawDetail
    );
    handleGlobalErrorCodes(err);
    throw err;
  }

  return (await res.json()) as T;
}

export async function apiDownloadBlob(path: string): Promise<{ blob: Blob; filename: string }> {
  const res = await fetch(`${API_BASE}${path}`, {
    method: 'GET',
    headers: { 'x-amhsms-lang': getCurrentLanguage() },
    credentials: 'include',
  });
  if (!res.ok) {
    let body: { error?: string; code?: string } = {};
    try {
      body = (await res.json()) as { error?: string; code?: string };
    } catch {
      // ignore
    }
    throw new ApiError(
      res.status,
      body.code || 'EXPORT_ERROR',
      translateApiError(body.code, body.error) || 'Export failed'
    );
  }
  const cd = res.headers.get('content-disposition') || '';
  const match = cd.match(/filename="([^"]+)"/);
  return {
    blob: await res.blob(),
    filename: match?.[1] || 'AMHSMS_Report',
  };
}

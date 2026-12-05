import type { AuthPrincipal, Env } from '../env';
import {
  base64UrlEncode,
  computeAccessKeyFingerprint,
  timingSafeEqualStrings,
} from '../infrastructure/accessKey';
import { sha256Base64Url } from '../infrastructure/hmac';

export const SESSION_COOKIE_NAME = 'ac_session';
export const CSRF_COOKIE_NAME = 'ac_csrf';
export const PERSISTENT_SESSION_TTL_SECONDS = 30 * 24 * 3600;
export const SHORT_SESSION_TTL_SECONDS = 12 * 3600;
const MAX_SYNC_SKEW_SECONDS = 300;

export function generateRandomToken(byteLength = 32): string {
  const bytes = crypto.getRandomValues(new Uint8Array(byteLength));
  return base64UrlEncode(bytes);
}

export function parseCookies(cookieHeader: string | null): Record<string, string> {
  const result: Record<string, string> = {};
  if (!cookieHeader) return result;
  for (const part of cookieHeader.split(';')) {
    const idx = part.indexOf('=');
    if (idx === -1) continue;
    const key = part.slice(0, idx).trim();
    const value = part.slice(idx + 1).trim();
    if (key) {
      try {
        result[key] = decodeURIComponent(value);
      } catch {
        result[key] = value;
      }
    }
  }
  return result;
}

export function buildCookieString(params: {
  name: string;
  value: string;
  maxAgeSeconds?: number | undefined;
  httpOnly: boolean;
  secure: boolean;
  sameSite?: 'Lax' | 'Strict';
}): string {
  const parts = [
    `${params.name}=${encodeURIComponent(params.value)}`,
    'Path=/',
    `SameSite=${params.sameSite ?? 'Lax'}`,
  ];
  if (typeof params.maxAgeSeconds === 'number') {
    parts.push(`Max-Age=${params.maxAgeSeconds}`);
  }
  if (params.httpOnly) parts.push('HttpOnly');
  if (params.secure) parts.push('Secure');
  return parts.join('; ');
}

export async function createSessionCookies(params: {
  db: D1Database;
  deviceLabel: string;
  userAgent: string;
  ipHint: string;
  isHttps: boolean;
  rememberDevice?: boolean;
  authKeyFp?: string | null;
}): Promise<{ sessionId: string; setCookies: string[] }> {
  const remember = params.rememberDevice ?? true;
  const ttlSeconds = remember ? PERSISTENT_SESSION_TTL_SECONDS : SHORT_SESSION_TTL_SECONDS;
  const rawSessionToken = generateRandomToken(32);
  const csrfToken = generateRandomToken(24);
  const tokenHash = await sha256Base64Url(rawSessionToken);
  const sessionId = crypto.randomUUID();
  const nowIso = new Date().toISOString();
  const expiresAt = new Date(Date.now() + ttlSeconds * 1000).toISOString();

  await params.db
    .prepare(
      `INSERT INTO sessions (id, token_hash, device_label, user_agent, ip_hint, auth_key_fp, expires_at, last_seen_at, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .bind(
      sessionId,
      tokenHash,
      params.deviceLabel.slice(0, 80),
      params.userAgent.slice(0, 180),
      params.ipHint.slice(0, 48),
      params.authKeyFp ?? null,
      expiresAt,
      nowIso,
      nowIso,
    )
    .run();

  const cookieMaxAge = remember ? ttlSeconds : undefined;
  return {
    sessionId,
    setCookies: [
      buildCookieString({
        name: SESSION_COOKIE_NAME,
        value: rawSessionToken,
        maxAgeSeconds: cookieMaxAge,
        httpOnly: true,
        secure: params.isHttps,
        sameSite: 'Lax',
      }),
      buildCookieString({
        name: CSRF_COOKIE_NAME,
        value: csrfToken,
        maxAgeSeconds: cookieMaxAge,
        httpOnly: false,
        secure: params.isHttps,
        sameSite: 'Lax',
      }),
    ],
  };
}

export function clearSessionCookies(isHttps: boolean): string[] {
  return [
    buildCookieString({
      name: SESSION_COOKIE_NAME,
      value: '',
      maxAgeSeconds: 0,
      httpOnly: true,
      secure: isHttps,
    }),
    buildCookieString({
      name: CSRF_COOKIE_NAME,
      value: '',
      maxAgeSeconds: 0,
      httpOnly: false,
      secure: isHttps,
    }),
  ];
}

export async function authenticateLifehubService(
  request: Request,
  env: Env,
): Promise<boolean> {
  const configuredHash = env.LIFEHUB_SERVICE_TOKEN_HASH?.trim();
  if (!configuredHash) return false;
  const authHeader = request.headers.get('Authorization') ?? '';
  const bearer = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
  if (!bearer || bearer.length < 24) return false;
  const candidateHash = await sha256Base64Url(bearer);
  return timingSafeEqualStrings(candidateHash, configuredHash);
}

export async function authenticateRequest(
  request: Request,
  env: Env,
): Promise<AuthPrincipal | null> {
  if (await authenticateLifehubService(request, env)) {
    return { kind: 'lifehub_service' };
  }

  const cookies = parseCookies(request.headers.get('Cookie'));
  const rawToken = cookies[SESSION_COOKIE_NAME];
  if (!rawToken) return null;

  const tokenHash = await sha256Base64Url(rawToken);
  const nowIso = new Date().toISOString();
  const row = await env.DB.prepare(
    `SELECT id, auth_key_fp FROM sessions
     WHERE token_hash = ? AND revoked_at IS NULL AND expires_at > ?`,
  )
    .bind(tokenHash, nowIso)
    .first<{ id: string; auth_key_fp: string | null }>();

  if (!row) return null;

  if (row.auth_key_fp) {
    const currentFp = await computeAccessKeyFingerprint(env);
    if (!currentFp || !timingSafeEqualStrings(row.auth_key_fp, currentFp)) {
      await env.DB.prepare('UPDATE sessions SET revoked_at = ? WHERE id = ? AND revoked_at IS NULL')
        .bind(nowIso, row.id)
        .run();
      return null;
    }
  }

  return {
    kind: 'session',
    sessionId: row.id,
  };
}

export function verifyCsrfAndOrigin(
  request: Request,
  requestUrl: URL,
  principal: AuthPrincipal,
): boolean {
  if (principal.kind === 'lifehub_service') {
    return true;
  }

  const method = request.method.toUpperCase();
  if (method === 'GET' || method === 'HEAD' || method === 'OPTIONS') {
    return true;
  }

  const origin = request.headers.get('Origin');
  if (origin && origin !== requestUrl.origin) {
    return false;
  }

  const cookies = parseCookies(request.headers.get('Cookie'));
  const cookieCsrf = cookies[CSRF_COOKIE_NAME];
  const headerCsrf = request.headers.get('X-CSRF-Token');
  if (!cookieCsrf || !headerCsrf || !timingSafeEqualStrings(cookieCsrf, headerCsrf)) {
    return false;
  }
  return true;
}

export function isLocalDevBypassAllowed(requestUrl: URL, env: Env): boolean {
  const host = requestUrl.hostname.toLowerCase();
  const isLocalHost = host === 'localhost' || host === '127.0.0.1';
  return (
    env.ENVIRONMENT === 'development' &&
    env.AUTH_DEV_BYPASS_ENABLED === 'true' &&
    isLocalHost
  );
}

export interface AuthenticatedDevice {
  deviceId: string;
  deviceName: string;
  status: string;
  pollIntervalSeconds: number;
}

export type DeviceAuthResult =
  | { ok: true; device: AuthenticatedDevice }
  | { ok: false; status: 401 | 409; code: string; message: string };

export async function authenticateDeviceSyncRequest(
  request: Request,
  env: Env,
  options?: { requireReplayHeaders?: boolean },
): Promise<DeviceAuthResult> {
  const authHeader = request.headers.get('Authorization') ?? '';
  const bearer = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
  const deviceIdHeader = (request.headers.get('X-Device-Id') ?? '').trim();

  if (!bearer || bearer.length < 24 || !deviceIdHeader) {
    return {
      ok: false,
      status: 401,
      code: 'DEVICE_UNAUTHORIZED',
      message: 'Thiếu thông tin xác thực thiết bị đồng bộ.',
    };
  }

  const tokenHash = await sha256Base64Url(bearer);
  const device = await env.DB.prepare(
    `SELECT id, device_name, status, poll_interval_seconds, revoked_at
     FROM sync_devices
     WHERE id = ? AND token_hash = ?`,
  )
    .bind(deviceIdHeader, tokenHash)
    .first<{
      id: string;
      device_name: string;
      status: string;
      poll_interval_seconds: number;
      revoked_at: string | null;
    }>();

  if (!device || device.revoked_at !== null || device.status === 'revoked') {
    return {
      ok: false,
      status: 401,
      code: 'DEVICE_REVOKED_OR_INVALID',
      message: 'Thiết bị đồng bộ không hợp lệ hoặc đã bị thu hồi.',
    };
  }

  if (options?.requireReplayHeaders !== false) {
    const tsRaw = (request.headers.get('X-Sync-Timestamp') ?? '').trim();
    const nonce = (request.headers.get('X-Sync-Nonce') ?? '').trim();
    if (!tsRaw || !nonce || nonce.length < 12 || nonce.length > 96) {
      return {
        ok: false,
        status: 401,
        code: 'MISSING_REPLAY_HEADERS',
        message: 'Thiếu timestamp hoặc nonce chống phát lại.',
      };
    }

    const tsSec = Number(tsRaw);
    const nowSec = Math.floor(Date.now() / 1000);
    if (!Number.isFinite(tsSec) || Math.abs(nowSec - tsSec) > MAX_SYNC_SKEW_SECONDS) {
      return {
        ok: false,
        status: 401,
        code: 'STALE_SYNC_TIMESTAMP',
        message: 'Timestamp đồng bộ nằm ngoài cửa sổ cho phép.',
      };
    }

    const insertNonce = await env.DB.prepare(
      `INSERT OR IGNORE INTO sync_nonces (nonce, device_id, created_at_ms)
       VALUES (?, ?, ?)`,
    )
      .bind(nonce, device.id, Date.now())
      .run();

    if ((insertNonce.meta.changes ?? 0) === 0) {
      return {
        ok: false,
        status: 409,
        code: 'REPLAY_DETECTED',
        message: 'Nonce đồng bộ đã được sử dụng trước đó.',
      };
    }
  }

  return {
    ok: true,
    device: {
      deviceId: device.id,
      deviceName: device.device_name,
      status: device.status,
      pollIntervalSeconds: device.poll_interval_seconds,
    },
  };
}

import { z } from 'zod';
import type { AuthPrincipal, Env } from '../env';
import {
  computeAccessKeyFingerprint,
  isAccessKeyConfigured,
  verifyAccessKey,
} from '../infrastructure/accessKey';
import { sha256Base64Url } from '../infrastructure/hmac';
import {
  authenticateRequest,
  clearSessionCookies,
  createSessionCookies,
  generateRandomToken,
  isLocalDevBypassAllowed,
} from '../middleware/auth';
import { checkRateLimit, peekRateLimit, resetRateLimit } from '../middleware/rateLimit';
import { errorResponse, jsonResponse } from '../middleware/securityHeaders';

const PAIR_ALPHABET = '23456789ABCDEFGHJKMNPQRSTUVWXYZ';

function generatePairingCode(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(8));
  let code = '';
  for (let i = 0; i < 8; i += 1) {
    code += PAIR_ALPHABET[bytes[i]! % PAIR_ALPHABET.length];
  }
  return `${code.slice(0, 4)}-${code.slice(4)}`;
}

function inferDeviceLabel(userAgent: string): string {
  if (/iPhone/i.test(userAgent)) return 'iPhone';
  if (/iPad/i.test(userAgent)) return 'iPad';
  if (/Android/i.test(userAgent)) return 'Android';
  if (/Windows/i.test(userAgent)) return 'Máy tính Windows';
  if (/Macintosh|Mac OS X/i.test(userAgent)) return 'Máy tính Mac';
  return 'Trình duyệt cá nhân';
}

export async function handlePublicAuthRoutes(
  request: Request,
  url: URL,
  env: Env,
): Promise<Response | null> {
  if (url.pathname === '/api/v1/auth/status' && request.method === 'GET') {
    const principal = await authenticateRequest(request, env);
    return jsonResponse({
      authenticated: Boolean(principal),
      accessKeyEnabled: isAccessKeyConfigured(env),
      lifehubSsoEnabled: Boolean(env.LIFEHUB_SERVICE_TOKEN_HASH?.trim()),
      devLoginEnabled: isLocalDevBypassAllowed(url, env),
      environment: env.ENVIRONMENT ?? 'production',
    });
  }

  if (url.pathname === '/api/v1/auth/access-key' && request.method === 'POST') {
    const origin = request.headers.get('Origin');
    if (origin && origin !== url.origin) {
      return errorResponse('ORIGIN_MISMATCH', 'Nguồn yêu cầu không hợp lệ', 403);
    }

    if (!isAccessKeyConfigured(env)) {
      return errorResponse(
        'ACCESS_KEY_NOT_CONFIGURED',
        'Mã truy cập cá nhân chưa được thiết lập trên máy chủ',
        503,
      );
    }

    const ip = request.headers.get('CF-Connecting-IP') ?? 'local';
    const ipBucket = `ac-key-ip:${ip}`;
    const globalFailBucket = 'ac-key-global-fail';

    const globalLock = await peekRateLimit(env.DB, globalFailBucket, 10, 30 * 60_000);
    if (!globalLock.allowed) {
      const mins = Math.max(1, Math.ceil(globalLock.retryAfterSeconds / 60));
      return jsonResponse(
        {
          error: {
            code: 'LOCKED_OUT',
            message: `Tạm khóa đăng nhập do nhập sai quá nhiều lần. Thử lại sau ${mins} phút.`,
          },
        },
        429,
        { 'Retry-After': String(globalLock.retryAfterSeconds) },
      );
    }

    const ipRl = await checkRateLimit(env.DB, ipBucket, 5, 15 * 60_000);
    if (!ipRl.allowed) {
      const mins = Math.max(1, Math.ceil(ipRl.retryAfterSeconds / 60));
      return jsonResponse(
        {
          error: {
            code: 'RATE_LIMITED',
            message: `Bạn đã thử quá nhiều lần. Thử lại sau ${mins} phút.`,
          },
        },
        429,
        { 'Retry-After': String(ipRl.retryAfterSeconds) },
      );
    }

    const body = await request.json().catch(() => null);
    const parsed = z
      .object({
        accessKey: z.string().trim().min(1).max(256),
        rememberDevice: z.boolean().default(true),
        deviceLabel: z.string().trim().min(1).max(60).optional(),
      })
      .safeParse(body);

    if (!parsed.success) {
      return errorResponse('VALIDATION_ERROR', 'Vui lòng nhập mã truy cập hợp lệ', 400);
    }

    const valid = await verifyAccessKey(parsed.data.accessKey, env);
    if (!valid) {
      await checkRateLimit(env.DB, globalFailBucket, 10, 30 * 60_000);
      return errorResponse('INVALID_ACCESS_KEY', 'Mã truy cập không đúng. Vui lòng kiểm tra lại.', 401);
    }

    await resetRateLimit(env.DB, ipBucket);
    await resetRateLimit(env.DB, globalFailBucket);

    const userAgent = request.headers.get('User-Agent') ?? '';
    const authKeyFp = await computeAccessKeyFingerprint(env);
    const { sessionId, setCookies } = await createSessionCookies({
      db: env.DB,
      deviceLabel: parsed.data.deviceLabel ?? inferDeviceLabel(userAgent),
      userAgent,
      ipHint: ip,
      isHttps: url.protocol === 'https:',
      rememberDevice: parsed.data.rememberDevice,
      authKeyFp,
    });

    const headers = new Headers();
    for (const c of setCookies) headers.append('Set-Cookie', c);
    return jsonResponse({ ok: true, sessionId }, 200, headers);
  }

  if (url.pathname === '/api/v1/auth/dev-login' && request.method === 'POST') {
    if (!isLocalDevBypassAllowed(url, env)) {
      return errorResponse('DEV_LOGIN_DISABLED', 'Đăng nhập phát triển chỉ khả dụng ở localhost', 403);
    }

    const { sessionId, setCookies } = await createSessionCookies({
      db: env.DB,
      deviceLabel: 'Local Dev Browser',
      userAgent: request.headers.get('User-Agent') ?? '',
      ipHint: '127.0.0.1',
      isHttps: url.protocol === 'https:',
    });

    const headers = new Headers();
    for (const c of setCookies) headers.append('Set-Cookie', c);
    return jsonResponse({ ok: true, sessionId }, 200, headers);
  }

  if (url.pathname === '/api/v1/auth/pair/redeem' && request.method === 'POST') {
    const ip = request.headers.get('CF-Connecting-IP') ?? 'local';
    const rl = await checkRateLimit(env.DB, `ac-pair-redeem:${ip}`, 5, 15 * 60_000);
    if (!rl.allowed) {
      return errorResponse('RATE_LIMITED', 'Thử lại sau vài phút', 429);
    }

    const body = await request.json().catch(() => null);
    const parsed = z
      .object({
        code: z.string().trim().min(6).max(20),
        deviceLabel: z.string().trim().min(1).max(60).default('Thiết bị di động'),
      })
      .safeParse(body);

    if (!parsed.success) {
      return errorResponse('VALIDATION_ERROR', 'Mã liên kết không hợp lệ', 400);
    }

    const normalized = parsed.data.code.toUpperCase().replace(/[^A-Z0-9]/g, '');
    const codeHash = await sha256Base64Url(normalized);
    const nowIso = new Date().toISOString();

    const row = await env.DB.prepare(
      `SELECT id FROM device_pair_codes
       WHERE code_hash = ? AND purpose = 'session' AND consumed_at IS NULL AND expires_at > ?`,
    )
      .bind(codeHash, nowIso)
      .first<{ id: string }>();

    if (!row) {
      return errorResponse('INVALID_PAIR_CODE', 'Mã liên kết không đúng hoặc đã hết hạn', 401);
    }

    const consume = await env.DB.prepare(
      'UPDATE device_pair_codes SET consumed_at = ? WHERE id = ? AND consumed_at IS NULL',
    )
      .bind(nowIso, row.id)
      .run();

    if ((consume.meta.changes ?? 0) === 0) {
      return errorResponse('INVALID_PAIR_CODE', 'Mã liên kết đã được sử dụng', 401);
    }

    const authKeyFp = await computeAccessKeyFingerprint(env);
    const { sessionId, setCookies } = await createSessionCookies({
      db: env.DB,
      deviceLabel: parsed.data.deviceLabel,
      userAgent: request.headers.get('User-Agent') ?? '',
      ipHint: ip,
      isHttps: url.protocol === 'https:',
      rememberDevice: true,
      authKeyFp,
    });

    const headers = new Headers();
    for (const c of setCookies) headers.append('Set-Cookie', c);
    return jsonResponse({ ok: true, sessionId }, 200, headers);
  }

  if (url.pathname === '/api/v1/auth/handoff/redeem' && request.method === 'POST') {
    const ip = request.headers.get('CF-Connecting-IP') ?? 'local';
    const rl = await checkRateLimit(env.DB, `ac-handoff-redeem:${ip}`, 10, 5 * 60_000);
    if (!rl.allowed) {
      return errorResponse('RATE_LIMITED', 'Quá nhiều yêu cầu chuyển phiên', 429);
    }

    const body = await request.json().catch(() => null);
    const parsed = z.object({ token: z.string().trim().min(24).max(160) }).safeParse(body);
    if (!parsed.success) {
      return errorResponse('INVALID_HANDOFF', 'Mã chuyển phiên không hợp lệ', 400);
    }

    const tokenHash = await sha256Base64Url(parsed.data.token);
    const nowIso = new Date().toISOString();
    const row = await env.DB.prepare(
      `SELECT id, source_system FROM auth_handoff_tokens
       WHERE token_hash = ? AND consumed_at IS NULL AND expires_at > ?`,
    )
      .bind(tokenHash, nowIso)
      .first<{ id: string; source_system: string }>();

    if (!row) {
      return errorResponse('INVALID_HANDOFF', 'Liên kết đăng nhập từ LifeHub đã hết hạn hoặc đã dùng', 401);
    }

    const consume = await env.DB.prepare(
      'UPDATE auth_handoff_tokens SET consumed_at = ? WHERE id = ? AND consumed_at IS NULL',
    )
      .bind(nowIso, row.id)
      .run();

    if ((consume.meta.changes ?? 0) === 0) {
      return errorResponse('INVALID_HANDOFF', 'Liên kết đăng nhập đã được sử dụng', 401);
    }

    const authKeyFp = await computeAccessKeyFingerprint(env);
    const userAgent = request.headers.get('User-Agent') ?? '';
    const { sessionId, setCookies } = await createSessionCookies({
      db: env.DB,
      deviceLabel: `LifeHub SSO (${inferDeviceLabel(userAgent)})`,
      userAgent,
      ipHint: ip,
      isHttps: url.protocol === 'https:',
      rememberDevice: true,
      authKeyFp,
    });

    const headers = new Headers();
    for (const c of setCookies) headers.append('Set-Cookie', c);
    return jsonResponse({ ok: true, sessionId, source: row.source_system }, 200, headers);
  }

  return null;
}

export async function handleProtectedAuthRoutes(
  request: Request,
  url: URL,
  env: Env,
  principal: AuthPrincipal,
): Promise<Response | null> {
  if (url.pathname === '/api/v1/auth/me' && request.method === 'GET') {
    return jsonResponse({
      authenticated: true,
      kind: principal.kind,
      sessionId: principal.sessionId ?? null,
    });
  }

  if (url.pathname === '/api/v1/auth/handoff/create' && request.method === 'POST') {
    if (principal.kind !== 'lifehub_service') {
      return errorResponse('FORBIDDEN', 'Chỉ hệ thống LifeHub mới được phép tạo mã chuyển phiên', 403);
    }
    const rawToken = generateRandomToken(32);
    const tokenHash = await sha256Base64Url(rawToken);
    const nowIso = new Date().toISOString();
    const expiresAt = new Date(Date.now() + 60_000).toISOString();

    await env.DB.prepare(
      `INSERT INTO auth_handoff_tokens (id, token_hash, source_system, expires_at, created_at)
       VALUES (?, ?, 'lifehub', ?, ?)`,
    )
      .bind(crypto.randomUUID(), tokenHash, expiresAt, nowIso)
      .run();

    return jsonResponse({
      token: rawToken,
      handoffPath: `/auth/handoff?token=${encodeURIComponent(rawToken)}`,
      expiresAt,
    });
  }

  if (url.pathname === '/api/v1/auth/logout' && request.method === 'POST') {
    if (principal.sessionId) {
      await env.DB.prepare('UPDATE sessions SET revoked_at = ? WHERE id = ?')
        .bind(new Date().toISOString(), principal.sessionId)
        .run();
    }
    const headers = new Headers();
    for (const c of clearSessionCookies(url.protocol === 'https:')) {
      headers.append('Set-Cookie', c);
    }
    return jsonResponse({ ok: true }, 200, headers);
  }

  if (url.pathname === '/api/v1/auth/pair/create' && request.method === 'POST') {
    const code = generatePairingCode();
    const normalized = code.replace(/[^A-Z0-9]/g, '');
    const codeHash = await sha256Base64Url(normalized);
    const nowIso = new Date().toISOString();
    const expiresAt = new Date(Date.now() + 120_000).toISOString();

    await env.DB.prepare(
      `INSERT INTO device_pair_codes (id, code_hash, purpose, device_label, expires_at, created_at)
       VALUES (?, ?, 'session', 'Thiết bị di động', ?, ?)`,
    )
      .bind(crypto.randomUUID(), codeHash, expiresAt, nowIso)
      .run();

    return jsonResponse({ code, expiresAt });
  }

  if (url.pathname === '/api/v1/auth/sessions' && request.method === 'GET') {
    const rows = await env.DB.prepare(
      `SELECT id, device_label, last_seen_at, created_at, expires_at
       FROM sessions
       WHERE revoked_at IS NULL AND expires_at > ?
       ORDER BY last_seen_at DESC`,
    )
      .bind(new Date().toISOString())
      .all<Record<string, unknown>>();

    return jsonResponse({
      sessions: rows.results.map((r) => ({
        id: String(r['id']),
        deviceLabel: String(r['device_label']),
        lastSeenAt: String(r['last_seen_at']),
        createdAt: String(r['created_at']),
        expiresAt: String(r['expires_at']),
        isCurrent: String(r['id']) === principal.sessionId,
      })),
    });
  }

  const sessionMatch = /^\/api\/v1\/auth\/sessions\/([^/]+)$/.exec(url.pathname);
  if (sessionMatch && request.method === 'DELETE') {
    const targetId = decodeURIComponent(sessionMatch[1]!);
    await env.DB.prepare('UPDATE sessions SET revoked_at = ? WHERE id = ?')
      .bind(new Date().toISOString(), targetId)
      .run();
    return jsonResponse({ ok: true });
  }

  return null;
}

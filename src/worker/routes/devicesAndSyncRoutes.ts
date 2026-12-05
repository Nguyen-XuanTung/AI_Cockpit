import {
  DevicePairConsumeSchema,
  DeviceUpdateSchema,
  SyncIngestPayloadSchema,
} from '../../shared/domain/validation';
import { ingestAccountSyncBatch } from '../application/quotaIngestionService';
import type { Env } from '../env';
import { getOrCreateOwnerSettings, mapSyncDeviceRow, mapSyncLogRow } from '../infrastructure/db';
import { sha256Base64Url } from '../infrastructure/hmac';
import { authenticateDeviceSyncRequest, generateRandomToken } from '../middleware/auth';
import { checkRateLimit } from '../middleware/rateLimit';
import { errorResponse, jsonResponse } from '../middleware/securityHeaders';

export async function handlePublicDeviceAndSyncRoutes(
  request: Request,
  url: URL,
  env: Env,
): Promise<Response | null> {
  if (url.pathname === '/api/v1/devices/pair' && request.method === 'POST') {
    const ip = request.headers.get('CF-Connecting-IP') ?? 'local';
    const rl = await checkRateLimit(env.DB, `ac-dev-pair:${ip}`, 10, 15 * 60_000);
    if (!rl.allowed) {
      return errorResponse('RATE_LIMITED', 'Quá nhiều yêu cầu ghép nối thiết bị', 429);
    }

    const body = await request.json().catch(() => null);
    const parsed = DevicePairConsumeSchema.safeParse(body);
    if (!parsed.success) {
      return errorResponse('VALIDATION_ERROR', 'Thông tin ghép nối thiết bị không hợp lệ', 400);
    }

    const normalizedCode = parsed.data.pairCode.toUpperCase().replace(/[^A-Z0-9]/g, '');
    const codeHash = await sha256Base64Url(normalizedCode);
    const nowIso = new Date().toISOString();

    const pairRow = await env.DB.prepare(
      `SELECT id FROM device_pair_codes
       WHERE code_hash = ? AND purpose = 'companion' AND consumed_at IS NULL AND expires_at > ?`,
    )
      .bind(codeHash, nowIso)
      .first<{ id: string }>();

    if (!pairRow) {
      return errorResponse('INVALID_PAIR_CODE', 'Mã ghép nối thiết bị không đúng hoặc đã hết hạn', 401);
    }

    const consume = await env.DB.prepare(
      'UPDATE device_pair_codes SET consumed_at = ? WHERE id = ? AND consumed_at IS NULL',
    )
      .bind(nowIso, pairRow.id)
      .run();
    if ((consume.meta.changes ?? 0) === 0) {
      return errorResponse('INVALID_PAIR_CODE', 'Mã ghép nối đã được sử dụng', 401);
    }

    const settings = await getOrCreateOwnerSettings(env.DB, env.DEFAULT_TIMEZONE);
    const deviceId = crypto.randomUUID();
    const rawToken = `acd_${generateRandomToken(32)}`;
    const tokenHash = await sha256Base64Url(rawToken);

    await env.DB.prepare(
      `INSERT INTO sync_devices
       (id, device_name, platform, agent_version, agy_cli_version, token_hash, status, poll_interval_seconds, last_seen_at, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, 'active', ?, ?, ?, ?)`,
    )
      .bind(
        deviceId,
        parsed.data.deviceName,
        parsed.data.platform,
        parsed.data.agentVersion,
        parsed.data.agyCliVersion ?? null,
        tokenHash,
        settings.defaultPollIntervalSeconds,
        nowIso,
        nowIso,
        nowIso,
      )
      .run();

    return jsonResponse(
      {
        deviceId,
        deviceToken: rawToken,
        pollIntervalSeconds: settings.defaultPollIntervalSeconds,
      },
      201,
    );
  }

  if (url.pathname === '/api/v1/sync/ingest' && request.method === 'POST') {
    const authRes = await authenticateDeviceSyncRequest(request, env, { requireReplayHeaders: true });
    if (!authRes.ok) {
      return errorResponse(authRes.code, authRes.message, authRes.status);
    }

    const rl = await checkRateLimit(env.DB, `sync-ingest:${authRes.device.deviceId}`, 120, 60_000);
    if (!rl.allowed) {
      return errorResponse('RATE_LIMITED', 'Vượt quá giới hạn đồng bộ mỗi phút', 429);
    }

    const body = await request.json().catch(() => null);
    const parsed = SyncIngestPayloadSchema.safeParse(body);
    if (!parsed.success) {
      return errorResponse('VALIDATION_ERROR', 'Payload đồng bộ không đúng định dạng', 400);
    }

    if (authRes.device.status === 'paused') {
      return jsonResponse({
        ok: true,
        paused: true,
        pollIntervalSeconds: authRes.device.pollIntervalSeconds,
        pendingRefreshKeys: [],
      });
    }

    const summary = await ingestAccountSyncBatch(env, {
      deviceId: authRes.device.deviceId,
      agentVersion: parsed.data.agentVersion,
      agyCliVersion: parsed.data.agyCliVersion ?? null,
      syncedAt: parsed.data.syncedAt,
      accounts: parsed.data.accounts,
    });

    const refreshRows = await env.DB.prepare(
      'SELECT id, external_identity_key FROM ai_accounts WHERE refresh_requested_at IS NOT NULL',
    ).all<{ id: string; external_identity_key: string | null }>();

    return jsonResponse({
      ok: true,
      paused: false,
      pollIntervalSeconds: authRes.device.pollIntervalSeconds,
      summary,
      pendingRefreshKeys: refreshRows.results.map((r) => ({
        accountId: r.id,
        externalIdentityKey: r.external_identity_key,
      })),
    });
  }

  if (url.pathname === '/api/v1/sync/heartbeat' && request.method === 'POST') {
    const authRes = await authenticateDeviceSyncRequest(request, env, { requireReplayHeaders: true });
    if (!authRes.ok) {
      return errorResponse(authRes.code, authRes.message, authRes.status);
    }

    const body = (await request.json().catch(() => null)) as {
      agentVersion?: string;
      agyCliVersion?: string | null;
    } | null;
    const nowIso = new Date().toISOString();
    await env.DB.prepare(
      `UPDATE sync_devices
       SET agent_version = COALESCE(?, agent_version),
           agy_cli_version = COALESCE(?, agy_cli_version),
           status = CASE WHEN status = 'paused' THEN 'paused' ELSE 'active' END,
           last_seen_at = ?,
           updated_at = ?
       WHERE id = ?`,
    )
      .bind(
        typeof body?.agentVersion === 'string' ? body.agentVersion.slice(0, 40) : null,
        typeof body?.agyCliVersion === 'string' ? body.agyCliVersion.slice(0, 40) : null,
        nowIso,
        nowIso,
        authRes.device.deviceId,
      )
      .run();

    const refreshRows = await env.DB.prepare(
      'SELECT id, external_identity_key FROM ai_accounts WHERE refresh_requested_at IS NOT NULL',
    ).all<{ id: string; external_identity_key: string | null }>();

    return jsonResponse({
      ok: true,
      paused: authRes.device.status === 'paused',
      pollIntervalSeconds: authRes.device.pollIntervalSeconds,
      pendingRefreshKeys: refreshRows.results.map((r) => ({
        accountId: r.id,
        externalIdentityKey: r.external_identity_key,
      })),
    });
  }

  if (url.pathname === '/api/v1/devices/self/revoke' && request.method === 'POST') {
    const authRes = await authenticateDeviceSyncRequest(request, env, { requireReplayHeaders: true });
    if (!authRes.ok) {
      return errorResponse(authRes.code, authRes.message, authRes.status);
    }

    const nowIso = new Date().toISOString();
    await env.DB.prepare(
      `UPDATE sync_devices SET status = 'revoked', revoked_at = ?, updated_at = ? WHERE id = ?`,
    )
      .bind(nowIso, nowIso, authRes.device.deviceId)
      .run();

    return jsonResponse({ ok: true });
  }

  return null;
}

export async function handleProtectedDevicesRoutes(
  request: Request,
  url: URL,
  env: Env,
): Promise<Response | null> {
  if (url.pathname === '/api/v1/devices' && request.method === 'GET') {
    const [devRes, logsRes] = await Promise.all([
      env.DB.prepare('SELECT * FROM sync_devices ORDER BY created_at DESC').all<
        Record<string, unknown>
      >(),
      env.DB.prepare('SELECT * FROM sync_logs ORDER BY created_at DESC LIMIT 40').all<
        Record<string, unknown>
      >(),
    ]);
    return jsonResponse({
      devices: devRes.results.map(mapSyncDeviceRow),
      logs: logsRes.results.map(mapSyncLogRow),
    });
  }

  if (url.pathname === '/api/v1/devices/pair-code' && request.method === 'POST') {
    const alphabet = '23456789ABCDEFGHJKMNPQRSTUVWXYZ';
    const bytes = crypto.getRandomValues(new Uint8Array(10));
    let raw = '';
    for (let i = 0; i < 10; i += 1) {
      raw += alphabet[bytes[i]! % alphabet.length];
    }
    const pairCode = `WIN-${raw.slice(0, 5)}-${raw.slice(5)}`;
    const normalized = pairCode.replace(/[^A-Z0-9]/g, '');
    const codeHash = await sha256Base64Url(normalized);
    const nowIso = new Date().toISOString();
    const expiresAt = new Date(Date.now() + 10 * 60_000).toISOString();

    await env.DB.prepare(
      `INSERT INTO device_pair_codes (id, code_hash, purpose, device_label, expires_at, created_at)
       VALUES (?, ?, 'companion', 'Windows Companion', ?, ?)`,
    )
      .bind(crypto.randomUUID(), codeHash, expiresAt, nowIso)
      .run();

    return jsonResponse({ pairCode, expiresAt });
  }

  const devMatch = /^\/api\/v1\/devices\/([^/]+)$/.exec(url.pathname);
  if (devMatch) {
    const deviceId = decodeURIComponent(devMatch[1]!);

    if (request.method === 'PATCH') {
      const existing = await env.DB.prepare('SELECT * FROM sync_devices WHERE id = ? AND revoked_at IS NULL')
        .bind(deviceId)
        .first<Record<string, unknown>>();
      if (!existing) return errorResponse('NOT_FOUND', 'Không tìm thấy thiết bị đang hoạt động', 404);

      const body = await request.json().catch(() => null);
      const parsed = DeviceUpdateSchema.safeParse(body);
      if (!parsed.success) {
        return errorResponse('VALIDATION_ERROR', 'Cập nhật thiết bị không hợp lệ', 400);
      }

      const d = parsed.data;
      const nowIso = new Date().toISOString();
      await env.DB.prepare(
        `UPDATE sync_devices
         SET device_name = ?, status = ?, poll_interval_seconds = ?, updated_at = ?
         WHERE id = ?`,
      )
        .bind(
          d.deviceName ?? String(existing['device_name']),
          d.status ?? String(existing['status']),
          d.pollIntervalSeconds ?? Number(existing['poll_interval_seconds']),
          nowIso,
          deviceId,
        )
        .run();

      const updated = await env.DB.prepare('SELECT * FROM sync_devices WHERE id = ?')
        .bind(deviceId)
        .first<Record<string, unknown>>();
      return jsonResponse({ device: mapSyncDeviceRow(updated!) });
    }

    if (request.method === 'DELETE') {
      const nowIso = new Date().toISOString();
      const res = await env.DB.prepare(
        `UPDATE sync_devices SET status = 'revoked', revoked_at = ?, updated_at = ? WHERE id = ? AND revoked_at IS NULL`,
      )
        .bind(nowIso, nowIso, deviceId)
        .run();
      if ((res.meta.changes ?? 0) === 0) {
        return errorResponse('NOT_FOUND', 'Không tìm thấy thiết bị hoặc thiết bị đã bị thu hồi', 404);
      }
      return jsonResponse({ ok: true });
    }
  }

  return null;
}

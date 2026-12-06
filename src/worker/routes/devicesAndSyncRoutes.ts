import type { CompanionCommand } from '../../shared/domain/types';
import {
  CompanionCommandCreateSchema,
  CompanionCommandStatusUpdateSchema,
  DevicePairConsumeSchema,
  DeviceRotateTokenSchema,
  DeviceUpdateSchema,
  SyncDisconnectPayloadSchema,
  SyncIngestPayloadSchema,
} from '../../shared/domain/validation';
import { ingestAccountSyncBatch } from '../application/quotaIngestionService';
import type { Env } from '../env';
import { getOrCreateOwnerSettings, mapSyncDeviceRow, mapSyncLogRow } from '../infrastructure/db';
import { sha256Base64Url } from '../infrastructure/hmac';
import { authenticateDeviceSyncRequest, generateRandomToken } from '../middleware/auth';
import { checkRateLimit } from '../middleware/rateLimit';
import { errorResponse, jsonResponse } from '../middleware/securityHeaders';

async function loadSyncControlState(db: D1Database) {
  const [refreshRows, deletedRows, metadataRows] = await Promise.all([
    db
      .prepare(
        'SELECT id, external_identity_key FROM ai_accounts WHERE refresh_requested_at IS NOT NULL AND deleted_at IS NULL',
      )
      .all<{ id: string; external_identity_key: string | null }>(),
    db
      .prepare(
        `SELECT external_identity_key FROM ai_accounts WHERE deleted_at IS NOT NULL AND external_identity_key IS NOT NULL
         UNION
         SELECT external_identity_key FROM deleted_account_tombstones`,
      )
      .all<{ external_identity_key: string }>(),
    db
      .prepare(
        `SELECT id, external_identity_key, display_name, share_email_to_cloud, plan_tier, plan_source
         FROM ai_accounts WHERE deleted_at IS NULL`,
      )
      .all<{
        id: string;
        external_identity_key: string | null;
        display_name: string;
        share_email_to_cloud: number;
        plan_tier: string;
        plan_source: string;
      }>(),
  ]);

  return {
    pendingRefreshKeys: refreshRows.results.map((r) => ({
      accountId: r.id,
      externalIdentityKey: r.external_identity_key,
    })),
    deletedIdentityKeys: deletedRows.results.map((r) => r.external_identity_key),
    accountMetadata: metadataRows.results.map((r) => ({
      accountId: r.id,
      externalIdentityKey: r.external_identity_key,
      displayName: r.display_name,
      shareEmailToCloud: Number(r.share_email_to_cloud ?? 0) === 1,
      planTier: r.plan_tier,
      planSource: r.plan_source,
    })),
  };
}

function mapCompanionCommandRow(row: Record<string, unknown>): CompanionCommand {
  return {
    id: String(row['id']),
    deviceId: row['device_id'] ? String(row['device_id']) : null,
    commandType: row['command_type'] as CompanionCommand['commandType'],
    targetAccountId: row['target_account_id'] ? String(row['target_account_id']) : null,
    targetIdentityKey: row['target_identity_key'] ? String(row['target_identity_key']) : null,
    status: row['status'] as CompanionCommand['status'],
    statusMessage: String(row['status_message'] ?? ''),
    resultAccountId: row['result_account_id'] ? String(row['result_account_id']) : null,
    resultEmail: row['result_email'] ? String(row['result_email']) : null,
    resultPlanTier: row['result_plan_tier'] ? (String(row['result_plan_tier']) as CompanionCommand['resultPlanTier']) : null,
    errorCode: row['error_code'] ? String(row['error_code']) : null,
    createdAt: String(row['created_at']),
    updatedAt: String(row['updated_at']),
    expiresAt: String(row['expires_at']),
  };
}

async function isValidEcP256Jwk(jwk: {
  kty: 'EC';
  crv: 'P-256';
  x: string;
  y: string;
}): Promise<boolean> {
  try {
    await crypto.subtle.importKey(
      'jwk',
      { kty: 'EC', crv: 'P-256', x: jwk.x, y: jwk.y, ext: true },
      { name: 'ECDSA', namedCurve: 'P-256' },
      false,
      ['verify'],
    );
    return true;
  } catch {
    return false;
  }
}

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

    const normalizedCode = parsed.data.pairCode;
    const validKey = await isValidEcP256Jwk(parsed.data.publicKeyJwk);
    if (!validKey) {
      return errorResponse('INVALID_PUBLIC_KEY', 'Khóa công khai ECDSA P-256 không hợp lệ', 400);
    }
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
       (id, device_name, platform, agent_version, agy_cli_version, token_hash, public_key_jwk, status, poll_interval_seconds, last_seen_at, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, 'active', ?, ?, ?, ?)`,
    )
      .bind(
        deviceId,
        parsed.data.deviceName,
        parsed.data.platform,
        parsed.data.agentVersion,
        parsed.data.agyCliVersion ?? null,
        tokenHash,
        JSON.stringify(parsed.data.publicKeyJwk),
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
    const rawBody = await request.text();
    const authRes = await authenticateDeviceSyncRequest(request, env, {
      requireReplayHeaders: true,
      rawBody,
    });
    if (!authRes.ok) {
      return errorResponse(authRes.code, authRes.message, authRes.status);
    }

    const rl = await checkRateLimit(env.DB, `sync-ingest:${authRes.device.deviceId}`, 120, 60_000);
    if (!rl.allowed) {
      return errorResponse('RATE_LIMITED', 'Vượt quá giới hạn đồng bộ mỗi phút', 429);
    }

    let body: unknown = null;
    try {
      body = rawBody ? JSON.parse(rawBody) : null;
    } catch {
      body = null;
    }
    const parsed = SyncIngestPayloadSchema.safeParse(body);
    if (!parsed.success) {
      return errorResponse('VALIDATION_ERROR', 'Payload đồng bộ không đúng định dạng', 400);
    }

    const controlState = await loadSyncControlState(env.DB);
    if (authRes.device.status === 'paused') {
      return jsonResponse({
        ok: true,
        paused: true,
        pollIntervalSeconds: authRes.device.pollIntervalSeconds,
        ...controlState,
      });
    }

    const summary = await ingestAccountSyncBatch(env, {
      deviceId: authRes.device.deviceId,
      agentVersion: parsed.data.agentVersion,
      agyCliVersion: parsed.data.agyCliVersion ?? null,
      syncedAt: parsed.data.syncedAt,
      accounts: parsed.data.accounts,
    });

    const latestControlState = await loadSyncControlState(env.DB);

    return jsonResponse({
      ok: true,
      paused: false,
      pollIntervalSeconds: authRes.device.pollIntervalSeconds,
      summary,
      ...latestControlState,
    });
  }

  if (url.pathname === '/api/v1/sync/heartbeat' && request.method === 'POST') {
    const rawBody = await request.text();
    const authRes = await authenticateDeviceSyncRequest(request, env, {
      requireReplayHeaders: true,
      rawBody,
    });
    if (!authRes.ok) {
      return errorResponse(authRes.code, authRes.message, authRes.status);
    }

    let body: { agentVersion?: string; agyCliVersion?: string | null } | null = null;
    try {
      body = rawBody ? (JSON.parse(rawBody) as { agentVersion?: string; agyCliVersion?: string | null }) : null;
    } catch {
      body = null;
    }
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

    const controlState = await loadSyncControlState(env.DB);

    return jsonResponse({
      ok: true,
      paused: authRes.device.status === 'paused',
      pollIntervalSeconds: authRes.device.pollIntervalSeconds,
      ...controlState,
    });
  }

  if (url.pathname === '/api/v1/sync/disconnect' && request.method === 'POST') {
    const rawBody = await request.text();
    const authRes = await authenticateDeviceSyncRequest(request, env, {
      requireReplayHeaders: true,
      rawBody,
    });
    if (!authRes.ok) {
      return errorResponse(authRes.code, authRes.message, authRes.status);
    }

    let body: unknown = null;
    try {
      body = rawBody ? JSON.parse(rawBody) : null;
    } catch {
      body = null;
    }
    const parsed = SyncDisconnectPayloadSchema.safeParse(body);
    if (!parsed.success) {
      return errorResponse('VALIDATION_ERROR', 'Danh sách tài khoản ngắt kết nối không hợp lệ', 400);
    }

    const nowIso = new Date().toISOString();
    let updatedCount = 0;
    for (const identityKey of parsed.data.externalIdentityKeys) {
      const res = await env.DB.prepare(
        `UPDATE ai_accounts
         SET connection_status = 'disconnected',
             disconnected_at = ?,
             last_error_code = 'LOCAL_PROFILE_REMOVED',
             last_error_message = 'Hồ sơ cục bộ đã bị ngắt kết nối khỏi Windows Companion.',
             updated_at = ?
         WHERE external_identity_key = ? AND deleted_at IS NULL`,
      )
        .bind(nowIso, nowIso, identityKey)
        .run();
      updatedCount += Number(res.meta.changes ?? 0);
    }

    return jsonResponse({ ok: true, disconnectedCount: updatedCount });
  }

  if (url.pathname === '/api/v1/devices/self/rotate-token' && request.method === 'POST') {
    const rawBody = await request.text();
    const authRes = await authenticateDeviceSyncRequest(request, env, {
      requireReplayHeaders: true,
      rawBody,
    });
    if (!authRes.ok) {
      return errorResponse(authRes.code, authRes.message, authRes.status);
    }

    let body: unknown = {};
    try {
      body = rawBody ? JSON.parse(rawBody) : {};
    } catch {
      body = {};
    }
    const parsed = DeviceRotateTokenSchema.safeParse(body);
    if (!parsed.success) {
      return errorResponse('VALIDATION_ERROR', 'Dữ liệu xoay vòng token không hợp lệ', 400);
    }

    if (parsed.data.publicKeyJwk && !(await isValidEcP256Jwk(parsed.data.publicKeyJwk))) {
      return errorResponse('INVALID_PUBLIC_KEY', 'Khóa công khai ECDSA P-256 không hợp lệ', 400);
    }

    const newRawToken = `acd_${generateRandomToken(32)}`;
    const newTokenHash = await sha256Base64Url(newRawToken);
    const nowIso = new Date().toISOString();

    await env.DB.prepare(
      `UPDATE sync_devices
       SET token_hash = ?,
           public_key_jwk = COALESCE(?, public_key_jwk),
           updated_at = ?
       WHERE id = ?`,
    )
      .bind(
        newTokenHash,
        parsed.data.publicKeyJwk ? JSON.stringify(parsed.data.publicKeyJwk) : null,
        nowIso,
        authRes.device.deviceId,
      )
      .run();

    return jsonResponse({
      ok: true,
      deviceId: authRes.device.deviceId,
      deviceToken: newRawToken,
      rotatedAt: nowIso,
    });
  }

  if (url.pathname === '/api/v1/devices/self/revoke' && request.method === 'POST') {
    const rawBody = await request.text();
    const authRes = await authenticateDeviceSyncRequest(request, env, {
      requireReplayHeaders: true,
      rawBody,
    });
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

  if (url.pathname === '/api/v1/sync/poll-commands' && request.method === 'POST') {
    const rawBody = await request.text();
    const authRes = await authenticateDeviceSyncRequest(request, env, {
      requireReplayHeaders: true,
      rawBody,
    });
    if (!authRes.ok) {
      return errorResponse(authRes.code, authRes.message, authRes.status);
    }

    const nowIso = new Date().toISOString();
    await env.DB.prepare(
      `UPDATE sync_devices SET last_seen_at = ?, updated_at = ? WHERE id = ? AND status != 'revoked'`,
    )
      .bind(nowIso, nowIso, authRes.device.deviceId)
      .run();

    await env.DB.prepare(
      `UPDATE companion_commands SET status = 'expired', status_message = 'Hết thời gian chờ lệnh từ Companion.', updated_at = ?
       WHERE status = 'pending' AND expires_at <= ?`,
    )
      .bind(nowIso, nowIso)
      .run();

    if (authRes.device.status === 'paused') {
      return jsonResponse({ ok: true, command: null });
    }

    const pendingRow = await env.DB.prepare(
      `SELECT * FROM companion_commands
       WHERE status = 'pending' AND expires_at > ? AND (device_id IS NULL OR device_id = ?)
       ORDER BY created_at ASC
       LIMIT 1`,
    )
      .bind(nowIso, authRes.device.deviceId)
      .first<Record<string, unknown>>();

    if (!pendingRow) {
      return jsonResponse({ ok: true, command: null });
    }

    const cmdId = String(pendingRow['id']);
    const claim = await env.DB.prepare(
      `UPDATE companion_commands
       SET status = 'running',
           device_id = ?,
           status_message = 'Windows Companion đã nhận lệnh và đang thực thi...',
           updated_at = ?
       WHERE id = ? AND status = 'pending'`,
    )
      .bind(authRes.device.deviceId, nowIso, cmdId)
      .run();

    if ((claim.meta.changes ?? 0) === 0) {
      return jsonResponse({ ok: true, command: null });
    }

    let targetEmail: string | null = null;
    if (pendingRow['target_account_id']) {
      const acc = await env.DB.prepare('SELECT email FROM ai_accounts WHERE id = ?')
        .bind(String(pendingRow['target_account_id']))
        .first<{ email: string | null }>();
      targetEmail = acc?.email ?? null;
    }

    return jsonResponse({
      ok: true,
      command: {
        id: cmdId,
        commandType: String(pendingRow['command_type']),
        targetAccountId: pendingRow['target_account_id'] ? String(pendingRow['target_account_id']) : null,
        targetIdentityKey: pendingRow['target_identity_key'] ? String(pendingRow['target_identity_key']) : null,
        targetEmail,
      },
    });
  }

  if (url.pathname === '/api/v1/sync/command-status' && request.method === 'POST') {
    const rawBody = await request.text();
    const authRes = await authenticateDeviceSyncRequest(request, env, {
      requireReplayHeaders: true,
      rawBody,
    });
    if (!authRes.ok) {
      return errorResponse(authRes.code, authRes.message, authRes.status);
    }

    let body: unknown = null;
    try {
      body = rawBody ? JSON.parse(rawBody) : null;
    } catch {
      body = null;
    }
    const parsed = CompanionCommandStatusUpdateSchema.safeParse(body);
    if (!parsed.success) {
      return errorResponse('VALIDATION_ERROR', 'Trạng thái lệnh Companion không hợp lệ', 400);
    }

    const d = parsed.data;
    const nowIso = new Date().toISOString();
    let resultAccountId: string | null = null;
    if (d.resultIdentityKey) {
      const accRow = await env.DB.prepare(
        'SELECT id FROM ai_accounts WHERE external_identity_key = ? AND deleted_at IS NULL',
      )
        .bind(d.resultIdentityKey)
        .first<{ id: string }>();
      resultAccountId = accRow?.id ?? null;
    }

    const res = await env.DB.prepare(
      `UPDATE companion_commands
       SET status = ?,
           status_message = ?,
           result_account_id = COALESCE(?, result_account_id),
           result_email = COALESCE(?, result_email),
           result_plan_tier = COALESCE(?, result_plan_tier),
           error_code = ?,
           updated_at = ?
       WHERE id = ?`,
    )
      .bind(
        d.status,
        d.statusMessage,
        resultAccountId,
        d.resultEmail ?? null,
        d.resultPlanTier ?? null,
        d.errorCode ?? null,
        nowIso,
        d.commandId,
      )
      .run();

    if ((res.meta.changes ?? 0) === 0) {
      return errorResponse('NOT_FOUND', 'Không tìm thấy lệnh Companion', 404);
    }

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

  if (url.pathname === '/api/v1/devices/commands' && request.method === 'POST') {
    const body = await request.json().catch(() => null);
    const parsed = CompanionCommandCreateSchema.safeParse(body);
    if (!parsed.success) {
      return errorResponse('VALIDATION_ERROR', 'Lệnh gửi tới Windows Companion không hợp lệ', 400);
    }

    const activeDevices = await env.DB.prepare(
      `SELECT id, last_seen_at FROM sync_devices WHERE revoked_at IS NULL AND status = 'active' ORDER BY last_seen_at DESC`,
    ).all<{ id: string; last_seen_at: string | null }>();

    const nowMs = Date.now();
    const onlineDevice = activeDevices.results.find((d) => {
      if (!d.last_seen_at) return false;
      const seenMs = Date.parse(d.last_seen_at);
      return Number.isFinite(seenMs) && nowMs - seenMs <= 5 * 60_000;
    });

    if (!onlineDevice) {
      return errorResponse(
        'COMPANION_OFFLINE',
        'Windows Companion hiện đang ngoại tuyến hoặc tạm dừng. Vui lòng mở Windows Companion trên máy tính trước.',
        409,
      );
    }

    const d = parsed.data;
    let targetIdentityKey: string | null = null;
    if (d.targetAccountId) {
      const targetRow = await env.DB.prepare(
        'SELECT external_identity_key FROM ai_accounts WHERE id = ? AND deleted_at IS NULL',
      )
        .bind(d.targetAccountId)
        .first<{ external_identity_key: string | null }>();
      if (!targetRow) {
        return errorResponse('NOT_FOUND', 'Không tìm thấy tài khoản mục tiêu', 404);
      }
      targetIdentityKey = targetRow.external_identity_key;
    }

    const cmdId = crypto.randomUUID();
    const nowIso = new Date(nowMs).toISOString();
    const expiresAt = new Date(nowMs + 5 * 60_000).toISOString();
    await env.DB.prepare(
      `INSERT INTO companion_commands
       (id, device_id, command_type, target_account_id, target_identity_key, status, status_message, created_at, updated_at, expires_at)
       VALUES (?, ?, ?, ?, ?, 'pending', 'Đang chờ Windows Companion nhận lệnh...', ?, ?, ?)`,
    )
      .bind(
        cmdId,
        onlineDevice.id,
        d.commandType,
        d.targetAccountId ?? null,
        targetIdentityKey,
        nowIso,
        nowIso,
        expiresAt,
      )
      .run();

    const row = await env.DB.prepare('SELECT * FROM companion_commands WHERE id = ?')
      .bind(cmdId)
      .first<Record<string, unknown>>();
    return jsonResponse({ command: mapCompanionCommandRow(row!) }, 201);
  }

  const cmdMatch = /^\/api\/v1\/devices\/commands\/([^/]+)$/.exec(url.pathname);
  if (cmdMatch && request.method === 'GET') {
    const cmdId = decodeURIComponent(cmdMatch[1]!);
    const nowIso = new Date().toISOString();
    await env.DB.prepare(
      `UPDATE companion_commands
       SET status = 'expired',
           status_message = 'Quá thời gian chờ Windows Companion phản hồi.',
           updated_at = ?
       WHERE id = ? AND status = 'pending' AND expires_at <= ?`,
    )
      .bind(nowIso, cmdId, nowIso)
      .run();

    const row = await env.DB.prepare('SELECT * FROM companion_commands WHERE id = ?')
      .bind(cmdId)
      .first<Record<string, unknown>>();
    if (!row) {
      return errorResponse('NOT_FOUND', 'Không tìm thấy lệnh Companion', 404);
    }

    const cmd = mapCompanionCommandRow(row);
    if (cmd.status === 'completed' && !cmd.resultAccountId && cmd.targetAccountId) {
      cmd.resultAccountId = cmd.targetAccountId;
    }
    return jsonResponse({ command: cmd });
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

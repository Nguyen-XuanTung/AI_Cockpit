import {
  AccountCreateSchema,
  AccountReorderSchema,
  AccountUpdateSchema,
  ManualQuotaSchema,
  NotificationPrefsUpdateSchema,
} from '../../shared/domain/validation';
import { manualQuotaProvider } from '../../shared/providers/manualQuotaProvider';
import type { Env } from '../env';
import {
  computeOverviewSummary,
  getOrCreateOwnerSettings,
  listAccountsWithQuota,
  mapAccountRow,
  mapAlertEventRow,
  mapNotificationPrefsRow,
  mapQuotaGroupRow,
  mapSnapshotRow,
  mapSyncLogRow,
} from '../infrastructure/db';
import { errorResponse, jsonResponse } from '../middleware/securityHeaders';

export async function handleAccountsRoutes(
  request: Request,
  url: URL,
  env: Env,
): Promise<Response | null> {
  if (url.pathname === '/api/v1/overview' && request.method === 'GET') {
    const settings = await getOrCreateOwnerSettings(env.DB, env.DEFAULT_TIMEZONE);
    const [overview, alertsRes] = await Promise.all([
      computeOverviewSummary(env.DB, settings),
      env.DB.prepare('SELECT * FROM alert_events ORDER BY created_at DESC LIMIT 10').all<
        Record<string, unknown>
      >(),
    ]);
    return jsonResponse({
      overview,
      settings,
      recentAlerts: alertsRes.results.map(mapAlertEventRow),
    });
  }

  if (url.pathname === '/api/v1/accounts' && request.method === 'GET') {
    const settings = await getOrCreateOwnerSettings(env.DB, env.DEFAULT_TIMEZONE);
    const includeDeleted = url.searchParams.get('includeDeleted') === 'true';
    const allAccounts = await listAccountsWithQuota(env.DB, settings.staleThresholdMinutes, Date.now(), {
      includeDeleted,
    });
    let accounts = allAccounts.filter((a) => !a.deletedAt);
    const deletedAccounts = includeDeleted ? allAccounts.filter((a) => Boolean(a.deletedAt)) : undefined;

    const plan = url.searchParams.get('plan')?.trim();
    const status = url.searchParams.get('status')?.trim();
    const group = url.searchParams.get('group')?.trim();
    const modelGroup = url.searchParams.get('modelGroup')?.trim().toLowerCase();
    const q = url.searchParams.get('q')?.trim().toLowerCase();

    if (plan && plan !== 'all') {
      accounts = accounts.filter((a) => a.planTier === plan);
    }
    if (status && status !== 'all') {
      accounts = accounts.filter((a) =>
        status === 'stale' ? Boolean(a.isStale) : a.connectionStatus === status,
      );
    }
    if (group && group !== 'all') {
      accounts = accounts.filter((a) => a.accountGroup === group);
    }
    if (modelGroup && modelGroup !== 'all') {
      accounts = accounts.filter((a) =>
        a.quotaGroups.some((g) => g.groupKey.toLowerCase() === modelGroup),
      );
    }
    if (q) {
      accounts = accounts.filter((a) => {
        const hay = [
          a.displayName,
          a.email ?? '',
          a.accountGroup,
          a.notes,
          ...a.tags,
          ...a.quotaGroups.map((g) => `${g.groupName} ${g.modelNames.join(' ')}`),
        ]
          .join(' ')
          .toLowerCase();
        return hay.includes(q);
      });
    }

    return jsonResponse({ accounts, ...(deletedAccounts ? { deletedAccounts } : {}), settings });
  }

  if (url.pathname === '/api/v1/accounts' && request.method === 'POST') {
    const body = await request.json().catch(() => null);
    const parsed = AccountCreateSchema.safeParse(body);
    if (!parsed.success) {
      return errorResponse('VALIDATION_ERROR', 'Thông tin tài khoản không hợp lệ', 400);
    }

    const d = parsed.data;
    const nowIso = new Date().toISOString();
    const id = crypto.randomUUID();
    const externalKey = d.externalIdentityKey?.trim() || `local:${id}`;
    const shareEmail = d.shareEmailToCloud ?? Boolean(d.email);
    const safeEmail = shareEmail && d.email ? d.email.trim().toLowerCase() : null;
    const planTier = d.planTier ?? 'unknown';
    const planSource = planTier === 'unknown' ? 'unknown' : 'user_declared';

    const maxOrderRow = await env.DB.prepare(
      'SELECT COALESCE(MAX(sort_order), 0) AS max_order FROM ai_accounts WHERE deleted_at IS NULL',
    ).first<{
      max_order: number;
    }>();
    const nextOrder = Number(maxOrderRow?.max_order ?? 0) + 10;

    await env.DB.batch([
      env.DB.prepare(
        `INSERT INTO ai_accounts
         (id, external_identity_key, email, share_email_to_cloud, display_name, avatar_icon, color,
          plan_tier, plan_source, connection_status, account_group, tags_json, notes, is_favorite, sort_order,
          created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending', ?, ?, ?, ?, ?, ?, ?)`,
      ).bind(
        id,
        externalKey,
        safeEmail,
        shareEmail ? 1 : 0,
        d.displayName,
        d.avatarIcon ?? 'Cpu',
        d.color ?? '#315C49',
        planTier,
        planSource,
        d.accountGroup ?? 'Cá nhân',
        JSON.stringify(d.tags ?? []),
        d.notes ?? '',
        d.isFavorite ? 1 : 0,
        nextOrder,
        nowIso,
        nowIso,
      ),
      env.DB.prepare(
        `INSERT INTO account_notification_prefs (account_id, updated_at) VALUES (?, ?)`,
      ).bind(id, nowIso),
    ]);

    const settings = await getOrCreateOwnerSettings(env.DB, env.DEFAULT_TIMEZONE);
    const row = await env.DB.prepare('SELECT * FROM ai_accounts WHERE id = ?')
      .bind(id)
      .first<Record<string, unknown>>();
    return jsonResponse(
      { account: mapAccountRow(row!, [], settings.staleThresholdMinutes) },
      201,
    );
  }

  if (url.pathname === '/api/v1/accounts/reorder' && request.method === 'POST') {
    const body = await request.json().catch(() => null);
    const parsed = AccountReorderSchema.safeParse(body);
    if (!parsed.success) {
      return errorResponse('VALIDATION_ERROR', 'Danh sách sắp xếp không hợp lệ', 400);
    }

    const nowIso = new Date().toISOString();
    const stmts = parsed.data.orderedIds.map((id, index) =>
      env.DB.prepare('UPDATE ai_accounts SET sort_order = ?, updated_at = ? WHERE id = ?').bind(
        (index + 1) * 10,
        nowIso,
        id,
      ),
    );
    for (let i = 0; i < stmts.length; i += 40) {
      await env.DB.batch(stmts.slice(i, i + 40));
    }
    return jsonResponse({ ok: true });
  }

  const detailMatch = /^\/api\/v1\/accounts\/([^/]+)$/.exec(url.pathname);
  if (detailMatch) {
    const accountId = decodeURIComponent(detailMatch[1]!);

    if (request.method === 'GET') {
      const settings = await getOrCreateOwnerSettings(env.DB, env.DEFAULT_TIMEZONE);
      const row = await env.DB.prepare('SELECT * FROM ai_accounts WHERE id = ? AND deleted_at IS NULL')
        .bind(accountId)
        .first<Record<string, unknown>>();
      if (!row) {
        return errorResponse('NOT_FOUND', 'Không tìm thấy tài khoản', 404);
      }

      const [groupsRes, snapshotsRes, logsRes, prefRow] = await Promise.all([
        env.DB.prepare(
          'SELECT * FROM quota_groups WHERE account_id = ? ORDER BY quota_category ASC, group_name ASC, bucket_id ASC',
        )
          .bind(accountId)
          .all<Record<string, unknown>>(),
        env.DB.prepare(
          'SELECT * FROM quota_snapshots WHERE account_id = ? ORDER BY captured_at DESC LIMIT 200',
        )
          .bind(accountId)
          .all<Record<string, unknown>>(),
        env.DB.prepare(
          'SELECT * FROM sync_logs WHERE account_id = ? ORDER BY created_at DESC LIMIT 30',
        )
          .bind(accountId)
          .all<Record<string, unknown>>(),
        env.DB.prepare('SELECT * FROM account_notification_prefs WHERE account_id = ?')
          .bind(accountId)
          .first<Record<string, unknown>>(),
      ]);

      const groups = groupsRes.results.map(mapQuotaGroupRow);
      return jsonResponse({
        account: {
          ...mapAccountRow(row, groups, settings.staleThresholdMinutes),
          notificationPrefs: mapNotificationPrefsRow(accountId, prefRow),
        },
        snapshots: snapshotsRes.results.map(mapSnapshotRow),
        syncLogs: logsRes.results.map(mapSyncLogRow),
        settings,
      });
    }

    if (request.method === 'PATCH') {
      const existing = await env.DB.prepare('SELECT * FROM ai_accounts WHERE id = ? AND deleted_at IS NULL')
        .bind(accountId)
        .first<Record<string, unknown>>();
      if (!existing) {
        return errorResponse('NOT_FOUND', 'Không tìm thấy tài khoản', 404);
      }

      const body = await request.json().catch(() => null);
      const parsed = AccountUpdateSchema.safeParse(body);
      if (!parsed.success) {
        return errorResponse('VALIDATION_ERROR', 'Dữ liệu cập nhật tài khoản không hợp lệ', 400);
      }

      const d = parsed.data;
      const nowIso = new Date().toISOString();
      const shareEmail =
        d.shareEmailToCloud !== undefined
          ? d.shareEmailToCloud
          : Number(existing['share_email_to_cloud'] ?? 0) === 1;
      const nextEmail = !shareEmail
        ? null
        : d.email !== undefined
          ? d.email
            ? d.email.trim().toLowerCase()
            : null
          : existing['email']
            ? String(existing['email'])
            : null;
      const nextPlanTier = d.planTier ?? String(existing['plan_tier']);
      const nextPlanSource =
        d.planTier !== undefined
          ? d.planTier === 'unknown'
            ? 'unknown'
            : 'user_declared'
          : String(existing['plan_source']);

      await env.DB.prepare(
        `UPDATE ai_accounts
         SET display_name = ?, email = ?, share_email_to_cloud = ?, avatar_icon = ?, color = ?,
             plan_tier = ?, plan_source = ?, account_group = ?, tags_json = ?, notes = ?,
             is_favorite = ?, sort_order = ?, updated_at = ?
         WHERE id = ?`,
      )
        .bind(
          d.displayName ?? String(existing['display_name']),
          nextEmail,
          shareEmail ? 1 : 0,
          d.avatarIcon ?? String(existing['avatar_icon']),
          d.color ?? String(existing['color']),
          nextPlanTier,
          nextPlanSource,
          d.accountGroup ?? String(existing['account_group']),
          d.tags ? JSON.stringify(d.tags) : String(existing['tags_json']),
          d.notes !== undefined ? d.notes : String(existing['notes'] ?? ''),
          d.isFavorite !== undefined ? (d.isFavorite ? 1 : 0) : Number(existing['is_favorite'] ?? 0),
          d.sortOrder !== undefined ? d.sortOrder : Number(existing['sort_order'] ?? 100),
          nowIso,
          accountId,
        )
        .run();

      const settings = await getOrCreateOwnerSettings(env.DB, env.DEFAULT_TIMEZONE);
      const [updatedRow, groupsRes] = await Promise.all([
        env.DB.prepare('SELECT * FROM ai_accounts WHERE id = ?')
          .bind(accountId)
          .first<Record<string, unknown>>(),
        env.DB.prepare('SELECT * FROM quota_groups WHERE account_id = ?')
          .bind(accountId)
          .all<Record<string, unknown>>(),
      ]);
      return jsonResponse({
        account: mapAccountRow(
          updatedRow!,
          groupsRes.results.map(mapQuotaGroupRow),
          settings.staleThresholdMinutes,
        ),
      });
    }

    if (request.method === 'DELETE') {
      const permanent = url.searchParams.get('permanent') === 'true';
      const existing = await env.DB.prepare(
        'SELECT id, external_identity_key FROM ai_accounts WHERE id = ?',
      )
        .bind(accountId)
        .first<{ id: string; external_identity_key: string | null }>();
      if (!existing) {
        return errorResponse('NOT_FOUND', 'Không tìm thấy tài khoản', 404);
      }

      const nowIso = new Date().toISOString();
      if (!permanent) {
        await env.DB.prepare(
          'UPDATE ai_accounts SET deleted_at = COALESCE(deleted_at, ?), updated_at = ? WHERE id = ?',
        )
          .bind(nowIso, nowIso, accountId)
          .run();
        return jsonResponse({ ok: true, softDeleted: true });
      }

      const stmts: D1PreparedStatement[] = [];
      if (existing.external_identity_key && !existing.external_identity_key.includes('@')) {
        stmts.push(
          env.DB.prepare(
            `INSERT OR REPLACE INTO deleted_account_tombstones (external_identity_key, account_id, deleted_at)
             VALUES (?, ?, ?)`,
          ).bind(existing.external_identity_key, accountId, nowIso),
        );
      }
      stmts.push(env.DB.prepare('DELETE FROM ai_accounts WHERE id = ?').bind(accountId));
      await env.DB.batch(stmts);
      return jsonResponse({ ok: true, purged: true });
    }
  }

  const restoreMatch = /^\/api\/v1\/accounts\/([^/]+)\/restore$/.exec(url.pathname);
  if (restoreMatch && request.method === 'POST') {
    const accountId = decodeURIComponent(restoreMatch[1]!);
    const existing = await env.DB.prepare('SELECT id, external_identity_key FROM ai_accounts WHERE id = ?')
      .bind(accountId)
      .first<{ id: string; external_identity_key: string | null }>();
    if (!existing) {
      return errorResponse('NOT_FOUND', 'Không tìm thấy tài khoản để khôi phục', 404);
    }

    const nowIso = new Date().toISOString();
    const stmts: D1PreparedStatement[] = [
      env.DB.prepare(
        'UPDATE ai_accounts SET deleted_at = NULL, updated_at = ? WHERE id = ?',
      ).bind(nowIso, accountId),
    ];
    if (existing.external_identity_key) {
      stmts.push(
        env.DB.prepare('DELETE FROM deleted_account_tombstones WHERE external_identity_key = ?').bind(
          existing.external_identity_key,
        ),
      );
    }
    await env.DB.batch(stmts);

    const settings = await getOrCreateOwnerSettings(env.DB, env.DEFAULT_TIMEZONE);
    const [updatedRow, groupsRes] = await Promise.all([
      env.DB.prepare('SELECT * FROM ai_accounts WHERE id = ?').bind(accountId).first<Record<string, unknown>>(),
      env.DB.prepare('SELECT * FROM quota_groups WHERE account_id = ?').bind(accountId).all<Record<string, unknown>>(),
    ]);
    return jsonResponse({
      ok: true,
      account: mapAccountRow(
        updatedRow!,
        groupsRes.results.map(mapQuotaGroupRow),
        settings.staleThresholdMinutes,
      ),
    });
  }

  const notifMatch = /^\/api\/v1\/accounts\/([^/]+)\/notifications$/.exec(url.pathname);
  if (notifMatch && request.method === 'PUT') {
    const accountId = decodeURIComponent(notifMatch[1]!);
    const exists = await env.DB.prepare('SELECT id FROM ai_accounts WHERE id = ?')
      .bind(accountId)
      .first<{ id: string }>();
    if (!exists) return errorResponse('NOT_FOUND', 'Không tìm thấy tài khoản', 404);

    const body = await request.json().catch(() => null);
    const parsed = NotificationPrefsUpdateSchema.safeParse(body);
    if (!parsed.success) {
      return errorResponse('VALIDATION_ERROR', 'Cấu hình thông báo không hợp lệ', 400);
    }

    const currentRow = await env.DB.prepare(
      'SELECT * FROM account_notification_prefs WHERE account_id = ?',
    )
      .bind(accountId)
      .first<Record<string, unknown>>();
    const current = mapNotificationPrefsRow(accountId, currentRow);
    const d = parsed.data;
    const nowIso = new Date().toISOString();

    await env.DB.prepare(
      `INSERT INTO account_notification_prefs
       (account_id, enabled, notify_below_20, notify_below_10, notify_exhausted, notify_reset_observed, notify_auth_required, notify_sync_failure, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(account_id) DO UPDATE SET
         enabled = excluded.enabled,
         notify_below_20 = excluded.notify_below_20,
         notify_below_10 = excluded.notify_below_10,
         notify_exhausted = excluded.notify_exhausted,
         notify_reset_observed = excluded.notify_reset_observed,
         notify_auth_required = excluded.notify_auth_required,
         notify_sync_failure = excluded.notify_sync_failure,
         updated_at = excluded.updated_at`,
    )
      .bind(
        accountId,
        (d.enabled ?? current.enabled) ? 1 : 0,
        (d.notifyBelow20 ?? current.notifyBelow20) ? 1 : 0,
        (d.notifyBelow10 ?? current.notifyBelow10) ? 1 : 0,
        (d.notifyExhausted ?? current.notifyExhausted) ? 1 : 0,
        (d.notifyResetObserved ?? current.notifyResetObserved) ? 1 : 0,
        (d.notifyAuthRequired ?? current.notifyAuthRequired) ? 1 : 0,
        (d.notifySyncFailure ?? current.notifySyncFailure) ? 1 : 0,
        nowIso,
      )
      .run();

    const updated = await env.DB.prepare(
      'SELECT * FROM account_notification_prefs WHERE account_id = ?',
    )
      .bind(accountId)
      .first<Record<string, unknown>>();
    return jsonResponse({ preferences: mapNotificationPrefsRow(accountId, updated) });
  }

  const manualMatch = /^\/api\/v1\/accounts\/([^/]+)\/manual-quota$/.exec(url.pathname);
  if (manualMatch && request.method === 'POST') {
    const accountId = decodeURIComponent(manualMatch[1]!);
    const accountRow = await env.DB.prepare('SELECT id, connection_status FROM ai_accounts WHERE id = ? AND deleted_at IS NULL')
      .bind(accountId)
      .first<{ id: string; connection_status: string }>();
    if (!accountRow) return errorResponse('NOT_FOUND', 'Không tìm thấy tài khoản', 404);

    const body = await request.json().catch(() => null);
    const parsed = ManualQuotaSchema.safeParse(body);
    if (!parsed.success) {
      return errorResponse('VALIDATION_ERROR', 'Dữ liệu hạn mức thủ công không hợp lệ', 400);
    }

    const nowIso = new Date().toISOString();
    const normalized = manualQuotaProvider.normalize({
      accountId,
      fetchedAt: nowIso,
      payload: parsed.data,
    });
    const g = normalized.groups[0]!;

    await env.DB.batch([
      env.DB.prepare(
        `INSERT INTO quota_groups
         (id, account_id, provider_id, quota_category, group_key, group_name, bucket_id, bucket_name,
          window_type, model_names_json, remaining_percent, remaining_amount, total_amount, unit,
          reset_at_utc, availability_status, data_source, fetched_at, raw_description)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, '[]', ?, ?, ?, ?, ?, ?, 'manual', ?, ?)
         ON CONFLICT(account_id, quota_category, group_key, bucket_id) DO UPDATE SET
           group_name = excluded.group_name,
           bucket_name = excluded.bucket_name,
           window_type = excluded.window_type,
           remaining_percent = excluded.remaining_percent,
           remaining_amount = excluded.remaining_amount,
           total_amount = excluded.total_amount,
           unit = excluded.unit,
           reset_at_utc = excluded.reset_at_utc,
           availability_status = excluded.availability_status,
           data_source = 'manual',
           fetched_at = excluded.fetched_at,
           raw_description = excluded.raw_description`,
      ).bind(
        crypto.randomUUID(),
        accountId,
        g.providerId,
        g.quotaCategory,
        g.groupKey,
        g.groupName,
        g.bucketId,
        g.bucketName,
        g.windowType,
        g.remainingPercent,
        g.remainingAmount,
        g.totalAmount,
        g.unit,
        g.resetAtUtc,
        g.availabilityStatus,
        nowIso,
        g.rawDescription,
      ),
      env.DB.prepare(
        `INSERT INTO quota_snapshots
         (id, account_id, provider_id, quota_category, group_key, group_name, bucket_id, window_type,
          remaining_percent, remaining_amount, total_amount, percent_delta, reset_observed, reset_at_utc,
          data_source, captured_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, 0, ?, 'manual', ?)`,
      ).bind(
        crypto.randomUUID(),
        accountId,
        g.providerId,
        g.quotaCategory,
        g.groupKey,
        g.groupName,
        g.bucketId,
        g.windowType,
        g.remainingPercent,
        g.remainingAmount,
        g.totalAmount,
        g.resetAtUtc,
        nowIso,
      ),
      env.DB.prepare(
        `UPDATE ai_accounts
         SET connection_status = CASE WHEN connection_status = 'pending' THEN 'manual_only' ELSE connection_status END,
             updated_at = ?
         WHERE id = ?`,
      ).bind(nowIso, accountId),
    ]);

    return jsonResponse({ ok: true, group: g });
  }

  const refreshMatch = /^\/api\/v1\/accounts\/([^/]+)\/request-refresh$/.exec(url.pathname);
  if (refreshMatch && request.method === 'POST') {
    const accountId = decodeURIComponent(refreshMatch[1]!);
    const nowIso = new Date().toISOString();
    const res = await env.DB.prepare(
      'UPDATE ai_accounts SET refresh_requested_at = ?, updated_at = ? WHERE id = ? AND deleted_at IS NULL',
    )
      .bind(nowIso, nowIso, accountId)
      .run();
    if ((res.meta.changes ?? 0) === 0) {
      return errorResponse('NOT_FOUND', 'Không tìm thấy tài khoản', 404);
    }
    return jsonResponse({ ok: true, refreshRequestedAt: nowIso });
  }

  const disconnectMatch = /^\/api\/v1\/accounts\/([^/]+)\/disconnect$/.exec(url.pathname);
  if (disconnectMatch && request.method === 'POST') {
    const accountId = decodeURIComponent(disconnectMatch[1]!);
    const nowIso = new Date().toISOString();
    const res = await env.DB.prepare(
      `UPDATE ai_accounts
       SET connection_status = 'disconnected',
           disconnected_at = ?,
           last_error_code = 'USER_DISCONNECTED',
           last_error_message = 'Người dùng đã ngắt liên kết tài khoản trên bảng điều khiển.',
           updated_at = ?
       WHERE id = ? AND deleted_at IS NULL`,
    )
      .bind(nowIso, nowIso, accountId)
      .run();
    if ((res.meta.changes ?? 0) === 0) {
      return errorResponse('NOT_FOUND', 'Không tìm thấy tài khoản', 404);
    }
    return jsonResponse({ ok: true, disconnectedAt: nowIso });
  }

  return null;
}

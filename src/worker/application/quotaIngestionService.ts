import { evaluateAccountAlerts, type CandidateAlert } from '../../shared/domain/alerts';
import {
  detectObservedReset,
  parseResetTimeUtc,
  redactSensitiveText,
} from '../../shared/domain/quotaTime';
import type {
  ConnectionStatus,
  PlanTier,
  QuotaGroupState,
} from '../../shared/domain/types';
import type { SyncAccountReportSchema } from '../../shared/domain/validation';
import { antigravityCliProvider } from '../../shared/providers/antigravityCliProvider';
import type { z } from 'zod';
import type { Env } from '../env';
import { getOrCreateOwnerSettings, mapNotificationPrefsRow } from '../infrastructure/db';
import { signHmacSha256Hex } from '../infrastructure/hmac';

type SyncAccountReport = z.infer<typeof SyncAccountReportSchema>;

export interface IngestSummary {
  processedAccounts: number;
  updatedGroups: number;
  snapshotsRecorded: number;
  resetsObserved: number;
  alertsTriggered: number;
  dispatchedToLifehub: number;
  skippedDeletedAccounts: number;
  ignoredStaleReports: number;
  migratedIdentityKeys: number;
}

function resolveLifehubWebhookPath(webhookUrl: string | undefined): string {
  const raw = (webhookUrl ?? '').trim();
  if (!raw) return '/api/ai-cockpit/webhook/alert';
  if (raw.startsWith('/')) return raw;
  try {
    const parsed = new URL(raw);
    return `${parsed.pathname}${parsed.search}`;
  } catch {
    return '/api/ai-cockpit/webhook/alert';
  }
}

export async function dispatchAlertToLifehub(
  env: Env,
  alert: { id: string; accountId: string | null; alertType: string; title: string; body: string; createdAt: string },
  fetchFn?: typeof fetch,
): Promise<boolean> {
  const webhookUrl = env.LIFEHUB_WEBHOOK_URL?.trim();
  const webhookSecret = env.LIFEHUB_WEBHOOK_SECRET?.trim();
  if (!webhookSecret) return false;
  if (!fetchFn && !env.LIFEHUB && !webhookUrl) return false;

  const timestampSec = String(Math.floor(Date.now() / 1000));
  const bodyJson = JSON.stringify({
    eventId: alert.id,
    accountId: alert.accountId,
    alertType: alert.alertType,
    title: alert.title,
    body: alert.body,
    handoffPath: alert.accountId ? `/ai-cockpit?accountId=${encodeURIComponent(alert.accountId)}` : '/ai-cockpit',
    occurredAt: alert.createdAt,
  });
  const signature = await signHmacSha256Hex(webhookSecret, `${timestampSec}.${alert.id}.${bodyJson}`);

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 4000);
  try {
    const reqInit: RequestInit = {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-AI-Cockpit-Timestamp': timestampSec,
        'X-AI-Cockpit-Event-Id': alert.id,
        'X-AI-Cockpit-Signature': signature,
      },
      body: bodyJson,
      signal: controller.signal,
    };

    let res: Response;
    if (fetchFn && webhookUrl) {
      res = await fetchFn(webhookUrl, reqInit);
    } else if (env.LIFEHUB) {
      const path = resolveLifehubWebhookPath(webhookUrl);
      res = await env.LIFEHUB.fetch(new Request(`https://lifehub.internal${path}`, reqInit));
    } else if (webhookUrl) {
      res = await fetch(webhookUrl, reqInit);
    } else {
      return false;
    }
    return res.ok;
  } catch {
    return false;
  } finally {
    clearTimeout(timer);
  }
}

export async function ingestAccountSyncBatch(
  env: Env,
  params: {
    deviceId: string;
    agentVersion: string;
    agyCliVersion: string | null;
    syncedAt: string;
    accounts: SyncAccountReport[];
    fetchFn?: typeof fetch;
  },
): Promise<IngestSummary> {
  const nowIso = new Date().toISOString();
  const settings = await getOrCreateOwnerSettings(env.DB, env.DEFAULT_TIMEZONE);

  await env.DB.prepare(
    `UPDATE sync_devices
     SET agent_version = ?, agy_cli_version = COALESCE(?, agy_cli_version), status = 'active',
         last_seen_at = ?, last_sync_at = ?, last_error = NULL, updated_at = ?
     WHERE id = ?`,
  )
    .bind(
      params.agentVersion,
      params.agyCliVersion,
      nowIso,
      params.syncedAt,
      nowIso,
      params.deviceId,
    )
    .run();

  const summary: IngestSummary = {
    processedAccounts: 0,
    updatedGroups: 0,
    snapshotsRecorded: 0,
    resetsObserved: 0,
    alertsTriggered: 0,
    dispatchedToLifehub: 0,
    skippedDeletedAccounts: 0,
    ignoredStaleReports: 0,
    migratedIdentityKeys: 0,
  };

  for (const report of params.accounts) {
    summary.processedAccounts += 1;

    // 1. Check permanent deletion tombstones before creating or updating anything.
    const tombByKey = await env.DB.prepare(
      'SELECT external_identity_key FROM deleted_account_tombstones WHERE external_identity_key = ?',
    )
      .bind(report.externalIdentityKey)
      .first<{ external_identity_key: string }>();
    const tombByPrev =
      !tombByKey && report.previousExternalIdentityKey
        ? await env.DB.prepare(
            'SELECT external_identity_key FROM deleted_account_tombstones WHERE external_identity_key = ?',
          )
            .bind(report.previousExternalIdentityKey)
            .first<{ external_identity_key: string }>()
        : null;
    if (tombByKey || tombByPrev) {
      summary.skippedDeletedAccounts += 1;
      continue;
    }

    // 2. Match by explicit accountId -> opaque externalIdentityKey -> one-time previousExternalIdentityKey.
    let existing = report.accountId
      ? await env.DB.prepare('SELECT * FROM ai_accounts WHERE id = ?')
          .bind(report.accountId)
          .first<Record<string, unknown>>()
      : null;

    if (!existing) {
      existing = await env.DB.prepare('SELECT * FROM ai_accounts WHERE external_identity_key = ?')
        .bind(report.externalIdentityKey)
        .first<Record<string, unknown>>();
    }

    let matchedViaPreviousKey = false;
    if (!existing && report.previousExternalIdentityKey) {
      existing = await env.DB.prepare('SELECT * FROM ai_accounts WHERE external_identity_key = ?')
        .bind(report.previousExternalIdentityKey)
        .first<Record<string, unknown>>();
      if (existing) matchedViaPreviousKey = true;
    }

    // Never resurrect a soft-deleted account from Companion background sync.
    if (existing && existing['deleted_at'] !== null && existing['deleted_at'] !== undefined) {
      summary.skippedDeletedAccounts += 1;
      continue;
    }

    const accountId = existing ? String(existing['id']) : (report.accountId ?? crypto.randomUUID());
    const previousStatus = existing ? (String(existing['connection_status']) as ConnectionStatus) : null;
    const existingSyncedMs = existing?.['last_synced_at'] ? Date.parse(String(existing['last_synced_at'])) : NaN;
    const incomingSyncedMs = Date.parse(params.syncedAt);
    const isAccountReportOlder =
      Number.isFinite(existingSyncedMs) &&
      Number.isFinite(incomingSyncedMs) &&
      incomingSyncedMs < existingSyncedMs;

    if (isAccountReportOlder) {
      summary.ignoredStaleReports += 1;
    }

    const shareEmail = existing
      ? Number(existing['share_email_to_cloud'] ?? 0) === 1
      : report.shareEmailToCloud;
    const safeEmail = shareEmail && report.email ? report.email.trim().toLowerCase() : null;

    let normalizedGroups: Array<Omit<QuotaGroupState, 'id'>> = [];
    let inferredPlanTier: PlanTier = report.inferredPlanTier;

    if (report.rawAgyUsage !== undefined || report.rawAgyCredits !== undefined) {
      const normalized = antigravityCliProvider.normalize({
        accountId,
        fetchedAt: params.syncedAt,
        payload: {
          usage: report.rawAgyUsage,
          credits: report.rawAgyCredits,
        },
      });
      normalizedGroups = normalized.groups;
      if (inferredPlanTier === 'unknown') {
        inferredPlanTier = normalized.inferredPlanTier;
      }
    }

    if (report.quotas.length > 0) {
      const explicitGroups: Array<Omit<QuotaGroupState, 'id'>> = report.quotas.map((q) => ({
        accountId,
        providerId: q.providerId,
        quotaCategory: q.quotaCategory,
        groupKey: q.groupKey,
        groupName: q.groupName,
        bucketId: q.bucketId,
        bucketName: q.bucketName,
        windowType: q.windowType,
        modelNames: q.modelNames,
        remainingPercent: q.remainingPercent,
        remainingAmount: q.remainingAmount ?? null,
        totalAmount: q.totalAmount ?? null,
        unit: q.unit,
        resetAtUtc: parseResetTimeUtc(q.resetAtUtc),
        availabilityStatus: q.availabilityStatus,
        dataSource: q.dataSource,
        fetchedAt: q.fetchedAt,
        rawDescription: redactSensitiveText(q.rawDescription, !shareEmail),
      }));
      // Deduplicate by (quotaCategory, groupKey, bucketId), preferring explicit items
      const map = new Map<string, Omit<QuotaGroupState, 'id'>>();
      for (const g of normalizedGroups) {
        map.set(`${g.quotaCategory}:${g.groupKey}:${g.bucketId}`, g);
      }
      for (const g of explicitGroups) {
        map.set(`${g.quotaCategory}:${g.groupKey}:${g.bucketId}`, g);
      }
      normalizedGroups = [...map.values()];
    }

    const existingPlanSource = existing ? String(existing['plan_source']) : 'unknown';
    const existingPlanTier = existing ? (String(existing['plan_tier']) as PlanTier) : 'unknown';
    const reportPlanSource = report.planSource ?? 'inferred';
    const nextPlanTier =
      reportPlanSource === 'provider_verified' && inferredPlanTier !== 'unknown'
        ? inferredPlanTier
        : existingPlanSource === 'user_declared'
          ? existingPlanTier
          : inferredPlanTier !== 'unknown'
            ? inferredPlanTier
            : existingPlanTier;
    const nextPlanSource =
      reportPlanSource === 'provider_verified' && inferredPlanTier !== 'unknown'
        ? 'provider_verified'
        : existingPlanSource === 'user_declared'
          ? 'user_declared'
          : inferredPlanTier !== 'unknown'
            ? reportPlanSource === 'unknown'
              ? 'inferred'
              : reportPlanSource
            : existingPlanSource;

    const safeErrMsg = report.errorMessage ? redactSensitiveText(report.errorMessage, !shareEmail).slice(0, 500) : null;
    const hasLiveQuota = normalizedGroups.some(
      (g) => g.dataSource === 'live_cli' || g.dataSource === 'gcp_api',
    );
    const nextLiveAt =
      (report.connectionStatus === 'connected' || report.connectionStatus === 'unlinked_cli') && hasLiveQuota
        ? params.syncedAt
        : existing?.['last_live_data_at']
          ? String(existing['last_live_data_at'])
          : null;
    const nextSyncedAt =
      hasLiveQuota || !existing?.['last_synced_at']
        ? params.syncedAt
        : String(existing['last_synced_at']);

    if (!existing) {
      await env.DB.prepare(
        `INSERT INTO ai_accounts
         (id, external_identity_key, email, share_email_to_cloud, display_name, avatar_icon, color,
          plan_tier, plan_source, connection_status, account_group, tags_json, notes, is_favorite, sort_order,
          last_authenticated_at, last_synced_at, last_live_data_at, last_error_code, last_error_message,
          refresh_requested_at, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, 'Cpu', '#315C49', ?, ?, ?, 'Cá nhân', '[]', '', 0, 100, ?, ?, ?, ?, ?, NULL, ?, ?)`,
      )
        .bind(
          accountId,
          report.externalIdentityKey,
          safeEmail,
          report.shareEmailToCloud ? 1 : 0,
          report.displayName,
          nextPlanTier,
          nextPlanSource,
          report.connectionStatus,
          report.lastAuthenticatedAt ?? null,
          nextSyncedAt,
          nextLiveAt,
          report.errorCode ?? null,
          safeErrMsg,
          nowIso,
          nowIso,
        )
        .run();

      await env.DB.prepare(
        `INSERT OR IGNORE INTO account_notification_prefs (account_id, updated_at) VALUES (?, ?)`,
      )
        .bind(accountId, nowIso)
        .run();
    } else {
      if (matchedViaPreviousKey) {
        summary.migratedIdentityKeys += 1;
      }
      if (!isAccountReportOlder) {
        const nextDisconnectedAt =
          report.connectionStatus === 'connected'
            ? null
            : existing['disconnected_at']
              ? String(existing['disconnected_at'])
              : null;

        await env.DB.prepare(
          `UPDATE ai_accounts
           SET external_identity_key = ?,
               email = CASE WHEN share_email_to_cloud = 0 THEN NULL WHEN ? IS NOT NULL THEN ? ELSE email END,
               plan_tier = ?,
               plan_source = ?,
               connection_status = ?,
               disconnected_at = ?,
               last_authenticated_at = COALESCE(?, last_authenticated_at),
               last_synced_at = ?,
               last_live_data_at = ?,
               last_error_code = ?,
               last_error_message = ?,
               refresh_requested_at = NULL,
               updated_at = ?
           WHERE id = ?`,
        )
          .bind(
            matchedViaPreviousKey || !existing['external_identity_key']
              ? report.externalIdentityKey
              : String(existing['external_identity_key']),
            safeEmail,
            safeEmail,
            nextPlanTier,
            nextPlanSource,
            report.connectionStatus,
            nextDisconnectedAt,
            report.lastAuthenticatedAt ?? null,
            nextSyncedAt,
            nextLiveAt,
            report.errorCode ?? null,
            safeErrMsg,
            nowIso,
            accountId,
          )
          .run();
      } else if (matchedViaPreviousKey) {
        await env.DB.prepare(
          'UPDATE ai_accounts SET external_identity_key = ?, updated_at = ? WHERE id = ?',
        )
          .bind(report.externalIdentityKey, nowIso, accountId)
          .run();
      }
    }

    // Fetch existing groups for monotonic freshness check, delta/reset detection, and obsolete bucket pruning
    const prevGroupsRes = await env.DB.prepare(
      'SELECT id, provider_id, quota_category, group_key, bucket_id, remaining_percent, reset_at_utc, fetched_at FROM quota_groups WHERE account_id = ?',
    )
      .bind(accountId)
      .all<Record<string, unknown>>();

    const prevGroupMap = new Map<
      string,
      {
        id: string;
        providerId: string;
        quotaCategory: string;
        groupKey: string;
        bucketId: string;
        remainingPercent: number | null;
        resetAtUtc: string | null;
        fetchedAt: string;
      }
    >();
    for (const row of prevGroupsRes.results) {
      prevGroupMap.set(`${String(row['group_key'])}:${String(row['bucket_id'])}`, {
        id: String(row['id']),
        providerId: String(row['provider_id']),
        quotaCategory: String(row['quota_category']),
        groupKey: String(row['group_key']),
        bucketId: String(row['bucket_id']),
        remainingPercent:
          row['remaining_percent'] !== null && row['remaining_percent'] !== undefined
            ? Number(row['remaining_percent'])
            : null,
        resetAtUtc: row['reset_at_utc'] ? String(row['reset_at_utc']) : null,
        fetchedAt: String(row['fetched_at']),
      });
    }

    const enrichedGroups: Array<Omit<QuotaGroupState, 'id'> & { resetObserved: boolean }> = [];
    const dbStmts: D1PreparedStatement[] = [];
    const liveAntigravityKeys = new Set<string>();

    for (const g of normalizedGroups) {
      const key = `${g.groupKey}:${g.bucketId}`;
      if (g.providerId === 'antigravity-cli' && g.quotaCategory === 'antigravity_quota' && g.dataSource === 'live_cli') {
        liveAntigravityKeys.add(key);
      }

      const prev = prevGroupMap.get(key) ?? null;
      if (prev) {
        const prevFetchedMs = Date.parse(prev.fetchedAt);
        const incomingFetchedMs = Date.parse(g.fetchedAt);
        if (Number.isFinite(prevFetchedMs) && Number.isFinite(incomingFetchedMs) && incomingFetchedMs < prevFetchedMs) {
          summary.ignoredStaleReports += 1;
          continue;
        }
      }

      summary.updatedGroups += 1;
      const resetObserved = detectObservedReset(prev, {
        remainingPercent: g.remainingPercent,
        resetAtUtc: g.resetAtUtc,
      });
      if (resetObserved) summary.resetsObserved += 1;

      const percentDelta =
        prev?.remainingPercent !== null &&
        prev?.remainingPercent !== undefined &&
        g.remainingPercent !== null
          ? Math.round((g.remainingPercent - prev.remainingPercent) * 10) / 10
          : null;

      dbStmts.push(
        env.DB.prepare(
          `INSERT INTO quota_groups
           (id, account_id, provider_id, quota_category, group_key, group_name, bucket_id, bucket_name,
            window_type, model_names_json, remaining_percent, remaining_amount, total_amount, unit,
            reset_at_utc, availability_status, data_source, fetched_at, raw_description)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
           ON CONFLICT(account_id, quota_category, group_key, bucket_id) DO UPDATE SET
             provider_id = excluded.provider_id,
             group_name = excluded.group_name,
             bucket_name = excluded.bucket_name,
             window_type = excluded.window_type,
             model_names_json = excluded.model_names_json,
             remaining_percent = excluded.remaining_percent,
             remaining_amount = excluded.remaining_amount,
             total_amount = excluded.total_amount,
             unit = excluded.unit,
             reset_at_utc = excluded.reset_at_utc,
             availability_status = excluded.availability_status,
             data_source = excluded.data_source,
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
          JSON.stringify(g.modelNames),
          g.remainingPercent,
          g.remainingAmount,
          g.totalAmount,
          g.unit,
          g.resetAtUtc,
          g.availabilityStatus,
          g.dataSource,
          g.fetchedAt,
          g.rawDescription,
        ),
      );

      // Deduplicate snapshot history: record when first seen, value changed >= 0.5%, reset observed, or last snapshot > 30m ago
      const latestSnap = await env.DB.prepare(
        `SELECT remaining_percent, remaining_amount, reset_at_utc, captured_at
         FROM quota_snapshots
         WHERE account_id = ? AND quota_category = ? AND group_key = ? AND bucket_id = ?
         ORDER BY captured_at DESC
         LIMIT 1`,
      )
        .bind(accountId, g.quotaCategory, g.groupKey, g.bucketId)
        .first<{
          remaining_percent: number | null;
          remaining_amount: number | null;
          reset_at_utc: string | null;
          captured_at: string;
        }>();

      const shouldRecordSnapshot =
        !latestSnap ||
        resetObserved ||
        Math.abs((g.remainingPercent ?? 0) - (latestSnap.remaining_percent ?? 0)) >= 0.5 ||
        g.remainingAmount !== latestSnap.remaining_amount ||
        g.resetAtUtc !== latestSnap.reset_at_utc ||
        Date.parse(g.fetchedAt) - Date.parse(latestSnap.captured_at) >= 30 * 60_000;

      if (shouldRecordSnapshot) {
        summary.snapshotsRecorded += 1;
        dbStmts.push(
          env.DB.prepare(
            `INSERT INTO quota_snapshots
             (id, account_id, provider_id, quota_category, group_key, group_name, bucket_id, window_type,
              remaining_percent, remaining_amount, total_amount, percent_delta, reset_observed, reset_at_utc,
              data_source, captured_at)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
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
            percentDelta,
            resetObserved ? 1 : 0,
            g.resetAtUtc,
            g.dataSource,
            g.fetchedAt,
          ),
        );
      }

      enrichedGroups.push({ ...g, resetObserved });
    }

    // Prune obsolete antigravity_quota buckets only when a fresh live CLI response returned active buckets
    if (!isAccountReportOlder && report.connectionStatus === 'connected' && liveAntigravityKeys.size > 0) {
      for (const [key, prev] of prevGroupMap.entries()) {
        if (
          prev.providerId === 'antigravity-cli' &&
          prev.quotaCategory === 'antigravity_quota' &&
          !liveAntigravityKeys.has(key)
        ) {
          dbStmts.push(env.DB.prepare('DELETE FROM quota_groups WHERE id = ?').bind(prev.id));
        }
      }
    }

    if (report.errorCode || report.connectionStatus !== 'connected') {
      dbStmts.push(
        env.DB.prepare(
          `INSERT INTO sync_logs (id, account_id, device_id, level, code, message, created_at)
           VALUES (?, ?, ?, ?, ?, ?, ?)`,
        ).bind(
          crypto.randomUUID(),
          accountId,
          params.deviceId,
          report.connectionStatus === 'needs_reauth' || report.connectionStatus === 'error'
            ? 'error'
            : 'warn',
          report.errorCode ?? report.connectionStatus.toUpperCase(),
          safeErrMsg ?? `Trạng thái đồng bộ: ${report.connectionStatus}`,
          nowIso,
        ),
      );
    }

    for (let i = 0; i < dbStmts.length; i += 40) {
      await env.DB.batch(dbStmts.slice(i, i + 40));
    }

    const prefRow = await env.DB.prepare(
      'SELECT * FROM account_notification_prefs WHERE account_id = ?',
    )
      .bind(accountId)
      .first<Record<string, unknown>>();
    const prefs = mapNotificationPrefsRow(accountId, prefRow);

    const candidateAlerts: CandidateAlert[] = evaluateAccountAlerts({
      accountId,
      accountDisplayName: existing ? String(existing['display_name']) : report.displayName,
      previousConnectionStatus: previousStatus,
      currentConnectionStatus: report.connectionStatus,
      globalEnabled: settings.globalNotificationsEnabled,
      prefs,
      previousGroups: prevGroupMap,
      currentGroups: enrichedGroups,
      nowIso,
    });

    for (const candidate of candidateAlerts) {
      const alertId = crypto.randomUUID();
      const ins = await env.DB.prepare(
        `INSERT OR IGNORE INTO alert_events
         (id, account_id, alert_type, dedup_key, title, body, dispatched_to_lifehub, created_at)
         VALUES (?, ?, ?, ?, ?, ?, 0, ?)`,
      )
        .bind(
          alertId,
          candidate.accountId,
          candidate.alertType,
          candidate.dedupKey,
          candidate.title,
          candidate.body,
          nowIso,
        )
        .run();

      if ((ins.meta.changes ?? 0) > 0) {
        summary.alertsTriggered += 1;
        const sent = await dispatchAlertToLifehub(
          env,
          {
            id: alertId,
            accountId: candidate.accountId,
            alertType: candidate.alertType,
            title: candidate.title,
            body: candidate.body,
            createdAt: nowIso,
          },
          params.fetchFn,
        );
        if (sent) {
          summary.dispatchedToLifehub += 1;
          await env.DB.prepare('UPDATE alert_events SET dispatched_to_lifehub = 1 WHERE id = ?')
            .bind(alertId)
            .run();
        }
      }
    }
  }

  return summary;
}

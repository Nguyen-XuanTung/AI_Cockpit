import type { Env } from '../env';
import { getOrCreateOwnerSettings } from '../infrastructure/db';
import { dispatchAlertToLifehub } from './quotaIngestionService';

export interface RetentionTickSummary {
  markedOfflineDevices: number;
  prolongedFailureAlerts: number;
  prunedSnapshots: number;
  prunedLogs: number;
}

export async function runRetentionAndHealthTick(
  env: Env,
  options?: { nowMs?: number; fetchFn?: typeof fetch },
): Promise<RetentionTickSummary> {
  const nowMs = options?.nowMs ?? Date.now();
  const nowIso = new Date(nowMs).toISOString();
  const settings = await getOrCreateOwnerSettings(env.DB, env.DEFAULT_TIMEZONE);

  const summary: RetentionTickSummary = {
    markedOfflineDevices: 0,
    prolongedFailureAlerts: 0,
    prunedSnapshots: 0,
    prunedLogs: 0,
  };

  const offlineCutoff = new Date(nowMs - settings.staleThresholdMinutes * 60_000).toISOString();
  const offlineRes = await env.DB.prepare(
    `UPDATE sync_devices
     SET status = 'offline', updated_at = ?
     WHERE revoked_at IS NULL AND status = 'active' AND (last_seen_at IS NULL OR last_seen_at < ?)`,
  )
    .bind(nowIso, offlineCutoff)
    .run();
  summary.markedOfflineDevices = offlineRes.meta.changes ?? 0;

  if (settings.globalNotificationsEnabled) {
    const prolongedCutoff = new Date(nowMs - settings.prolongedFailureMinutes * 60_000).toISOString();
    const stalledDevices = await env.DB.prepare(
      `SELECT id, device_name, last_seen_at
       FROM sync_devices
       WHERE revoked_at IS NULL AND status != 'paused' AND last_seen_at IS NOT NULL AND last_seen_at < ?`,
    )
      .bind(prolongedCutoff)
      .all<{ id: string; device_name: string; last_seen_at: string }>();

    for (const dev of stalledDevices.results) {
      const dedupKey = `sync-failure:${dev.id}:${nowIso.slice(0, 10)}`;
      const alertId = crypto.randomUUID();
      const title = `Companion ngoại tuyến kéo dài: ${dev.device_name}`;
      const body = `Thiết bị ${dev.device_name} chưa đồng bộ từ ${dev.last_seen_at}. Dữ liệu trên dashboard hiện là bản đệm.`;
      const ins = await env.DB.prepare(
        `INSERT OR IGNORE INTO alert_events
         (id, account_id, alert_type, dedup_key, title, body, dispatched_to_lifehub, created_at)
         VALUES (?, NULL, 'sync_failure', ?, ?, ?, 0, ?)`,
      )
        .bind(alertId, dedupKey, title, body, nowIso)
        .run();

      if ((ins.meta.changes ?? 0) > 0) {
        summary.prolongedFailureAlerts += 1;
        const sent = await dispatchAlertToLifehub(
          env,
          {
            id: alertId,
            accountId: null,
            alertType: 'sync_failure',
            title,
            body,
            createdAt: nowIso,
          },
          options?.fetchFn,
        );
        if (sent) {
          await env.DB.prepare('UPDATE alert_events SET dispatched_to_lifehub = 1 WHERE id = ?')
            .bind(alertId)
            .run();
        }
      }
    }
  }

  const snapCutoff = new Date(nowMs - settings.snapshotRetentionDays * 86_400_000).toISOString();
  const logCutoff = new Date(nowMs - 30 * 86_400_000).toISOString();
  const nonceCutoffMs = nowMs - 15 * 60_000;
  const rateCutoffMs = nowMs - 3_600_000;

  const batchRes = await env.DB.batch([
    env.DB.prepare('DELETE FROM quota_snapshots WHERE captured_at < ?').bind(snapCutoff),
    env.DB.prepare('DELETE FROM sync_logs WHERE created_at < ?').bind(logCutoff),
    env.DB.prepare('DELETE FROM sync_nonces WHERE created_at_ms < ?').bind(nonceCutoffMs),
    env.DB.prepare('DELETE FROM rate_limits WHERE window_start_ms < ?').bind(rateCutoffMs),
    env.DB.prepare('DELETE FROM sessions WHERE expires_at < ? OR (revoked_at IS NOT NULL AND revoked_at < ?)').bind(
      nowIso,
      nowIso,
    ),
    env.DB.prepare('DELETE FROM auth_handoff_tokens WHERE expires_at < ?').bind(nowIso),
    env.DB.prepare('DELETE FROM device_pair_codes WHERE expires_at < ?').bind(nowIso),
  ]);

  summary.prunedSnapshots = batchRes[0]?.meta.changes ?? 0;
  summary.prunedLogs = batchRes[1]?.meta.changes ?? 0;

  return summary;
}

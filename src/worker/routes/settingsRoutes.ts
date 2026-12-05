import { OwnerSettingsUpdateSchema } from '../../shared/domain/validation';
import type { Env } from '../env';
import { getOrCreateOwnerSettings, mapAlertEventRow } from '../infrastructure/db';
import { errorResponse, jsonResponse } from '../middleware/securityHeaders';

export async function handleSettingsRoutes(
  request: Request,
  url: URL,
  env: Env,
): Promise<Response | null> {
  if (url.pathname === '/api/v1/settings' && request.method === 'GET') {
    const settings = await getOrCreateOwnerSettings(env.DB, env.DEFAULT_TIMEZONE);
    return jsonResponse({ settings });
  }

  if (url.pathname === '/api/v1/settings' && (request.method === 'PATCH' || request.method === 'PUT')) {
    const body = await request.json().catch(() => null);
    const parsed = OwnerSettingsUpdateSchema.safeParse(body);
    if (!parsed.success) {
      return errorResponse('VALIDATION_ERROR', 'Cài đặt hệ thống không hợp lệ', 400);
    }

    const cur = await getOrCreateOwnerSettings(env.DB, env.DEFAULT_TIMEZONE);
    const d = parsed.data;
    const nowIso = new Date().toISOString();

    await env.DB.prepare(
      `UPDATE owner_profile
       SET timezone = ?, theme = ?, default_poll_interval_seconds = ?, stale_threshold_minutes = ?,
           snapshot_retention_days = ?, prolonged_failure_minutes = ?, global_notifications_enabled = ?,
           updated_at = ?
       WHERE id = 'owner'`,
    )
      .bind(
        d.timezone ?? cur.timezone,
        d.theme ?? cur.theme,
        d.defaultPollIntervalSeconds ?? cur.defaultPollIntervalSeconds,
        d.staleThresholdMinutes ?? cur.staleThresholdMinutes,
        d.snapshotRetentionDays ?? cur.snapshotRetentionDays,
        d.prolongedFailureMinutes ?? cur.prolongedFailureMinutes,
        (d.globalNotificationsEnabled ?? cur.globalNotificationsEnabled) ? 1 : 0,
        nowIso,
      )
      .run();

    const updated = await getOrCreateOwnerSettings(env.DB, env.DEFAULT_TIMEZONE);
    return jsonResponse({ settings: updated });
  }

  if (url.pathname === '/api/v1/alerts' && request.method === 'GET') {
    const rows = await env.DB.prepare(
      'SELECT * FROM alert_events ORDER BY created_at DESC LIMIT 50',
    ).all<Record<string, unknown>>();
    return jsonResponse({ alerts: rows.results.map(mapAlertEventRow) });
  }

  return null;
}

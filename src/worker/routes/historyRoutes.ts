import { escapeCsvFormula } from '../../shared/domain/validation';
import type { Env } from '../env';
import { getOrCreateOwnerSettings, listAccountsWithQuota, mapSnapshotRow } from '../infrastructure/db';
import { errorResponse, jsonResponse } from '../middleware/securityHeaders';

function resolveRangeCutoffIso(range: string | null): string {
  const nowMs = Date.now();
  const hours = range === '24h' ? 24 : range === '30d' ? 24 * 30 : 24 * 7;
  return new Date(nowMs - hours * 3_600_000).toISOString();
}

export async function handleHistoryRoutes(
  request: Request,
  url: URL,
  env: Env,
): Promise<Response | null> {
  if (url.pathname === '/api/v1/history' && request.method === 'GET') {
    const range = url.searchParams.get('range') ?? '7d';
    const accountId = url.searchParams.get('accountId')?.trim() || null;
    const category = url.searchParams.get('category')?.trim() || null;
    const cutoffIso = resolveRangeCutoffIso(range);

    const conditions = ['captured_at >= ?'];
    const bindings: Array<string | number> = [cutoffIso];
    if (accountId) {
      conditions.push('account_id = ?');
      bindings.push(accountId);
    }
    if (category) {
      conditions.push('quota_category = ?');
      bindings.push(category);
    }

    const sql = `SELECT * FROM quota_snapshots
                 WHERE ${conditions.join(' AND ')}
                 ORDER BY captured_at ASC
                 LIMIT 2000`;
    const stmt = env.DB.prepare(sql).bind(...bindings);
    const res = await stmt.all<Record<string, unknown>>();
    const snapshots = res.results.map(mapSnapshotRow);
    const observedResets = snapshots.filter((s) => s.resetObserved);

    return jsonResponse({
      range,
      cutoffIso,
      snapshots,
      observedResets,
    });
  }

  if (url.pathname === '/api/v1/export' && request.method === 'GET') {
    const format = (url.searchParams.get('format') ?? 'json').toLowerCase();
    const range = url.searchParams.get('range') ?? '30d';
    const cutoffIso = resolveRangeCutoffIso(range);

    if (format !== 'json' && format !== 'csv') {
      return errorResponse('INVALID_FORMAT', 'Định dạng xuất phải là json hoặc csv', 400);
    }

    const settings = await getOrCreateOwnerSettings(env.DB, env.DEFAULT_TIMEZONE);
    const [accounts, snapshotsRes] = await Promise.all([
      listAccountsWithQuota(env.DB, settings.staleThresholdMinutes),
      env.DB.prepare('SELECT * FROM quota_snapshots WHERE captured_at >= ? ORDER BY captured_at DESC LIMIT 5000')
        .bind(cutoffIso)
        .all<Record<string, unknown>>(),
    ]);

    const snapshots = snapshotsRes.results.map(mapSnapshotRow);
    const accountNameById = new Map(accounts.map((a) => [a.id, a.displayName]));

    if (format === 'json') {
      return jsonResponse({
        schemaVersion: 'ai-cockpit-export/v1',
        exportedAt: new Date().toISOString(),
        range,
        accounts: accounts.map((a) => ({
          id: a.id,
          displayName: a.displayName,
          planTier: a.planTier,
          connectionStatus: a.connectionStatus,
          accountGroup: a.accountGroup,
          tags: a.tags,
          lastSyncedAt: a.lastSyncedAt,
          quotaGroups: a.quotaGroups,
        })),
        snapshots,
      });
    }

    const header = [
      'capturedAt',
      'accountId',
      'accountName',
      'quotaCategory',
      'groupName',
      'bucketName',
      'windowType',
      'remainingPercent',
      'percentDelta',
      'remainingAmount',
      'resetObserved',
      'resetAtUtc',
      'dataSource',
    ].join(',');

    const lines = snapshots.map((s) =>
      [
        escapeCsvFormula(s.capturedAt),
        escapeCsvFormula(s.accountId),
        escapeCsvFormula(accountNameById.get(s.accountId) ?? s.accountId),
        escapeCsvFormula(s.quotaCategory),
        escapeCsvFormula(s.groupName),
        escapeCsvFormula(s.bucketId),
        escapeCsvFormula(s.windowType),
        escapeCsvFormula(s.remainingPercent),
        escapeCsvFormula(s.percentDelta),
        escapeCsvFormula(s.remainingAmount),
        escapeCsvFormula(s.resetObserved),
        escapeCsvFormula(s.resetAtUtc),
        escapeCsvFormula(s.dataSource),
      ].join(','),
    );

    const csv = [header, ...lines].join('\n');
    return new Response(csv, {
      status: 200,
      headers: {
        'Content-Type': 'text/csv; charset=utf-8',
        'Content-Disposition': `attachment; filename="ai-cockpit-history-${new Date().toISOString().slice(0, 10)}.csv"`,
        'Cache-Control': 'no-store',
      },
    });
  }

  return null;
}

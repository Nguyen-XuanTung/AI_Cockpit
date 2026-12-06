import { isSnapshotStale } from '../../shared/domain/quotaTime';
import type {
  AccountNotificationPrefs,
  AiAccount,
  AlertEvent,
  AvailabilityStatus,
  ConnectionStatus,
  DataSource,
  OverviewSummary,
  OwnerSettings,
  PlanSource,
  PlanTier,
  QuotaCategory,
  QuotaGroupState,
  QuotaSnapshotPoint,
  SyncDevice,
  SyncLogEntry,
  WindowType,
} from '../../shared/domain/types';

function parseStringArray(raw: unknown): string[] {
  if (typeof raw !== 'string' || !raw) return [];
  try {
    const parsed = JSON.parse(raw) as unknown;
    return Array.isArray(parsed)
      ? parsed.filter((item): item is string => typeof item === 'string')
      : [];
  } catch {
    return [];
  }
}

export async function getOrCreateOwnerSettings(
  db: D1Database,
  defaultTimezone = 'Asia/Ho_Chi_Minh',
): Promise<OwnerSettings> {
  const existing = await db
    .prepare('SELECT * FROM owner_profile WHERE id = ?')
    .bind('owner')
    .first<Record<string, unknown>>();

  if (existing) {
    return mapOwnerSettingsRow(existing);
  }

  const nowIso = new Date().toISOString();
  await db
    .prepare(
      `INSERT OR IGNORE INTO owner_profile
       (id, timezone, theme, default_poll_interval_seconds, stale_threshold_minutes, snapshot_retention_days, prolonged_failure_minutes, global_notifications_enabled, created_at, updated_at)
       VALUES ('owner', ?, 'system', 900, 45, 45, 120, 1, ?, ?)`,
    )
    .bind(defaultTimezone, nowIso, nowIso)
    .run();

  const row = await db
    .prepare('SELECT * FROM owner_profile WHERE id = ?')
    .bind('owner')
    .first<Record<string, unknown>>();

  return row
    ? mapOwnerSettingsRow(row)
    : {
        timezone: defaultTimezone,
        theme: 'system',
        defaultPollIntervalSeconds: 900,
        staleThresholdMinutes: 45,
        snapshotRetentionDays: 45,
        prolongedFailureMinutes: 120,
        globalNotificationsEnabled: true,
        updatedAt: nowIso,
      };
}

export function mapOwnerSettingsRow(row: Record<string, unknown>): OwnerSettings {
  return {
    timezone: String(row['timezone'] ?? 'Asia/Ho_Chi_Minh'),
    theme: (row['theme'] as OwnerSettings['theme']) ?? 'system',
    defaultPollIntervalSeconds: Number(row['default_poll_interval_seconds'] ?? 900),
    staleThresholdMinutes: Number(row['stale_threshold_minutes'] ?? 45),
    snapshotRetentionDays: Number(row['snapshot_retention_days'] ?? 45),
    prolongedFailureMinutes: Number(row['prolonged_failure_minutes'] ?? 120),
    globalNotificationsEnabled: Number(row['global_notifications_enabled'] ?? 1) === 1,
    updatedAt: String(row['updated_at'] ?? new Date().toISOString()),
  };
}

export function mapQuotaGroupRow(row: Record<string, unknown>): QuotaGroupState {
  return {
    id: String(row['id']),
    accountId: String(row['account_id']),
    providerId: String(row['provider_id']),
    quotaCategory: String(row['quota_category']) as QuotaCategory,
    groupKey: String(row['group_key']),
    groupName: String(row['group_name']),
    bucketId: String(row['bucket_id']),
    bucketName: String(row['bucket_name']),
    windowType: String(row['window_type']) as WindowType,
    modelNames: parseStringArray(row['model_names_json']),
    remainingPercent:
      row['remaining_percent'] !== null && row['remaining_percent'] !== undefined
        ? Number(row['remaining_percent'])
        : null,
    remainingAmount:
      row['remaining_amount'] !== null && row['remaining_amount'] !== undefined
        ? Number(row['remaining_amount'])
        : null,
    totalAmount:
      row['total_amount'] !== null && row['total_amount'] !== undefined
        ? Number(row['total_amount'])
        : null,
    unit: (row['unit'] as QuotaGroupState['unit']) ?? 'percent',
    resetAtUtc: row['reset_at_utc'] ? String(row['reset_at_utc']) : null,
    availabilityStatus: (row['availability_status'] as AvailabilityStatus) ?? 'unknown',
    dataSource: (row['data_source'] as DataSource) ?? 'cached',
    fetchedAt: String(row['fetched_at']),
    rawDescription: String(row['raw_description'] ?? ''),
  };
}

export function mapAccountRow(
  row: Record<string, unknown>,
  groups: QuotaGroupState[],
  staleThresholdMinutes: number,
  nowMs = Date.now(),
): AiAccount {
  const lastLiveDataAt = row['last_live_data_at'] ? String(row['last_live_data_at']) : null;
  const connectionStatus = (row['connection_status'] as ConnectionStatus) ?? 'pending';
  const hasLiveOrCliGroups = groups.some((g) => g.dataSource === 'live_cli' || g.dataSource === 'gcp_api');
  const isStale =
    connectionStatus === 'manual_only' || connectionStatus === 'disconnected'
      ? false
      : hasLiveOrCliGroups || lastLiveDataAt !== null
        ? isSnapshotStale(lastLiveDataAt, staleThresholdMinutes, nowMs)
        : false;

  const effectiveGroups = groups.map((g) => ({
    ...g,
    dataSource: g.dataSource === 'live_cli' && isStale ? ('cached' as const) : g.dataSource,
  }));

  return {
    id: String(row['id']),
    externalIdentityKey: row['external_identity_key'] ? String(row['external_identity_key']) : null,
    email: row['email'] ? String(row['email']) : null,
    shareEmailToCloud: Number(row['share_email_to_cloud'] ?? 0) === 1,
    displayName: String(row['display_name']),
    avatarUrl: row['avatar_url'] ? String(row['avatar_url']) : null,
    avatarIcon: String(row['avatar_icon'] ?? 'Cpu'),
    color: String(row['color'] ?? '#315C49'),
    planTier: (row['plan_tier'] as PlanTier) ?? 'unknown',
    planSource: (row['plan_source'] as PlanSource) ?? 'unknown',
    connectionStatus,
    accountGroup: String(row['account_group'] ?? 'Cá nhân'),
    tags: parseStringArray(row['tags_json']),
    notes: String(row['notes'] ?? ''),
    isFavorite: Number(row['is_favorite'] ?? 0) === 1,
    sortOrder: Number(row['sort_order'] ?? 100),
    lastAuthenticatedAt: row['last_authenticated_at'] ? String(row['last_authenticated_at']) : null,
    lastSyncedAt: row['last_synced_at'] ? String(row['last_synced_at']) : null,
    lastLiveDataAt,
    lastErrorCode: row['last_error_code'] ? String(row['last_error_code']) : null,
    lastErrorMessage: row['last_error_message'] ? String(row['last_error_message']) : null,
    refreshRequestedAt: row['refresh_requested_at'] ? String(row['refresh_requested_at']) : null,
    disconnectedAt: row['disconnected_at'] ? String(row['disconnected_at']) : null,
    deletedAt: row['deleted_at'] ? String(row['deleted_at']) : null,
    createdAt: String(row['created_at']),
    updatedAt: String(row['updated_at']),
    quotaGroups: effectiveGroups,
    isStale,
  };
}

export function mapNotificationPrefsRow(
  accountId: string,
  row: Record<string, unknown> | null,
): AccountNotificationPrefs {
  if (!row) {
    return {
      accountId,
      enabled: true,
      notifyBelow20: true,
      notifyBelow10: true,
      notifyExhausted: true,
      notifyResetObserved: true,
      notifyAuthRequired: true,
      notifySyncFailure: true,
      updatedAt: new Date().toISOString(),
    };
  }
  return {
    accountId: String(row['account_id']),
    enabled: Number(row['enabled'] ?? 1) === 1,
    notifyBelow20: Number(row['notify_below_20'] ?? 1) === 1,
    notifyBelow10: Number(row['notify_below_10'] ?? 1) === 1,
    notifyExhausted: Number(row['notify_exhausted'] ?? 1) === 1,
    notifyResetObserved: Number(row['notify_reset_observed'] ?? 1) === 1,
    notifyAuthRequired: Number(row['notify_auth_required'] ?? 1) === 1,
    notifySyncFailure: Number(row['notify_sync_failure'] ?? 1) === 1,
    updatedAt: String(row['updated_at']),
  };
}

export function mapSnapshotRow(row: Record<string, unknown>): QuotaSnapshotPoint {
  return {
    id: String(row['id']),
    accountId: String(row['account_id']),
    providerId: String(row['provider_id']),
    quotaCategory: String(row['quota_category']) as QuotaCategory,
    groupKey: String(row['group_key']),
    groupName: String(row['group_name']),
    bucketId: String(row['bucket_id']),
    windowType: String(row['window_type']) as WindowType,
    remainingPercent:
      row['remaining_percent'] !== null && row['remaining_percent'] !== undefined
        ? Number(row['remaining_percent'])
        : null,
    remainingAmount:
      row['remaining_amount'] !== null && row['remaining_amount'] !== undefined
        ? Number(row['remaining_amount'])
        : null,
    totalAmount:
      row['total_amount'] !== null && row['total_amount'] !== undefined
        ? Number(row['total_amount'])
        : null,
    percentDelta:
      row['percent_delta'] !== null && row['percent_delta'] !== undefined
        ? Number(row['percent_delta'])
        : null,
    resetObserved: Number(row['reset_observed'] ?? 0) === 1,
    resetAtUtc: row['reset_at_utc'] ? String(row['reset_at_utc']) : null,
    dataSource: (row['data_source'] as DataSource) ?? 'cached',
    capturedAt: String(row['captured_at']),
  };
}

export function mapSyncDeviceRow(row: Record<string, unknown>): SyncDevice {
  return {
    id: String(row['id']),
    deviceName: String(row['device_name']),
    platform: (row['platform'] as SyncDevice['platform']) ?? 'windows',
    agentVersion: String(row['agent_version']),
    agyCliVersion: row['agy_cli_version'] ? String(row['agy_cli_version']) : null,
    status: (row['status'] as SyncDevice['status']) ?? 'active',
    pollIntervalSeconds: Number(row['poll_interval_seconds'] ?? 900),
    lastSeenAt: row['last_seen_at'] ? String(row['last_seen_at']) : null,
    lastSyncAt: row['last_sync_at'] ? String(row['last_sync_at']) : null,
    lastError: row['last_error'] ? String(row['last_error']) : null,
    createdAt: String(row['created_at']),
    updatedAt: String(row['updated_at']),
    revokedAt: row['revoked_at'] ? String(row['revoked_at']) : null,
  };
}

export function mapSyncLogRow(row: Record<string, unknown>): SyncLogEntry {
  return {
    id: String(row['id']),
    accountId: row['account_id'] ? String(row['account_id']) : null,
    deviceId: row['device_id'] ? String(row['device_id']) : null,
    level: (row['level'] as SyncLogEntry['level']) ?? 'info',
    code: String(row['code']),
    message: String(row['message']),
    createdAt: String(row['created_at']),
  };
}

export function mapAlertEventRow(row: Record<string, unknown>): AlertEvent {
  return {
    id: String(row['id']),
    accountId: row['account_id'] ? String(row['account_id']) : null,
    alertType: row['alert_type'] as AlertEvent['alertType'],
    dedupKey: String(row['dedup_key']),
    title: String(row['title']),
    body: String(row['body']),
    dispatchedToLifehub: Number(row['dispatched_to_lifehub'] ?? 0) === 1,
    createdAt: String(row['created_at']),
  };
}

export async function listAccountsWithQuota(
  db: D1Database,
  staleThresholdMinutes: number,
  nowMs = Date.now(),
  options?: { includeDeleted?: boolean },
): Promise<AiAccount[]> {
  const sql = options?.includeDeleted
    ? 'SELECT * FROM ai_accounts ORDER BY is_favorite DESC, sort_order ASC, created_at ASC'
    : 'SELECT * FROM ai_accounts WHERE deleted_at IS NULL ORDER BY is_favorite DESC, sort_order ASC, created_at ASC';
  const [accountsRes, groupsRes] = await Promise.all([
    db.prepare(sql).all<Record<string, unknown>>(),
    db
      .prepare('SELECT * FROM quota_groups ORDER BY quota_category ASC, group_name ASC, bucket_id ASC')
      .all<Record<string, unknown>>(),
  ]);

  const groupsByAccount = new Map<string, QuotaGroupState[]>();
  for (const row of groupsRes.results) {
    const g = mapQuotaGroupRow(row);
    const list = groupsByAccount.get(g.accountId) ?? [];
    list.push(g);
    groupsByAccount.set(g.accountId, list);
  }

  return accountsRes.results.map((row) => {
    const id = String(row['id']);
    return mapAccountRow(row, groupsByAccount.get(id) ?? [], staleThresholdMinutes, nowMs);
  });
}

export async function computeOverviewSummary(
  db: D1Database,
  settings: OwnerSettings,
  nowMs = Date.now(),
): Promise<OverviewSummary> {
  const [accounts, devicesRes] = await Promise.all([
    listAccountsWithQuota(db, settings.staleThresholdMinutes, nowMs),
    db
      .prepare('SELECT * FROM sync_devices WHERE revoked_at IS NULL ORDER BY created_at DESC')
      .all<Record<string, unknown>>(),
  ]);

  const devices = devicesRes.results.map(mapSyncDeviceRow);
  const planCounts = { ultra: 0, pro: 0, paid: 0, free: 0, unknown: 0 };
  let needsReauthCount = 0;
  let lowQuotaCount = 0;
  let exhaustedCount = 0;
  let staleAccountsCount = 0;
  let lastSyncedAt: string | null = null;

  for (const acc of accounts) {
    planCounts[acc.planTier] += 1;
    if (acc.connectionStatus === 'needs_reauth') needsReauthCount += 1;
    if (acc.isStale) staleAccountsCount += 1;
    if (acc.lastSyncedAt && (!lastSyncedAt || acc.lastSyncedAt > lastSyncedAt)) {
      lastSyncedAt = acc.lastSyncedAt;
    }

    const antigravityPctGroups = acc.quotaGroups.filter(
      (g) => g.quotaCategory === 'antigravity_quota' && g.remainingPercent !== null,
    );
    if (antigravityPctGroups.some((g) => (g.remainingPercent ?? 100) <= 0)) {
      exhaustedCount += 1;
    } else if (antigravityPctGroups.some((g) => (g.remainingPercent ?? 100) < 20)) {
      lowQuotaCount += 1;
    }
  }

  let activeDevicesCount = 0;
  let pausedDevicesCount = 0;
  let offlineDevicesCount = 0;

  for (const dev of devices) {
    if (dev.lastSyncAt && (!lastSyncedAt || dev.lastSyncAt > lastSyncedAt)) {
      lastSyncedAt = dev.lastSyncAt;
    }
    if (dev.status === 'paused') {
      pausedDevicesCount += 1;
    } else if (dev.status === 'active' && !isSnapshotStale(dev.lastSeenAt, settings.staleThresholdMinutes, nowMs)) {
      activeDevicesCount += 1;
    } else {
      offlineDevicesCount += 1;
    }
  }

  return {
    totalAccounts: accounts.length,
    planCounts,
    needsReauthCount,
    lowQuotaCount,
    exhaustedCount,
    staleAccountsCount,
    lastSyncedAt,
    activeDevicesCount,
    pausedDevicesCount,
    offlineDevicesCount,
    companionOnline: activeDevicesCount > 0,
  };
}

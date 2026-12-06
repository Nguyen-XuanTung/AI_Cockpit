export type PlanTier = 'free' | 'paid' | 'pro' | 'ultra' | 'unknown';
export type PlanSource = 'provider_verified' | 'inferred' | 'user_declared' | 'unknown';

export type QuotaCategory =
  | 'antigravity_quota'
  | 'google_ai_credits'
  | 'gemini_web'
  | 'gemini_api';

export type DataSource = 'live_cli' | 'cached' | 'manual' | 'gcp_api';

export type ConnectionStatus =
  | 'connected'
  | 'stale'
  | 'switched_away'
  | 'unlinked_cli'
  | 'needs_reauth'
  | 'error'
  | 'offline'
  | 'disconnected'
  | 'manual_only'
  | 'pending';

export type WindowType = '5h' | 'weekly' | 'daily' | 'monthly' | 'balance' | 'unknown';

export type AvailabilityStatus =
  | 'available'
  | 'low'
  | 'critical'
  | 'exhausted'
  | 'disabled'
  | 'unknown';

export interface QuotaGroupState {
  id: string;
  accountId: string;
  providerId: string;
  quotaCategory: QuotaCategory;
  groupKey: string;
  groupName: string;
  bucketId: string;
  bucketName: string;
  windowType: WindowType;
  modelNames: string[];
  remainingPercent: number | null;
  remainingAmount: number | null;
  totalAmount: number | null;
  unit: 'percent' | 'credits' | 'requests' | 'tokens' | 'unknown';
  resetAtUtc: string | null;
  availabilityStatus: AvailabilityStatus;
  dataSource: DataSource;
  fetchedAt: string;
  rawDescription: string;
}

export interface AccountNotificationPrefs {
  accountId: string;
  enabled: boolean;
  notifyBelow20: boolean;
  notifyBelow10: boolean;
  notifyExhausted: boolean;
  notifyResetObserved: boolean;
  notifyAuthRequired: boolean;
  notifySyncFailure: boolean;
  updatedAt: string;
}

export interface AiAccount {
  id: string;
  externalIdentityKey: string | null;
  email: string | null;
  shareEmailToCloud: boolean;
  displayName: string;
  avatarUrl?: string | null;
  avatarIcon: string;
  color: string;
  planTier: PlanTier;
  planSource: PlanSource;
  connectionStatus: ConnectionStatus;
  accountGroup: string;
  tags: string[];
  notes: string;
  isFavorite: boolean;
  sortOrder: number;
  lastAuthenticatedAt: string | null;
  lastSyncedAt: string | null;
  lastLiveDataAt: string | null;
  lastErrorCode: string | null;
  lastErrorMessage: string | null;
  refreshRequestedAt: string | null;
  disconnectedAt?: string | null;
  deletedAt?: string | null;
  createdAt: string;
  updatedAt: string;
  quotaGroups: QuotaGroupState[];
  isStale?: boolean;
  notificationPrefs?: AccountNotificationPrefs;
}

export type CompanionCommandType = 'connect_google_account' | 'reauth_account' | 'refresh_now';
export type CompanionCommandStatus = 'pending' | 'running' | 'completed' | 'failed' | 'expired';

export interface CompanionCommand {
  id: string;
  deviceId: string | null;
  commandType: CompanionCommandType;
  targetAccountId: string | null;
  targetIdentityKey: string | null;
  status: CompanionCommandStatus;
  statusMessage: string;
  resultAccountId: string | null;
  resultEmail: string | null;
  resultPlanTier: PlanTier | null;
  errorCode: string | null;
  createdAt: string;
  updatedAt: string;
  expiresAt: string;
}

export interface QuotaSnapshotPoint {
  id: string;
  accountId: string;
  providerId: string;
  quotaCategory: QuotaCategory;
  groupKey: string;
  groupName: string;
  bucketId: string;
  windowType: WindowType;
  remainingPercent: number | null;
  remainingAmount: number | null;
  totalAmount: number | null;
  percentDelta: number | null;
  resetObserved: boolean;
  resetAtUtc: string | null;
  dataSource: DataSource;
  capturedAt: string;
}

export interface SyncDevice {
  id: string;
  deviceName: string;
  platform: 'windows' | 'macos' | 'linux' | 'other';
  agentVersion: string;
  agyCliVersion: string | null;
  status: 'active' | 'paused' | 'offline' | 'revoked';
  pollIntervalSeconds: number;
  lastSeenAt: string | null;
  lastSyncAt: string | null;
  lastError: string | null;
  createdAt: string;
  updatedAt: string;
  revokedAt: string | null;
}

export interface SyncLogEntry {
  id: string;
  accountId: string | null;
  deviceId: string | null;
  level: 'info' | 'warn' | 'error';
  code: string;
  message: string;
  createdAt: string;
}

export interface OwnerSettings {
  timezone: string;
  theme: 'light' | 'dark' | 'system';
  defaultPollIntervalSeconds: number;
  staleThresholdMinutes: number;
  snapshotRetentionDays: number;
  prolongedFailureMinutes: number;
  globalNotificationsEnabled: boolean;
  updatedAt: string;
}

export interface AlertEvent {
  id: string;
  accountId: string | null;
  alertType:
    | 'low_20'
    | 'low_10'
    | 'exhausted'
    | 'reset_observed'
    | 'auth_required'
    | 'sync_failure';
  dedupKey: string;
  title: string;
  body: string;
  dispatchedToLifehub: boolean;
  createdAt: string;
}

export interface OverviewSummary {
  totalAccounts: number;
  planCounts: {
    ultra: number;
    pro: number;
    paid: number;
    free: number;
    unknown: number;
  };
  needsReauthCount: number;
  lowQuotaCount: number;
  exhaustedCount: number;
  staleAccountsCount: number;
  lastSyncedAt: string | null;
  activeDevicesCount: number;
  pausedDevicesCount: number;
  offlineDevicesCount: number;
  companionOnline: boolean;
}

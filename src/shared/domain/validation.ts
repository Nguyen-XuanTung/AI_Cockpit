import { z } from 'zod';

export const PlanTierSchema = z.enum(['free', 'paid', 'pro', 'ultra', 'unknown']);
export const PlanSourceSchema = z.enum(['provider_verified', 'inferred', 'user_declared', 'unknown']);
export const QuotaCategorySchema = z.enum([
  'antigravity_quota',
  'google_ai_credits',
  'gemini_web',
  'gemini_api',
]);
export const DataSourceSchema = z.enum(['live_cli', 'cached', 'manual', 'gcp_api']);
export const ConnectionStatusSchema = z.enum([
  'connected',
  'stale',
  'switched_away',
  'unlinked_cli',
  'needs_reauth',
  'error',
  'offline',
  'disconnected',
  'manual_only',
  'pending',
]);
export const WindowTypeSchema = z.enum(['5h', 'weekly', 'daily', 'monthly', 'balance', 'unknown']);
export const AvailabilityStatusSchema = z.enum([
  'available',
  'low',
  'critical',
  'exhausted',
  'disabled',
  'unknown',
]);

export const HexColorSchema = z
  .string()
  .trim()
  .regex(/^#[0-9a-fA-F]{6}$/, 'Màu sắc phải ở định dạng hex 6 ký tự');

export const COMPANION_PAIR_CODE_REGEX = /^WIN[23456789ABCDEFGHJKMNPQRSTUVWXYZ]{10}$/;

const NO_EMAIL_IDENTITY_ERROR = 'Định danh tài khoản phải ở dạng mã ẩn danh, không chứa email';

export const OpaqueExternalIdentitySchema = z
  .string()
  .trim()
  .min(1)
  .max(160)
  .refine((v) => !v.includes('@'), NO_EMAIL_IDENTITY_ERROR);

export const EcP256PublicKeyJwkSchema = z.object({
  kty: z.literal('EC'),
  crv: z.literal('P-256'),
  x: z.string().trim().min(40).max(64),
  y: z.string().trim().min(40).max(64),
});

export const AccountCreateSchema = z.object({
  externalIdentityKey: OpaqueExternalIdentitySchema.nullable().optional(),
  email: z.string().trim().email().max(180).nullable().optional(),
  shareEmailToCloud: z.boolean().optional(),
  displayName: z.string().trim().min(1).max(80),
  avatarUrl: z.string().trim().url().max(400).nullable().optional(),
  avatarIcon: z.string().trim().min(1).max(40).optional(),
  color: HexColorSchema.optional(),
  planTier: PlanTierSchema.optional(),
  accountGroup: z.string().trim().max(48).optional(),
  tags: z.array(z.string().trim().min(1).max(32)).max(12).optional(),
  notes: z.string().trim().max(1000).optional(),
  isFavorite: z.boolean().optional(),
});

export const AccountUpdateSchema = z.object({
  email: z.string().trim().email().max(180).nullable().optional(),
  shareEmailToCloud: z.boolean().optional(),
  displayName: z.string().trim().min(1).max(80).optional(),
  avatarIcon: z.string().trim().min(1).max(40).optional(),
  color: HexColorSchema.optional(),
  planTier: PlanTierSchema.optional(),
  accountGroup: z.string().trim().max(48).optional(),
  tags: z.array(z.string().trim().min(1).max(32)).max(12).optional(),
  notes: z.string().trim().max(1000).optional(),
  isFavorite: z.boolean().optional(),
  sortOrder: z.number().int().min(0).max(100_000).optional(),
});

export const AccountReorderSchema = z.object({
  orderedIds: z.array(z.string().trim().min(1).max(80)).min(1).max(200),
});

export const NotificationPrefsUpdateSchema = z.object({
  enabled: z.boolean().optional(),
  notifyBelow20: z.boolean().optional(),
  notifyBelow10: z.boolean().optional(),
  notifyExhausted: z.boolean().optional(),
  notifyResetObserved: z.boolean().optional(),
  notifyAuthRequired: z.boolean().optional(),
  notifySyncFailure: z.boolean().optional(),
});

export const ManualQuotaSchema = z.object({
  quotaCategory: QuotaCategorySchema.default('gemini_web'),
  groupKey: z.string().trim().min(1).max(64).default('manual-entry'),
  groupName: z.string().trim().min(1).max(80),
  bucketId: z.string().trim().min(1).max(64).default('manual-bucket'),
  bucketName: z.string().trim().min(1).max(80).default('Hạn mức nhập thủ công'),
  windowType: WindowTypeSchema.default('daily'),
  remainingPercent: z.number().min(0).max(100).nullable().optional(),
  remainingAmount: z.number().min(0).max(1_000_000_000).nullable().optional(),
  totalAmount: z.number().min(0).max(1_000_000_000).nullable().optional(),
  resetAtUtc: z.string().datetime().nullable().optional(),
  note: z.string().trim().max(400).optional(),
});

export const OwnerSettingsUpdateSchema = z.object({
  timezone: z.string().trim().min(1).max(64).optional(),
  theme: z.enum(['light', 'dark', 'system']).optional(),
  defaultPollIntervalSeconds: z.number().int().min(300).max(3600).optional(),
  staleThresholdMinutes: z.number().int().min(10).max(1440).optional(),
  snapshotRetentionDays: z.number().int().min(7).max(365).optional(),
  prolongedFailureMinutes: z.number().int().min(15).max(1440).optional(),
  globalNotificationsEnabled: z.boolean().optional(),
});

export const SyncQuotaItemSchema = z.object({
  providerId: z.string().trim().min(1).max(48),
  quotaCategory: QuotaCategorySchema,
  groupKey: z.string().trim().min(1).max(64),
  groupName: z.string().trim().min(1).max(100),
  bucketId: z.string().trim().min(1).max(64),
  bucketName: z.string().trim().min(1).max(100),
  windowType: WindowTypeSchema,
  modelNames: z.array(z.string().trim().min(1).max(80)).max(32).default([]),
  remainingPercent: z.number().min(0).max(100).nullable(),
  remainingAmount: z.number().min(0).max(1_000_000_000).nullable().optional(),
  totalAmount: z.number().min(0).max(1_000_000_000).nullable().optional(),
  unit: z.enum(['percent', 'credits', 'requests', 'tokens', 'unknown']).default('percent'),
  resetAtUtc: z.string().nullable().optional(),
  availabilityStatus: AvailabilityStatusSchema.default('available'),
  dataSource: DataSourceSchema.default('live_cli'),
  fetchedAt: z.string().datetime(),
  rawDescription: z.string().trim().max(500).default(''),
});

export const SyncAccountReportSchema = z.object({
  externalIdentityKey: OpaqueExternalIdentitySchema,
  previousExternalIdentityKey: z.string().trim().min(1).max(160).nullable().optional(),
  accountId: z.string().trim().min(1).max(80).optional(),
  displayName: z.string().trim().min(1).max(80),
  email: z.string().trim().email().max(180).nullable().optional(),
  shareEmailToCloud: z.boolean().default(false),
  inferredPlanTier: PlanTierSchema.default('unknown'),
  planSource: PlanSourceSchema.optional(),
  connectionStatus: ConnectionStatusSchema,
  lastAuthenticatedAt: z.string().datetime().nullable().optional(),
  errorCode: z.string().trim().max(80).nullable().optional(),
  errorMessage: z.string().trim().max(500).nullable().optional(),
  quotas: z.array(SyncQuotaItemSchema).max(40).default([]),
  rawAgyUsage: z.unknown().optional(),
  rawAgyCredits: z.unknown().optional(),
});

export const SyncIngestPayloadSchema = z.object({
  agentVersion: z.string().trim().min(1).max(40),
  agyCliVersion: z.string().trim().max(40).nullable().optional(),
  syncedAt: z.string().datetime(),
  accounts: z.array(SyncAccountReportSchema).max(100),
});

export const DevicePairConsumeSchema = z.object({
  pairCode: z
    .string()
    .trim()
    .transform((s) => s.toUpperCase().replace(/[^A-Z0-9]/g, ''))
    .refine(
      (s) => COMPANION_PAIR_CODE_REGEX.test(s),
      'Mã ghép nối phải có định dạng WIN-XXXXX-XXXXX',
    ),
  deviceName: z.string().trim().min(1).max(80),
  platform: z.enum(['windows', 'macos', 'linux', 'other']).default('windows'),
  agentVersion: z.string().trim().min(1).max(40).default('1.1.0'),
  agyCliVersion: z.string().trim().max(40).nullable().optional(),
  publicKeyJwk: EcP256PublicKeyJwkSchema,
});

export const SyncDisconnectPayloadSchema = z.object({
  externalIdentityKeys: z.array(OpaqueExternalIdentitySchema).min(1).max(100),
});

export const DeviceRotateTokenSchema = z.object({
  publicKeyJwk: EcP256PublicKeyJwkSchema.optional(),
});

export const DeviceUpdateSchema = z.object({
  deviceName: z.string().trim().min(1).max(80).optional(),
  status: z.enum(['active', 'paused']).optional(),
  pollIntervalSeconds: z.number().int().min(300).max(3600).optional(),
});

export const CompanionCommandCreateSchema = z.object({
  commandType: z.enum(['connect_google_account', 'reauth_account', 'refresh_now']),
  targetAccountId: z.string().trim().min(1).max(80).optional(),
});

export const CompanionCommandStatusUpdateSchema = z.object({
  commandId: z.string().trim().min(1).max(80),
  status: z.enum(['running', 'completed', 'failed']),
  statusMessage: z.string().trim().max(400).default(''),
  resultEmail: z.string().trim().email().max(180).nullable().optional(),
  resultPlanTier: PlanTierSchema.nullable().optional(),
  resultIdentityKey: OpaqueExternalIdentitySchema.nullable().optional(),
  errorCode: z.string().trim().max(80).nullable().optional(),
});

export function escapeCsvFormula(value: string | number | boolean | null | undefined): string {
  const raw = value === null || value === undefined ? '' : String(value);
  const formulaSafe = /^[=+\-@\t\r]/.test(raw) ? `'${raw}` : raw;
  if (/[",\n\r]/.test(formulaSafe)) {
    return `"${formulaSafe.replace(/"/g, '""')}"`;
  }
  return formulaSafe;
}

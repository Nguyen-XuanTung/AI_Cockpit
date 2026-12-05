import type {
  AvailabilityStatus,
  DataSource,
  PlanTier,
  QuotaCategory,
  QuotaGroupState,
  WindowType,
} from '../domain/types';

export interface ProviderQuotaInput {
  accountId: string;
  fetchedAt?: string;
  payload: unknown;
}

export interface NormalizedProviderResult {
  providerId: string;
  inferredPlanTier: PlanTier;
  groups: Array<Omit<QuotaGroupState, 'id'>>;
}

export interface QuotaProviderAdapter {
  readonly providerId: string;
  readonly displayName: string;
  readonly supportedCategories: readonly QuotaCategory[];
  normalize(input: ProviderQuotaInput): NormalizedProviderResult;
}

export function classifyPercentAvailability(
  remainingPercent: number | null,
  disabled = false,
): AvailabilityStatus {
  if (disabled) return 'disabled';
  if (remainingPercent === null || !Number.isFinite(remainingPercent)) return 'unknown';
  if (remainingPercent <= 0) return 'exhausted';
  if (remainingPercent < 10) return 'critical';
  if (remainingPercent < 20) return 'low';
  return 'available';
}

export function inferWindowType(rawWindow: string | null | undefined, bucketId: string): WindowType {
  const w = (rawWindow ?? '').trim().toLowerCase();
  const id = bucketId.trim().toLowerCase();
  if (w === '5h' || id.includes('5h')) return '5h';
  if (w === 'weekly' || id.includes('weekly')) return 'weekly';
  if (w === 'daily' || id.includes('daily')) return 'daily';
  if (w === 'monthly' || id.includes('monthly')) return 'monthly';
  if (w === 'balance' || id.includes('credits')) return 'balance';
  return 'unknown';
}

export function makeDefaultManualGroup(params: {
  accountId: string;
  quotaCategory: QuotaCategory;
  groupKey: string;
  groupName: string;
  bucketId: string;
  bucketName: string;
  windowType: WindowType;
  remainingPercent: number | null;
  remainingAmount: number | null;
  totalAmount: number | null;
  resetAtUtc: string | null;
  dataSource: DataSource;
  fetchedAt: string;
  rawDescription: string;
}): Omit<QuotaGroupState, 'id'> {
  return {
    accountId: params.accountId,
    providerId: 'manual',
    quotaCategory: params.quotaCategory,
    groupKey: params.groupKey,
    groupName: params.groupName,
    bucketId: params.bucketId,
    bucketName: params.bucketName,
    windowType: params.windowType,
    modelNames: [],
    remainingPercent: params.remainingPercent,
    remainingAmount: params.remainingAmount,
    totalAmount: params.totalAmount,
    unit: params.remainingPercent !== null ? 'percent' : 'unknown',
    resetAtUtc: params.resetAtUtc,
    availabilityStatus: classifyPercentAvailability(params.remainingPercent),
    dataSource: params.dataSource,
    fetchedAt: params.fetchedAt,
    rawDescription: params.rawDescription,
  };
}

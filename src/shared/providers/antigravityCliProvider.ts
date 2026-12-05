import { parseResetTimeUtc } from '../domain/quotaTime';
import type { PlanTier, QuotaGroupState } from '../domain/types';
import {
  classifyPercentAvailability,
  inferWindowType,
  type NormalizedProviderResult,
  type ProviderQuotaInput,
  type QuotaProviderAdapter,
} from './types';

interface AgyBucketRaw {
  id?: string;
  name?: string;
  description?: string;
  window?: string;
  remaining_fraction?: number;
  reset_time?: string;
  disabled?: boolean;
}

interface AgyGroupRaw {
  name?: string;
  description?: string;
  buckets?: AgyBucketRaw[];
}

interface AgyUsageEnvelope {
  status?: string;
  command?: {
    name?: string;
    data?: {
      groups?: AgyGroupRaw[];
    };
  };
}

interface AgyCreditsEnvelope {
  status?: string;
  num_turns?: number;
  usage?: {
    total_tokens?: number;
  };
  command?: {
    name?: string;
    data?: {
      remaining_credits?: number;
    };
  };
}

export function extractModelsFromDescription(description: string | undefined): string[] {
  if (!description) return [];
  const prefixMatch = /Models within this group:\s*(.+)$/i.exec(description.trim());
  const source = prefixMatch ? prefixMatch[1]! : description;
  if (!prefixMatch && !/(gemini|claude|gpt|orchestrator)/i.test(source)) {
    return [];
  }
  return source
    .split(',')
    .map((item) => item.trim().replace(/\.$/, ''))
    .filter((item) => item.length > 0 && item.length <= 80);
}

export function slugifyGroupKey(name: string): string {
  const slug = name
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
  return slug || 'group';
}

export function inferAntigravityPlanTier(groups: Array<Omit<QuotaGroupState, 'id'>>): PlanTier {
  const antigravityGroups = groups.filter((g) => g.quotaCategory === 'antigravity_quota');
  if (antigravityGroups.length === 0) return 'unknown';

  const hasFiveHour = antigravityGroups.some((g) => g.windowType === '5h');
  const hasThirdParty = antigravityGroups.some((g) =>
    /(claude|gpt|3p)/i.test(`${g.groupKey} ${g.groupName} ${g.bucketId}`),
  );
  const hasFrontierGemini = antigravityGroups.some((g) =>
    /(neon|carbon|orchestrator)/i.test(g.modelNames.join(' ')),
  );

  // Google does not expose Pro vs Ultra 5x/20x in agy usage; report 'paid' and never guess Pro/Ultra.
  if (hasFiveHour || hasThirdParty || hasFrontierGemini) {
    return 'paid';
  }
  return 'free';
}

export function parseAgyUsagePayload(
  accountId: string,
  payload: unknown,
  fetchedAt: string,
): Array<Omit<QuotaGroupState, 'id'>> {
  if (!payload || typeof payload !== 'object') return [];
  const envelope = payload as AgyUsageEnvelope;
  if (typeof envelope.status === 'string' && envelope.status.toUpperCase() !== 'SUCCESS') {
    return [];
  }
  const rawGroups = envelope.command?.name === 'usage' ? envelope.command.data?.groups : undefined;
  if (!Array.isArray(rawGroups)) return [];

  const result: Array<Omit<QuotaGroupState, 'id'>> = [];
  for (const group of rawGroups) {
    if (!group || typeof group !== 'object') continue;
    const groupName = typeof group.name === 'string' && group.name.trim() ? group.name.trim() : 'Nhóm mô hình';
    const groupKey = slugifyGroupKey(groupName);
    const modelNames = extractModelsFromDescription(group.description);
    const buckets = Array.isArray(group.buckets) ? group.buckets : [];

    for (const bucket of buckets) {
      if (!bucket || typeof bucket !== 'object') continue;
      const bucketId = typeof bucket.id === 'string' ? bucket.id.trim() : '';
      if (!bucketId) continue;

      const fraction =
        typeof bucket.remaining_fraction === 'number' &&
        Number.isFinite(bucket.remaining_fraction) &&
        bucket.remaining_fraction >= 0 &&
        bucket.remaining_fraction <= 1
          ? bucket.remaining_fraction
          : null;
      const remainingPercent = fraction !== null ? Math.round(fraction * 1000) / 10 : null;
      const windowType = inferWindowType(bucket.window, bucketId);
      const resetAtUtc = parseResetTimeUtc(bucket.reset_time);

      result.push({
        accountId,
        providerId: 'antigravity-cli',
        quotaCategory: 'antigravity_quota',
        groupKey,
        groupName,
        bucketId,
        bucketName:
          typeof bucket.name === 'string' && bucket.name.trim()
            ? bucket.name.trim()
            : windowType === '5h'
              ? 'Chu kỳ 5 giờ'
              : windowType === 'weekly'
                ? 'Chu kỳ tuần'
                : bucketId,
        windowType,
        modelNames,
        remainingPercent,
        remainingAmount: null,
        totalAmount: null,
        unit: remainingPercent !== null ? 'percent' : 'unknown',
        resetAtUtc,
        availabilityStatus: classifyPercentAvailability(remainingPercent, Boolean(bucket.disabled)),
        dataSource: 'live_cli',
        fetchedAt,
        rawDescription: typeof bucket.description === 'string' ? bucket.description.trim() : '',
      });
    }
  }

  return result;
}

export function parseAgyCreditsPayload(
  accountId: string,
  payload: unknown,
  fetchedAt: string,
): Omit<QuotaGroupState, 'id'> | null {
  if (!payload || typeof payload !== 'object') return null;
  const envelope = payload as AgyCreditsEnvelope;
  if (typeof envelope.status === 'string' && envelope.status.toUpperCase() !== 'SUCCESS') {
    return null;
  }
  if (envelope.command?.name !== 'credits') return null;
  if (
    (typeof envelope.num_turns === 'number' && envelope.num_turns > 0) ||
    (typeof envelope.usage?.total_tokens === 'number' && envelope.usage.total_tokens > 0)
  ) {
    return null;
  }
  const credits = envelope.command.data?.remaining_credits;
  if (typeof credits !== 'number' || !Number.isFinite(credits) || credits < 0) {
    return null;
  }

  return {
    accountId,
    providerId: 'antigravity-cli',
    quotaCategory: 'google_ai_credits',
    groupKey: 'google-ai-credits',
    groupName: 'Google AI Credits',
    bucketId: 'remaining-credits',
    bucketName: 'Số dư tín dụng AI',
    windowType: 'balance',
    modelNames: [],
    remainingPercent: null,
    remainingAmount: credits,
    totalAmount: null,
    unit: 'credits',
    resetAtUtc: null,
    availabilityStatus: credits > 0 ? 'available' : 'exhausted',
    dataSource: 'live_cli',
    fetchedAt,
    rawDescription: 'Số dư AI credits dùng khi vượt hạn mức cơ bản',
  };
}

export const antigravityCliProvider: QuotaProviderAdapter = {
  providerId: 'antigravity-cli',
  displayName: 'Google Antigravity CLI',
  supportedCategories: ['antigravity_quota', 'google_ai_credits'],
  normalize(input: ProviderQuotaInput): NormalizedProviderResult {
    const fetchedAt = input.fetchedAt ?? new Date().toISOString();
    const raw = input.payload as { usage?: unknown; credits?: unknown } | null;
    const usageGroups = parseAgyUsagePayload(input.accountId, raw?.usage ?? input.payload, fetchedAt);
    const creditGroup = parseAgyCreditsPayload(input.accountId, raw?.credits, fetchedAt);
    const groups = creditGroup ? [...usageGroups, creditGroup] : usageGroups;
    return {
      providerId: 'antigravity-cli',
      inferredPlanTier: inferAntigravityPlanTier(groups),
      groups,
    };
  },
};

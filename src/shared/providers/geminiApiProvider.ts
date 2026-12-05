import { parseResetTimeUtc } from '../domain/quotaTime';
import {
  classifyPercentAvailability,
  type NormalizedProviderResult,
  type ProviderQuotaInput,
  type QuotaProviderAdapter,
} from './types';

export interface GeminiApiQuotaMetricPayload {
  projectId: string;
  metricName: string;
  displayName?: string;
  limit: number;
  used: number;
  unit?: 'requests' | 'tokens';
  windowType?: 'daily' | 'monthly' | 'unknown';
  resetAtUtc?: string | null;
}

export const geminiApiProvider: QuotaProviderAdapter = {
  providerId: 'gemini-api-gcp',
  displayName: 'Google Cloud Service Usage / Gemini API',
  supportedCategories: ['gemini_api'],
  normalize(input: ProviderQuotaInput): NormalizedProviderResult {
    const fetchedAt = input.fetchedAt ?? new Date().toISOString();
    const items = Array.isArray(input.payload)
      ? (input.payload as GeminiApiQuotaMetricPayload[])
      : [];

    const groups = items
      .filter((item) => item && typeof item.limit === 'number' && item.limit > 0)
      .map((item) => {
        const remaining = Math.max(0, item.limit - Math.max(0, item.used));
        const pct = Math.round((remaining / item.limit) * 1000) / 10;
        return {
          accountId: input.accountId,
          providerId: 'gemini-api-gcp',
          quotaCategory: 'gemini_api' as const,
          groupKey: `gcp-${item.projectId}`,
          groupName: `Gemini API (${item.projectId})`,
          bucketId: item.metricName,
          bucketName: item.displayName ?? item.metricName,
          windowType: item.windowType ?? 'daily',
          modelNames: [],
          remainingPercent: pct,
          remainingAmount: remaining,
          totalAmount: item.limit,
          unit: item.unit ?? 'requests',
          resetAtUtc: parseResetTimeUtc(item.resetAtUtc),
          availabilityStatus: classifyPercentAvailability(pct),
          dataSource: 'gcp_api' as const,
          fetchedAt,
          rawDescription: `Google Cloud Project ${item.projectId}`,
        };
      });

    return {
      providerId: 'gemini-api-gcp',
      inferredPlanTier: 'unknown',
      groups,
    };
  },
};

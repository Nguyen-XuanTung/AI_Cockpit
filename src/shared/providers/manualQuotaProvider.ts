import { parseResetTimeUtc } from '../domain/quotaTime';
import {
  makeDefaultManualGroup,
  type NormalizedProviderResult,
  type ProviderQuotaInput,
  type QuotaProviderAdapter,
} from './types';

export const manualQuotaProvider: QuotaProviderAdapter = {
  providerId: 'manual',
  displayName: 'Cập nhật thủ công (Gemini Web / Ngoại tuyến)',
  supportedCategories: ['gemini_web', 'antigravity_quota'],
  normalize(input: ProviderQuotaInput): NormalizedProviderResult {
    const fetchedAt = input.fetchedAt ?? new Date().toISOString();
    const body = (input.payload ?? {}) as {
      quotaCategory?: 'gemini_web' | 'antigravity_quota';
      groupKey?: string;
      groupName?: string;
      bucketId?: string;
      bucketName?: string;
      windowType?: '5h' | 'weekly' | 'daily' | 'monthly' | 'balance' | 'unknown';
      remainingPercent?: number | null;
      remainingAmount?: number | null;
      totalAmount?: number | null;
      resetAtUtc?: string | null;
      note?: string;
    };

    const pct =
      typeof body.remainingPercent === 'number' && Number.isFinite(body.remainingPercent)
        ? Math.max(0, Math.min(100, Math.round(body.remainingPercent * 10) / 10))
        : body.totalAmount && body.totalAmount > 0 && typeof body.remainingAmount === 'number'
          ? Math.max(0, Math.min(100, Math.round((body.remainingAmount / body.totalAmount) * 1000) / 10))
          : null;

    const group = makeDefaultManualGroup({
      accountId: input.accountId,
      quotaCategory: body.quotaCategory ?? 'gemini_web',
      groupKey: body.groupKey ?? 'gemini-web-manual',
      groupName: body.groupName ?? 'Gemini Web (Thủ công)',
      bucketId: body.bucketId ?? 'manual-limit',
      bucketName: body.bucketName ?? 'Hạn mức ghi nhận thủ công',
      windowType: body.windowType ?? 'daily',
      remainingPercent: pct,
      remainingAmount: typeof body.remainingAmount === 'number' ? body.remainingAmount : null,
      totalAmount: typeof body.totalAmount === 'number' ? body.totalAmount : null,
      resetAtUtc: parseResetTimeUtc(body.resetAtUtc),
      dataSource: 'manual',
      fetchedAt,
      rawDescription: body.note ?? 'Dữ liệu do người dùng nhập thủ công',
    });

    return {
      providerId: 'manual',
      inferredPlanTier: 'unknown',
      groups: [group],
    };
  },
};

import { describe, expect, it } from 'vitest';
import {
  antigravityCliProvider,
  extractModelsFromDescription,
  geminiApiProvider,
  manualQuotaProvider,
} from '@shared/providers';

describe('Quota provider normalization', () => {
  it('normalizes official agy usage and credits JSON while separating categories', () => {
    const sampleUsage = {
      status: 'SUCCESS',
      command: {
        name: 'usage',
        data: {
          groups: [
            {
              name: 'Gemini Models',
              description:
                'Models within this group: Gemini 4 Neon, Gemini 4 Carbon, Gemini 4 Hydrogen',
              buckets: [
                {
                  id: 'gemini-weekly',
                  name: 'Weekly Limit Remaining',
                  window: 'weekly',
                  remaining_fraction: 0.42239,
                  reset_time: '2026-12-10T19:39:31Z',
                },
                {
                  id: 'gemini-5h',
                  name: 'Five Hour Limit Remaining',
                  window: '5h',
                  remaining_fraction: 0.917,
                  reset_time: '2026-12-05T13:36:30Z',
                },
              ],
            },
            {
              name: 'Claude and GPT models',
              description: 'Models within this group: Claude Opus 5.5, Claude Sonnet 5.5',
              buckets: [
                {
                  id: '3p-5h',
                  name: 'Five Hour Limit Remaining',
                  window: '5h',
                  remaining_fraction: 1,
                  reset_time: '1970-01-01T00:00:00Z',
                },
              ],
            },
          ],
        },
      },
    };

    const sampleCredits = {
      status: 'SUCCESS',
      command: {
        name: 'credits',
        data: { remaining_credits: 120 },
      },
    };

    const res = antigravityCliProvider.normalize({
      accountId: 'acc-1',
      fetchedAt: '2026-12-05T10:30:00Z',
      payload: { usage: sampleUsage, credits: sampleCredits },
    });

    expect(res.inferredPlanTier).toBe('paid');
    expect(res.groups).toHaveLength(4);

    const geminiWeekly = res.groups.find((g) => g.bucketId === 'gemini-weekly')!;
    expect(geminiWeekly.quotaCategory).toBe('antigravity_quota');
    expect(geminiWeekly.remainingPercent).toBe(42.2);
    expect(geminiWeekly.resetAtUtc).toBe('2026-12-10T19:39:31.000Z');
    expect(geminiWeekly.modelNames).toEqual([
      'Gemini 4 Neon',
      'Gemini 4 Carbon',
      'Gemini 4 Hydrogen',
    ]);

    const untouched5h = res.groups.find((g) => g.bucketId === '3p-5h')!;
    expect(untouched5h.remainingPercent).toBe(100);
    expect(untouched5h.resetAtUtc).toBeNull();

    const credits = res.groups.find((g) => g.quotaCategory === 'google_ai_credits')!;
    expect(credits.remainingAmount).toBe(120);
    expect(credits.remainingPercent).toBeNull();
    expect(credits.unit).toBe('credits');
  });

  it('infers free tier when only weekly baseline bucket exists', () => {
    const freeUsage = {
      status: 'SUCCESS',
      command: {
        name: 'usage',
        data: {
          groups: [
            {
              name: 'Gemini Models',
              description: 'Models within this group: Gemini 4 Hydrogen',
              buckets: [
                {
                  id: 'gemini-weekly',
                  name: 'Weekly Limit Remaining',
                  window: 'weekly',
                  remaining_fraction: 0.85,
                  reset_time: '2026-12-12T00:00:00Z',
                },
              ],
            },
          ],
        },
      },
    };

    const res = antigravityCliProvider.normalize({
      accountId: 'acc-free',
      payload: { usage: freeUsage },
    });
    expect(res.inferredPlanTier).toBe('free');
    expect(res.groups).toHaveLength(1);
  });

  it('keeps manual and GCP Gemini API quota categories strictly separate', () => {
    const manual = manualQuotaProvider.normalize({
      accountId: 'acc-1',
      payload: { quotaCategory: 'gemini_web', groupName: 'Gemini Web', remainingPercent: 65 },
    });
    expect(manual.groups[0]?.quotaCategory).toBe('gemini_web');
    expect(manual.groups[0]?.dataSource).toBe('manual');

    const gcp = geminiApiProvider.normalize({
      accountId: 'acc-1',
      payload: [
        {
          projectId: 'my-proj',
          metricName: 'requests_per_day',
          limit: 1000,
          used: 250,
          unit: 'requests',
          windowType: 'daily',
        },
      ],
    });
    expect(gcp.groups[0]?.quotaCategory).toBe('gemini_api');
    expect(gcp.groups[0]?.remainingPercent).toBe(75);
    expect(gcp.groups[0]?.remainingAmount).toBe(750);
  });

  it('extracts dynamic model names cleanly', () => {
    expect(extractModelsFromDescription('Models within this group: Model A, Model B.')).toEqual([
      'Model A',
      'Model B',
    ]);
  });

  it('handles 0%, 100%, unknown, disabled, malformed JSON, schema drift, and /credits safety guard', () => {
    const edgeUsage = {
      status: 'SUCCESS',
      command: {
        name: 'usage',
        data: {
          groups: [
            {
              name: 'Gemini Models',
              description: 'Models within this group: Gemini 4 Neon',
              buckets: [
                {
                  id: 'b-zero',
                  name: 'Weekly Zero',
                  window: 'weekly',
                  remaining_fraction: 0,
                  reset_time: '2026-12-10T10:00:00Z',
                },
                {
                  id: 'b-full',
                  name: '5h Full',
                  window: '5h',
                  remaining_fraction: 1,
                  reset_time: '1970-01-01T00:00:00Z',
                },
                {
                  id: 'b-unknown',
                  name: 'Unknown Bucket',
                  window: 'weekly',
                },
                {
                  id: 'b-disabled',
                  name: 'Disabled Bucket',
                  window: 'weekly',
                  disabled: true,
                },
              ],
            },
          ],
        },
      },
    };

    const unsafeCredits = {
      status: 'SUCCESS',
      num_turns: 1,
      usage: { total_tokens: 42 },
      command: { name: 'credits', data: { remaining_credits: 99 } },
    };

    const edgeRes = antigravityCliProvider.normalize({
      accountId: 'acc-edge',
      fetchedAt: '2026-12-05T10:00:00Z',
      payload: { usage: edgeUsage, credits: unsafeCredits },
    });

    expect(edgeRes.inferredPlanTier).toBe('paid');
    expect(edgeRes.groups).toHaveLength(4);
    expect(edgeRes.groups.find((g) => g.bucketId === 'b-zero')?.remainingPercent).toBe(0);
    expect(edgeRes.groups.find((g) => g.bucketId === 'b-zero')?.availabilityStatus).toBe('exhausted');
    expect(edgeRes.groups.find((g) => g.bucketId === 'b-full')?.remainingPercent).toBe(100);
    expect(edgeRes.groups.find((g) => g.bucketId === 'b-full')?.resetAtUtc).toBeNull();
    expect(edgeRes.groups.find((g) => g.bucketId === 'b-unknown')?.availabilityStatus).toBe('unknown');
    expect(edgeRes.groups.find((g) => g.bucketId === 'b-disabled')?.availabilityStatus).toBe('disabled');
    expect(edgeRes.groups.some((g) => g.quotaCategory === 'google_ai_credits')).toBe(false);

    // Malformed / drifted schemas return empty cleanly without throwing
    expect(
      antigravityCliProvider.normalize({
        accountId: 'acc-bad',
        payload: { usage: { status: 'ERROR', command: { name: 'unexpected' } } },
      }).groups,
    ).toEqual([]);
  });
});

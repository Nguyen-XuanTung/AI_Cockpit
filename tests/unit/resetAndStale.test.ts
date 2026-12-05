import { describe, expect, it } from 'vitest';
import {
  computeBackoffDelayMs,
  detectObservedReset,
  formatCountdownVi,
  formatVietnamDateTime,
  isSnapshotStale,
  parseResetTimeUtc,
} from '@shared/domain/quotaTime';

describe('Reset time, timezone, stale detection, and backoff math', () => {
  it('treats 1970-01-01 sentinel and invalid strings as null', () => {
    expect(parseResetTimeUtc('1970-01-01T00:00:00Z')).toBeNull();
    expect(parseResetTimeUtc('')).toBeNull();
    expect(parseResetTimeUtc('not-a-date')).toBeNull();
    expect(parseResetTimeUtc('2026-12-05T13:36:30Z')).toBe('2026-12-05T13:36:30.000Z');
  });

  it('formats reset time in Asia/Ho_Chi_Minh (GMT+7) and Vietnamese countdown', () => {
    const formatted = formatVietnamDateTime('2026-12-05T13:36:30Z', 'Asia/Ho_Chi_Minh');
    expect(formatted).toContain('20:36');
    expect(formatted).toContain('2026');

    const nowMs = Date.parse('2026-12-05T10:30:00Z');
    expect(formatCountdownVi('2026-12-05T13:45:00Z', nowMs)).toBe('Còn 3 giờ 15 phút');
    expect(formatCountdownVi('2026-12-10T10:30:00Z', nowMs)).toBe('Còn 5 ngày');
    expect(formatCountdownVi('2026-12-05T09:00:00Z', nowMs)).toBe('Đã qua mốc reset (chờ đồng bộ mới)');
    expect(formatCountdownVi(null, nowMs)).toBe('Chưa kích hoạt chu kỳ');
  });

  it('detects stale snapshots accurately', () => {
    const nowMs = Date.parse('2026-12-05T12:00:00Z');
    expect(isSnapshotStale('2026-12-05T11:30:00Z', 45, nowMs)).toBe(false);
    expect(isSnapshotStale('2026-12-05T11:00:00Z', 45, nowMs)).toBe(true);
    expect(isSnapshotStale(null, 45, nowMs)).toBe(true);
  });

  it('confirms observed quota reset only on real recovery without false positives', () => {
    expect(
      detectObservedReset(
        { remainingPercent: 40, resetAtUtc: '2026-12-05T13:00:00Z' },
        { remainingPercent: 35, resetAtUtc: '2026-12-05T13:00:00Z' },
      ),
    ).toBe(false);

    expect(
      detectObservedReset(
        { remainingPercent: 10, resetAtUtc: '2026-12-05T13:00:00Z' },
        { remainingPercent: 100, resetAtUtc: '2026-12-05T18:00:00Z' },
      ),
    ).toBe(true);

    expect(
      detectObservedReset(null, { remainingPercent: 100, resetAtUtc: null }),
    ).toBe(false);
  });

  it('computes bounded exponential backoff with deterministic jitter', () => {
    const d0 = computeBackoffDelayMs(0, 5000, 60000, 0.2, 0.5);
    const d2 = computeBackoffDelayMs(2, 5000, 60000, 0.2, 0.5);
    const dMax = computeBackoffDelayMs(10, 5000, 60000, 0.2, 1.0);
    expect(d0).toBe(5000);
    expect(d2).toBe(20000);
    expect(dMax).toBeLessThanOrEqual(72000);
  });
});

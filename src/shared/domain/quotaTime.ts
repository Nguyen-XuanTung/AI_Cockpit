const MIN_VALID_RESET_MS = Date.UTC(2000, 0, 1, 0, 0, 0);

/**
 * Normalizes reset timestamps returned by Antigravity CLI.
 * Untouched 5-hour buckets report 1970-01-01T00:00:00Z; treat anything before year 2000 as null.
 */
export function parseResetTimeUtc(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const parsedMs = Date.parse(trimmed);
  if (!Number.isFinite(parsedMs) || parsedMs < MIN_VALID_RESET_MS) {
    return null;
  }
  return new Date(parsedMs).toISOString();
}

export function formatVietnamDateTime(
  isoUtc: string | null | undefined,
  timezone = 'Asia/Ho_Chi_Minh',
): string {
  if (!isoUtc) return 'Chưa xác định';
  const ms = Date.parse(isoUtc);
  if (!Number.isFinite(ms)) return 'Chưa xác định';
  try {
    return new Intl.DateTimeFormat('vi-VN', {
      timeZone: timezone,
      hour: '2-digit',
      minute: '2-digit',
      day: '2-digit',
      month: '2-digit',
      year: 'numeric',
      hour12: false,
    }).format(new Date(ms));
  } catch {
    return new Date(ms).toISOString();
  }
}

export function formatVietnamTimeShort(
  isoUtc: string | null | undefined,
  timezone = 'Asia/Ho_Chi_Minh',
): string {
  if (!isoUtc) return 'Chưa kích hoạt';
  const ms = Date.parse(isoUtc);
  if (!Number.isFinite(ms)) return 'Chưa kích hoạt';
  try {
    return new Intl.DateTimeFormat('vi-VN', {
      timeZone: timezone,
      hour: '2-digit',
      minute: '2-digit',
      day: '2-digit',
      month: '2-digit',
      hour12: false,
    }).format(new Date(ms));
  } catch {
    return new Date(ms).toISOString().slice(0, 16);
  }
}

export function formatCountdownVi(
  resetAtUtc: string | null | undefined,
  nowMs: number = Date.now(),
): string {
  const normalized = parseResetTimeUtc(resetAtUtc);
  if (!normalized) return 'Chưa kích hoạt chu kỳ';
  const targetMs = Date.parse(normalized);
  const diffMs = targetMs - nowMs;
  if (diffMs <= 0) return 'Đã qua mốc reset (chờ đồng bộ mới)';

  const totalMinutes = Math.floor(diffMs / 60_000);
  const days = Math.floor(totalMinutes / (24 * 60));
  const hours = Math.floor((totalMinutes % (24 * 60)) / 60);
  const minutes = totalMinutes % 60;

  if (days > 0) {
    return hours > 0 ? `Còn ${days} ngày ${hours} giờ` : `Còn ${days} ngày`;
  }
  if (hours > 0) {
    return minutes > 0 ? `Còn ${hours} giờ ${minutes} phút` : `Còn ${hours} giờ`;
  }
  return `Còn ${Math.max(1, minutes)} phút`;
}

export function isSnapshotStale(
  lastLiveAt: string | null | undefined,
  thresholdMinutes: number,
  nowMs: number = Date.now(),
): boolean {
  if (!lastLiveAt) return true;
  const parsed = Date.parse(lastLiveAt);
  if (!Number.isFinite(parsed)) return true;
  return nowMs - parsed > Math.max(1, thresholdMinutes) * 60_000;
}

/**
 * Confirms an observed quota reset only when quota actually recovered significantly
 * or a new reset window began after previous depletion.
 */
export function detectObservedReset(
  previous: { remainingPercent: number | null; resetAtUtc: string | null } | null,
  current: { remainingPercent: number | null; resetAtUtc: string | null },
): boolean {
  if (!previous) return false;
  if (previous.remainingPercent === null || current.remainingPercent === null) return false;

  const delta = current.remainingPercent - previous.remainingPercent;
  if (delta >= 15) {
    return true;
  }
  if (previous.remainingPercent <= 25 && current.remainingPercent >= 80) {
    return true;
  }

  if (previous.resetAtUtc && current.resetAtUtc) {
    const prevReset = Date.parse(previous.resetAtUtc);
    const currReset = Date.parse(current.resetAtUtc);
    if (
      Number.isFinite(prevReset) &&
      Number.isFinite(currReset) &&
      currReset - prevReset > 60_000 &&
      previous.remainingPercent < 90 &&
      current.remainingPercent >= previous.remainingPercent + 5
    ) {
      return true;
    }
  }

  return false;
}

export function computeBackoffDelayMs(
  attempt: number,
  baseMs = 5_000,
  maxMs = 300_000,
  jitterRatio = 0.2,
  randomValue = Math.random(),
): number {
  const safeAttempt = Math.max(0, Math.floor(attempt));
  const exp = Math.min(maxMs, baseMs * Math.pow(2, safeAttempt));
  const clampedRand = Math.max(0, Math.min(1, randomValue));
  const jitter = exp * Math.max(0, jitterRatio) * (clampedRand * 2 - 1);
  return Math.max(250, Math.round(exp + jitter));
}

export function redactSensitiveText(input: string, redactEmails = false): string {
  const withoutSecrets = input
    .replace(/ya29\.[A-Za-z0-9._-]+/g, '[REDACTED_TOKEN]')
    .replace(/1\/\/[A-Za-z0-9._/-]+/g, '[REDACTED_REFRESH]')
    .replace(/GOCSPX-[A-Za-z0-9._-]+/g, '[REDACTED_SECRET]')
    .replace(/eyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+/g, '[REDACTED_JWT]')
    .replace(/(Bearer\s+)[A-Za-z0-9._~+/=-]+/gi, '$1[REDACTED_BEARER]')
    .replace(/\b(ac|acd|lhc|lh|whsec)_[A-Za-z0-9_-]{8,}/g, '[REDACTED_KEY]')
    .replace(/\bWIN-[A-Z0-9]{4,6}-[A-Z0-9]{4,6}\b/gi, '[REDACTED_PAIR_CODE]');
  if (!redactEmails) return withoutSecrets;
  return withoutSecrets.replace(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g, '[REDACTED_EMAIL]');
}

export function containsEmailAddress(input: string): boolean {
  return /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/.test(input);
}

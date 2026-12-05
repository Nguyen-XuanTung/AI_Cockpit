import type {
  AccountNotificationPrefs,
  AlertEvent,
  ConnectionStatus,
  QuotaGroupState,
} from './types';

export interface AlertEvaluationInput {
  accountId: string;
  accountDisplayName: string;
  previousConnectionStatus: ConnectionStatus | null;
  currentConnectionStatus: ConnectionStatus;
  globalEnabled: boolean;
  prefs: AccountNotificationPrefs;
  previousGroups: Map<string, { remainingPercent: number | null; resetAtUtc: string | null }>;
  currentGroups: Array<Omit<QuotaGroupState, 'id'> & { resetObserved?: boolean }>;
  nowIso: string;
}

export type CandidateAlert = Omit<AlertEvent, 'id' | 'dispatchedToLifehub' | 'createdAt'>;

export function evaluateAccountAlerts(input: AlertEvaluationInput): CandidateAlert[] {
  if (!input.globalEnabled || !input.prefs.enabled) {
    return [];
  }

  const alerts: CandidateAlert[] = [];
  const dayBucket = input.nowIso.slice(0, 13); // hourly dedup window for status alerts

  if (
    input.prefs.notifyAuthRequired &&
    input.currentConnectionStatus === 'needs_reauth' &&
    input.previousConnectionStatus !== 'needs_reauth'
  ) {
    alerts.push({
      accountId: input.accountId,
      alertType: 'auth_required',
      dedupKey: `auth:${input.accountId}:${input.nowIso.slice(0, 10)}`,
      title: `Cần xác thực lại: ${input.accountDisplayName}`,
      body: `Tài khoản ${input.accountDisplayName} đã hết phiên xác thực. Mở Windows Companion để đăng nhập lại qua Google Antigravity.`,
    });
  }

  for (const g of input.currentGroups) {
    if (g.quotaCategory !== 'antigravity_quota' && g.quotaCategory !== 'gemini_api') {
      continue;
    }
    const key = `${g.groupKey}:${g.bucketId}`;
    const prev = input.previousGroups.get(key);
    const prevPct = prev?.remainingPercent ?? null;
    const currPct = g.remainingPercent;

    if (g.resetObserved && input.prefs.notifyResetObserved) {
      alerts.push({
        accountId: input.accountId,
        alertType: 'reset_observed',
        dedupKey: `reset:${input.accountId}:${key}:${g.resetAtUtc ?? dayBucket}`,
        title: `Đã reset hạn mức: ${input.accountDisplayName}`,
        body: `${g.groupName} (${g.bucketName}) vừa phục hồi lên ${currPct ?? 100}%.`,
      });
    }

    if (currPct === null) continue;

    const resetAnchor = g.resetAtUtc ?? input.nowIso.slice(0, 10);
    if (currPct <= 0 && (prevPct === null || prevPct > 0) && input.prefs.notifyExhausted) {
      alerts.push({
        accountId: input.accountId,
        alertType: 'exhausted',
        dedupKey: `exhausted:${input.accountId}:${key}:${resetAnchor}`,
        title: `Hết hạn mức: ${input.accountDisplayName}`,
        body: `${g.groupName} (${g.bucketName}) đã hết hạn mức (0%).`,
      });
    } else if (
      currPct > 0 &&
      currPct < 10 &&
      (prevPct === null || prevPct >= 10) &&
      input.prefs.notifyBelow10
    ) {
      alerts.push({
        accountId: input.accountId,
        alertType: 'low_10',
        dedupKey: `low10:${input.accountId}:${key}:${resetAnchor}`,
        title: `Hạn mức dưới 10%: ${input.accountDisplayName}`,
        body: `${g.groupName} (${g.bucketName}) chỉ còn ${currPct}%.`,
      });
    } else if (
      currPct >= 10 &&
      currPct < 20 &&
      (prevPct === null || prevPct >= 20) &&
      input.prefs.notifyBelow20
    ) {
      alerts.push({
        accountId: input.accountId,
        alertType: 'low_20',
        dedupKey: `low20:${input.accountId}:${key}:${resetAnchor}`,
        title: `Hạn mức dưới 20%: ${input.accountDisplayName}`,
        body: `${g.groupName} (${g.bucketName}) còn ${currPct}%.`,
      });
    }
  }

  return alerts;
}

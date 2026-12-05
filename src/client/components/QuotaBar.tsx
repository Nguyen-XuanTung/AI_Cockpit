import type { QuotaGroupState } from '@shared/domain/types';
import { formatCountdownVi, formatVietnamTimeShort } from '@shared/domain/quotaTime';

export function QuotaBar({
  group,
  timezone = 'Asia/Ho_Chi_Minh',
  compact = false,
}: {
  group: QuotaGroupState;
  timezone?: string;
  compact?: boolean;
}) {
  const pct = group.remainingPercent;
  const barWidth = pct !== null ? Math.max(0, Math.min(100, pct)) : 0;

  const barColor =
    group.availabilityStatus === 'exhausted' || group.availabilityStatus === 'critical'
      ? 'bg-[var(--danger)]'
      : group.availabilityStatus === 'low'
        ? 'bg-[var(--warning)]'
        : 'bg-[var(--primary)]';

  const sourceLabel =
    group.dataSource === 'live_cli'
      ? 'Trực tiếp'
      : group.dataSource === 'manual'
        ? 'Thủ công'
        : group.dataSource === 'gcp_api'
          ? 'GCP API'
          : 'Bộ đệm';

  const windowLabel =
    group.windowType === '5h'
      ? '5 giờ'
      : group.windowType === 'weekly'
        ? 'Tuần'
        : group.windowType === 'daily'
          ? 'Ngày'
          : group.windowType === 'monthly'
            ? 'Tháng'
            : group.windowType === 'balance'
              ? 'Số dư'
              : 'Chu kỳ';

  if (group.quotaCategory === 'google_ai_credits') {
    return (
      <div className="rounded-lg border border-[var(--border)] bg-[var(--surface-subtle)] px-3 py-2 text-xs">
        <div className="flex items-center justify-between gap-2">
          <span className="font-medium text-[var(--text)]">{group.bucketName}</span>
          <span className="tabular-nums font-semibold text-[var(--text)]">
            {group.remainingAmount !== null ? `${group.remainingAmount} credits` : 'Chưa xác định'}
          </span>
        </div>
        <div className="mt-1 flex items-center justify-between text-[11px] text-[var(--muted)]">
          <span>Nguồn: {sourceLabel}</span>
          <span>Google AI Credits</span>
        </div>
      </div>
    );
  }

  return (
    <div className={compact ? 'space-y-1' : 'rounded-lg border border-[var(--border)] bg-[var(--surface-subtle)] p-2.5 space-y-1.5'}>
      <div className="flex items-center justify-between gap-2 text-xs">
        <span className="truncate font-medium text-[var(--text)]">
          {group.groupName} ({windowLabel})
        </span>
        <span className="tabular-nums shrink-0 font-semibold text-[var(--text)]">
          {group.availabilityStatus === 'disabled'
            ? 'Tạm vô hiệu hóa'
            : pct !== null
              ? `${pct}%`
              : 'Chưa xác định'}
        </span>
      </div>

      <div className="h-2 w-full overflow-hidden rounded-full bg-[var(--border)]">
        <div
          className={`h-full rounded-full transition-all duration-200 ${barColor}`}
          style={{ width: `${barWidth}%` }}
        />
      </div>

      <div className="flex flex-wrap items-center justify-between gap-1 text-[11px] text-[var(--muted)]">
        <span className="tabular-nums">
          {group.resetAtUtc
            ? `Reset ${formatVietnamTimeShort(group.resetAtUtc, timezone)} (${formatCountdownVi(group.resetAtUtc)})`
            : 'Chưa kích hoạt chu kỳ reset'}
        </span>
        <span>{sourceLabel}</span>
      </div>
    </div>
  );
}

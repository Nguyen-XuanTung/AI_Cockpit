import { useMemo } from 'react';
import { Link } from 'react-router-dom';
import { formatCountdownVi, formatVietnamTimeShort } from '@shared/domain/quotaTime';
import { useCockpit } from '../context/CockpitContext';

const PLAN_LABELS: Record<string, string> = {
  ultra: 'Ultra',
  pro: 'Pro',
  paid: 'Trả phí',
  free: 'Free',
  unknown: 'Chưa rõ',
};

export function ComparePage() {
  const { accounts, settings } = useCockpit();
  const timezone = settings?.timezone ?? 'Asia/Ho_Chi_Minh';

  const bucketColumns = useMemo(() => {
    const map = new Map<string, { key: string; label: string }>();
    for (const acc of accounts) {
      for (const g of acc.quotaGroups) {
        const key = `${g.quotaCategory}:${g.groupKey}:${g.bucketId}`;
        if (!map.has(key)) {
          map.set(key, {
            key,
            label:
              g.quotaCategory === 'google_ai_credits'
                ? 'AI Credits'
                : `${g.groupName} (${g.windowType})`,
          });
        }
      }
    }
    return [...map.values()];
  }, [accounts]);

  return (
    <div className="space-y-4">
      <div>
        <h1 className="text-2xl font-bold tracking-tight">So sánh hạn mức các tài khoản</h1>
        <p className="text-sm text-[var(--muted)]">
          Bảng đối chiếu trực tiếp phần trăm còn lại và thời điểm reset theo giờ Việt Nam để tiện quan sát và lên kế hoạch sử dụng.
        </p>
      </div>

      {accounts.length === 0 ? (
        <div className="ac-panel p-6 text-center text-sm text-[var(--muted)]">
          Chưa có tài khoản để so sánh.
        </div>
      ) : (
        <div className="ac-panel overflow-x-auto">
          <table className="w-full border-collapse text-left text-xs sm:text-sm">
            <thead>
              <tr className="border-b border-[var(--border)] text-xs text-[var(--muted)]">
                <th className="px-4 py-3 font-medium">Tài khoản</th>
                <th className="px-3 py-3 font-medium">Gói</th>
                <th className="px-3 py-3 font-medium">Nguồn dữ liệu</th>
                {bucketColumns.map((col) => (
                  <th key={col.key} className="px-3 py-3 font-medium">
                    {col.label}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y divide-[var(--border)]">
              {accounts.map((acc) => (
                <tr key={acc.id} className="hover:bg-[var(--surface-subtle)]/50">
                  <td className="px-4 py-3 font-semibold">
                    <Link
                      to={`/accounts/${encodeURIComponent(acc.id)}`}
                      className="text-[var(--text)] hover:underline"
                    >
                      {acc.displayName}
                    </Link>
                  </td>
                  <td className="px-3 py-3 text-xs text-[var(--muted)]">
                    {PLAN_LABELS[acc.planTier] ?? acc.planTier}
                  </td>
                  <td className="px-3 py-3 text-xs text-[var(--muted)]">
                    {acc.isStale ? 'Bộ đệm cũ' : acc.connectionStatus}
                  </td>
                  {bucketColumns.map((col) => {
                    const match = acc.quotaGroups.find(
                      (g) => `${g.quotaCategory}:${g.groupKey}:${g.bucketId}` === col.key,
                    );
                    if (!match) {
                      return (
                        <td key={col.key} className="px-3 py-3 text-xs text-[var(--muted)]">
                          Không có
                        </td>
                      );
                    }
                    return (
                      <td key={col.key} className="px-3 py-3 tabular-nums">
                        <div className="font-semibold">
                          {match.quotaCategory === 'google_ai_credits'
                            ? `${match.remainingAmount ?? 0} credits`
                            : match.remainingPercent !== null
                              ? `${match.remainingPercent}%`
                              : 'N/A'}
                        </div>
                        <div className="text-[11px] text-[var(--muted)]">
                          {match.resetAtUtc
                            ? `${formatVietnamTimeShort(match.resetAtUtc, timezone)} (${formatCountdownVi(match.resetAtUtc)})`
                            : match.dataSource === 'manual'
                              ? 'Thủ công'
                              : 'Chưa kích hoạt'}
                        </div>
                      </td>
                    );
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

import type { QuotaSnapshotPoint } from '@shared/domain/types';
import { useEffect, useState } from 'react';
import { Download } from 'lucide-react';
import { formatVietnamDateTime } from '@shared/domain/quotaTime';
import { QuotaHistoryChart } from '../components/QuotaHistoryChart';
import { useCockpit } from '../context/CockpitContext';
import { apiFetch } from '../lib/apiClient';

export function HistoryPage() {
  const { accounts, settings } = useCockpit();
  const timezone = settings?.timezone ?? 'Asia/Ho_Chi_Minh';

  const [range, setRange] = useState<'24h' | '7d' | '30d'>('7d');
  const [accountId, setAccountId] = useState('all');
  const [snapshots, setSnapshots] = useState<QuotaSnapshotPoint[]>([]);
  const [observedResets, setObservedResets] = useState<QuotaSnapshotPoint[]>([]);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    let active = true;
    const params = new URLSearchParams({ range });
    if (accountId !== 'all') params.set('accountId', accountId);
    void apiFetch<{
      snapshots: QuotaSnapshotPoint[];
      observedResets: QuotaSnapshotPoint[];
    }>(`/api/v1/history?${params.toString()}`)
      .then((res) => {
        if (!active) return;
        setSnapshots(res.snapshots);
        setObservedResets(res.observedResets);
      })
      .catch(() => undefined)
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [accountId, range]);

  async function handleExport(format: 'json' | 'csv') {
    const res = await fetch(`/api/v1/export?format=${format}&range=${range}`, {
      credentials: 'same-origin',
    });
    if (!res.ok) return;
    const blob = await res.blob();
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `ai-cockpit-history-${range}.${format}`;
    a.click();
    URL.revokeObjectURL(url);
  }

  const accountNameById = new Map(accounts.map((a) => [a.id, a.displayName]));

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold tracking-tight">Lịch sử và thống kê hạn mức</h1>
          <p className="text-sm text-[var(--muted)]">
            Biểu đồ phần trăm hạn mức còn lại theo các snapshot thực tế (không suy diễn thành số token).
          </p>
        </div>

        <div className="flex flex-wrap gap-2">
          <button type="button" className="ac-btn-secondary" onClick={() => void handleExport('csv')}>
            <Download size={15} />
            <span>Xuất CSV</span>
          </button>
          <button type="button" className="ac-btn-secondary" onClick={() => void handleExport('json')}>
            <Download size={15} />
            <span>Xuất JSON</span>
          </button>
        </div>
      </div>

      <div className="ac-panel flex flex-wrap items-center gap-3 p-3.5">
        <div className="flex rounded-lg border border-[var(--border)] p-0.5">
          {(['24h', '7d', '30d'] as const).map((r) => (
            <button
              key={r}
              type="button"
              onClick={() => setRange(r)}
              className={`rounded-md px-3 py-1.5 text-xs font-medium ${
                range === r
                  ? 'bg-[var(--primary)] text-[var(--on-primary)]'
                  : 'text-[var(--text-secondary)]'
              }`}
            >
              {r === '24h' ? '24 giờ' : r === '7d' ? '7 ngày' : '30 ngày'}
            </button>
          ))}
        </div>

        <select
          value={accountId}
          onChange={(e) => setAccountId(e.target.value)}
          aria-label="Chọn tài khoản"
          className="ac-input max-w-xs"
        >
          <option value="all">Tất cả tài khoản</option>
          {accounts.map((a) => (
            <option key={a.id} value={a.id}>
              {a.displayName}
            </option>
          ))}
        </select>

        <span className="text-xs text-[var(--muted)] tabular-nums">
          {loading ? 'Đang tải...' : `${snapshots.length} điểm dữ liệu · ${observedResets.length} lần reset`}
        </span>
      </div>

      <section className="ac-panel p-4">
        <QuotaHistoryChart snapshots={snapshots} timezone={timezone} />
      </section>

      <section className="ac-panel space-y-3 p-4">
        <h2 className="text-base font-semibold">Các lần reset đã quan sát ({observedResets.length})</h2>
        {observedResets.length === 0 ? (
          <p className="text-sm text-[var(--muted)]">
            Chưa quan sát thấy lần reset nào trong khoảng {range}.
          </p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full border-collapse text-left text-xs sm:text-sm">
              <thead>
                <tr className="border-b border-[var(--border)] text-xs text-[var(--muted)]">
                  <th className="px-3 py-2 font-medium">Thời điểm (VN)</th>
                  <th className="px-3 py-2 font-medium">Tài khoản</th>
                  <th className="px-3 py-2 font-medium">Nhóm mô hình</th>
                  <th className="px-3 py-2 font-medium">Mức phục hồi</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--border)]">
                {observedResets.map((r) => (
                  <tr key={r.id}>
                    <td className="px-3 py-2 tabular-nums">
                      {formatVietnamDateTime(r.capturedAt, timezone)}
                    </td>
                    <td className="px-3 py-2 font-medium">
                      {accountNameById.get(r.accountId) ?? r.accountId}
                    </td>
                    <td className="px-3 py-2">
                      {r.groupName} ({r.windowType})
                    </td>
                    <td className="px-3 py-2 tabular-nums font-semibold text-[var(--success)]">
                      {r.remainingPercent}% {r.percentDelta !== null ? `(+${r.percentDelta}%)` : ''}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}

import { useState } from 'react';
import { Link } from 'react-router-dom';
import { AlertTriangle, CheckCircle2, Plus, RefreshCw } from 'lucide-react';
import { formatVietnamDateTime } from '@shared/domain/quotaTime';
import { AccountFormModal } from '../components/AccountFormModal';
import { QuotaBar } from '../components/QuotaBar';
import { useCockpit } from '../context/CockpitContext';

const PLAN_LABELS: Record<string, string> = {
  ultra: 'Ultra',
  pro: 'Pro',
  paid: 'Trả phí',
  free: 'Free',
  unknown: 'Chưa rõ',
};

export function OverviewPage() {
  const { overview, accounts, recentAlerts, settings, loading, refreshData } = useCockpit();
  const [addOpen, setAddOpen] = useState(false);
  const timezone = settings?.timezone ?? 'Asia/Ho_Chi_Minh';

  const attentionAccounts = accounts.filter(
    (a) =>
      a.connectionStatus === 'needs_reauth' ||
      a.connectionStatus === 'error' ||
      a.quotaGroups.some(
        (g) =>
          g.quotaCategory === 'antigravity_quota' &&
          g.remainingPercent !== null &&
          g.remainingPercent < 20,
      ),
  );

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold tracking-tight">Tổng quan hạn mức AI</h1>
          <p className="text-sm text-[var(--muted)]">
            Theo dõi tập trung các tài khoản Google Antigravity, Google AI Credits và gói đăng ký.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            className="ac-btn-secondary"
            onClick={() => void refreshData()}
            disabled={loading}
          >
            <RefreshCw size={15} className={loading ? 'animate-spin' : ''} />
            <span>Làm mới</span>
          </button>
          <button type="button" className="ac-btn-primary" onClick={() => setAddOpen(true)}>
            <Plus size={16} />
            <span>Thêm tài khoản</span>
          </button>
        </div>
      </div>

      <section className="grid grid-cols-2 gap-3 lg:grid-cols-6" aria-label="Số liệu tổng hợp">
        <div className="ac-panel p-4">
          <div className="text-xs text-[var(--muted)]">Tổng tài khoản</div>
          <div className="mt-1 tabular-nums text-2xl font-bold">{overview?.totalAccounts ?? 0}</div>
        </div>
        <div className="ac-panel p-4">
          <div className="text-xs text-[var(--muted)]">Gói trả phí</div>
          <div className="mt-1 tabular-nums text-2xl font-bold">
            {(overview?.planCounts.ultra ?? 0) +
              (overview?.planCounts.pro ?? 0) +
              (overview?.planCounts.paid ?? 0)}
          </div>
          <div className="text-[11px] text-[var(--muted)]">
            Ultra: {overview?.planCounts.ultra ?? 0}, Pro: {overview?.planCounts.pro ?? 0}, Trả phí:{' '}
            {overview?.planCounts.paid ?? 0}
          </div>
        </div>
        <div className="ac-panel p-4">
          <div className="text-xs text-[var(--muted)]">Gói Free</div>
          <div className="mt-1 tabular-nums text-2xl font-bold">{overview?.planCounts.free ?? 0}</div>
        </div>
        <div className="ac-panel p-4">
          <div className="text-xs text-[var(--muted)]">Cần xác thực lại</div>
          <div
            className={`mt-1 tabular-nums text-2xl font-bold ${
              (overview?.needsReauthCount ?? 0) > 0 ? 'text-[var(--danger)]' : ''
            }`}
          >
            {overview?.needsReauthCount ?? 0}
          </div>
        </div>
        <div className="ac-panel p-4">
          <div className="text-xs text-[var(--muted)]">Hạn mức thấp (&lt;20%)</div>
          <div
            className={`mt-1 tabular-nums text-2xl font-bold ${
              (overview?.lowQuotaCount ?? 0) + (overview?.exhaustedCount ?? 0) > 0
                ? 'text-[var(--warning)]'
                : ''
            }`}
          >
            {(overview?.lowQuotaCount ?? 0) + (overview?.exhaustedCount ?? 0)}
          </div>
        </div>
        <div className="ac-panel p-4">
          <div className="text-xs text-[var(--muted)]">Đồng bộ gần nhất</div>
          <div className="mt-1 text-sm font-semibold">
            {overview?.lastSyncedAt
              ? formatVietnamDateTime(overview.lastSyncedAt, timezone)
              : 'Chưa có'}
          </div>
          <div className="text-[11px] text-[var(--muted)]">
            {overview?.companionOnline ? 'Companion đang chạy' : 'Companion ngoại tuyến'}
          </div>
        </div>
      </section>

      {attentionAccounts.length > 0 ? (
        <section className="ac-panel space-y-3 p-4" aria-labelledby="attention-heading">
          <div className="flex items-center gap-2">
            <AlertTriangle size={17} className="text-[var(--warning)]" />
            <h2 id="attention-heading" className="text-base font-semibold">
              Tài khoản cần chú ý ({attentionAccounts.length})
            </h2>
          </div>
          <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
            {attentionAccounts.map((acc) => (
              <div
                key={acc.id}
                className="flex flex-col justify-between gap-2 rounded-xl border border-[var(--border)] bg-[var(--surface-subtle)] p-3"
              >
                <div className="flex items-center justify-between gap-2">
                  <Link
                    to={`/accounts/${encodeURIComponent(acc.id)}`}
                    className="font-semibold text-[var(--text)] hover:underline"
                  >
                    {acc.displayName}
                  </Link>
                  <span className="text-xs font-medium text-[var(--danger)]">
                    {acc.connectionStatus === 'needs_reauth' ? 'Cần đăng nhập lại' : PLAN_LABELS[acc.planTier]}
                  </span>
                </div>
                <div className="space-y-1.5">
                  {acc.quotaGroups
                    .filter((g) => g.quotaCategory === 'antigravity_quota')
                    .slice(0, 2)
                    .map((g) => (
                      <QuotaBar key={g.id} group={g} timezone={timezone} compact />
                    ))}
                </div>
              </div>
            ))}
          </div>
        </section>
      ) : null}

      <section className="ac-panel space-y-3 p-4" aria-labelledby="accounts-summary-heading">
        <div className="flex items-center justify-between gap-2">
          <h2 id="accounts-summary-heading" className="text-base font-semibold">
            Trạng thái tài khoản ({accounts.length})
          </h2>
          <Link to="/accounts" className="text-xs font-medium text-[var(--primary)] hover:underline">
            Xem tất cả
          </Link>
        </div>

        {accounts.length === 0 ? (
          <div className="ac-subtle space-y-3 p-5 text-sm">
            <p className="font-medium">Chưa có tài khoản nào được thêm.</p>
            <p className="text-xs text-[var(--muted)]">
              Nhấn Thêm tài khoản để tạo nhãn quản lý, sau đó ghép nối Windows Companion tại mục Kết nối để đồng bộ hạn mức trực tiếp từ Google Antigravity CLI chính thức.
            </p>
            <div className="flex flex-wrap gap-2">
              <button type="button" className="ac-btn-primary" onClick={() => setAddOpen(true)}>
                <Plus size={15} />
                <span>Thêm tài khoản đầu tiên</span>
              </button>
              <Link to="/connections" className="ac-btn-secondary no-underline">
                Cài đặt kết nối Windows
              </Link>
            </div>
          </div>
        ) : (
          <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
            {accounts.map((acc) => (
              <Link
                key={acc.id}
                to={`/accounts/${encodeURIComponent(acc.id)}`}
                className="block rounded-xl border border-[var(--border)] p-3.5 no-underline transition-colors hover:border-[var(--border-strong)]"
              >
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2 min-w-0">
                    <span
                      className="h-3 w-3 shrink-0 rounded-full"
                      style={{ backgroundColor: acc.color }}
                    />
                    <span className="truncate font-semibold text-[var(--text)]">
                      {acc.displayName}
                    </span>
                  </div>
                  <div className="flex items-center gap-2 text-xs text-[var(--muted)]">
                    <span>{PLAN_LABELS[acc.planTier]}</span>
                    {acc.isStale ? (
                      <span className="text-[var(--warning)]">Dữ liệu cũ</span>
                    ) : null}
                  </div>
                </div>
                {acc.email ? (
                  <div className="mt-0.5 truncate text-xs text-[var(--muted)]">{acc.email}</div>
                ) : null}
                <div className="mt-3 space-y-2">
                  {acc.quotaGroups.length === 0 ? (
                    <div className="text-xs text-[var(--muted)]">Chưa có dữ liệu hạn mức</div>
                  ) : (
                    acc.quotaGroups.slice(0, 3).map((g) => (
                      <QuotaBar key={g.id} group={g} timezone={timezone} compact />
                    ))
                  )}
                </div>
              </Link>
            ))}
          </div>
        )}
      </section>

      {recentAlerts.length > 0 ? (
        <section className="ac-panel space-y-2.5 p-4" aria-labelledby="alerts-heading">
          <div className="flex items-center gap-2">
            <CheckCircle2 size={16} className="text-[var(--primary)]" />
            <h2 id="alerts-heading" className="text-sm font-semibold">
              Cảnh báo gần đây
            </h2>
          </div>
          <ul className="divide-y divide-[var(--border)] text-xs">
            {recentAlerts.slice(0, 5).map((al) => (
              <li key={al.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
                <div>
                  <span className="font-medium text-[var(--text)]">{al.title}</span>
                  <span className="ml-2 text-[var(--muted)]">{al.body}</span>
                </div>
                <span className="tabular-nums text-[var(--muted)]">
                  {formatVietnamDateTime(al.createdAt, timezone)}
                </span>
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      <AccountFormModal
        open={addOpen}
        account={null}
        onClose={() => setAddOpen(false)}
        onSaved={refreshData}
      />
    </div>
  );
}

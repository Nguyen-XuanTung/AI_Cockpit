import type { AiAccount } from '@shared/domain/types';
import { useState } from 'react';
import { Link } from 'react-router-dom';
import { AlertTriangle, CheckCircle2, Plus, RefreshCw } from 'lucide-react';
import { formatVietnamDateTime } from '@shared/domain/quotaTime';
import { AccountCard } from '../components/AccountCard';
import { AccountFormModal } from '../components/AccountFormModal';
import { ConnectGoogleModal } from '../components/ConnectGoogleModal';
import { QuotaBar } from '../components/QuotaBar';
import { CONNECTION_STATUS_LABELS, PLAN_LABELS } from '../lib/accountLabels';
import { ApiError, apiFetch } from '../lib/apiClient';
import { useCockpit } from '../context/CockpitContext';

export function OverviewPage() {
  const { overview, accounts, recentAlerts, settings, loading, refreshData } = useCockpit();
  const [connectOpen, setConnectOpen] = useState(false);
  const [reconnectTarget, setReconnectTarget] = useState<AiAccount | null>(null);
  const [manualCreateOpen, setManualCreateOpen] = useState(false);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [busyAccountId, setBusyAccountId] = useState<string | null>(null);
  const timezone = settings?.timezone ?? 'Asia/Ho_Chi_Minh';
  const companionOnline = overview?.companionOnline ?? false;

  async function handleRefreshAccount(acc: AiAccount) {
    setBusyAccountId(acc.id);
    setStatusMessage(null);
    try {
      if (companionOnline) {
        try {
          await apiFetch('/api/v1/devices/commands', {
            method: 'POST',
            json: { commandType: 'refresh_now', targetAccountId: acc.id },
          });
          setStatusMessage(
            `Đã gửi lệnh làm mới ngay cho ${acc.displayName} tới Windows Companion.`,
          );
          return;
        } catch (err) {
          if (!(err instanceof ApiError && err.status === 409)) {
            throw err;
          }
        }
      }
      await apiFetch(`/api/v1/accounts/${encodeURIComponent(acc.id)}/request-refresh`, {
        method: 'POST',
        json: {},
      });
      setStatusMessage(
        `Đã đánh dấu làm mới ${acc.displayName} cho lần đồng bộ Windows Companion tiếp theo.`,
      );
      await refreshData();
    } catch (err) {
      setStatusMessage(
        err instanceof ApiError ? err.message : `Không thể làm mới ${acc.displayName}.`,
      );
    } finally {
      setBusyAccountId(null);
    }
  }

  async function handleDeleteAccount(acc: AiAccount) {
    setBusyAccountId(acc.id);
    try {
      await apiFetch(`/api/v1/accounts/${encodeURIComponent(acc.id)}`, { method: 'DELETE' });
      setStatusMessage(`Đã gỡ liên kết ${acc.displayName} (có thể khôi phục trong Tài khoản đã xóa).`);
      await refreshData();
    } catch (err) {
      setStatusMessage(
        err instanceof ApiError ? err.message : `Không thể gỡ liên kết ${acc.displayName}.`,
      );
    } finally {
      setBusyAccountId(null);
    }
  }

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
          <button
            type="button"
            className="ac-btn-primary"
            onClick={() => {
              setReconnectTarget(null);
              setConnectOpen(true);
            }}
          >
            <Plus size={16} />
            <span>Thêm tài khoản Google</span>
          </button>
        </div>
      </div>

      {statusMessage ? (
        <div
          role="status"
          className="rounded-xl border border-[var(--primary)] bg-[var(--primary-soft)] px-3.5 py-2 text-xs text-[var(--primary)]"
        >
          {statusMessage}
        </div>
      ) : null}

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
                    {acc.connectionStatus === 'needs_reauth' || acc.connectionStatus === 'error'
                      ? CONNECTION_STATUS_LABELS[acc.connectionStatus]
                      : PLAN_LABELS[acc.planTier]}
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
                {acc.connectionStatus === 'needs_reauth' ||
                acc.connectionStatus === 'switched_away' ? (
                  <div className="pt-1">
                    <button
                      type="button"
                      className="ac-btn-secondary min-h-[32px] px-2.5 text-xs"
                      onClick={() => {
                        setReconnectTarget(acc);
                        setConnectOpen(true);
                      }}
                    >
                      Kết nối lại
                    </button>
                  </div>
                ) : null}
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
              Nhấn Thêm tài khoản Google để ghép nối Windows Companion (nếu chưa ghép nối) và mở đăng nhập Google chính thức. AI Cockpit sẽ tự nhận diện email, gói đăng ký và hạn mức Antigravity.
            </p>
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                className="ac-btn-primary"
                onClick={() => {
                  setReconnectTarget(null);
                  setConnectOpen(true);
                }}
              >
                <Plus size={15} />
                <span>Thêm tài khoản Google</span>
              </button>
              <Link to="/connections" className="ac-btn-secondary no-underline">
                Cài đặt kết nối Windows
              </Link>
            </div>
          </div>
        ) : (
          <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
            {accounts.map((acc) => (
              <AccountCard
                key={acc.id}
                account={acc}
                timezone={timezone}
                compact
                busyAction={busyAccountId === acc.id}
                onRefresh={handleRefreshAccount}
                onReconnect={(target) => {
                  setReconnectTarget(target);
                  setConnectOpen(true);
                }}
                onDelete={handleDeleteAccount}
              />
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

      <ConnectGoogleModal
        open={connectOpen}
        onClose={() => {
          setConnectOpen(false);
          setReconnectTarget(null);
        }}
        onCompleted={refreshData}
        companionOnline={companionOnline}
        targetAccount={reconnectTarget}
        timezone={timezone}
        onOpenManualCreate={() => setManualCreateOpen(true)}
      />

      <AccountFormModal
        open={manualCreateOpen}
        account={null}
        onClose={() => setManualCreateOpen(false)}
        onSaved={refreshData}
      />
    </div>
  );
}

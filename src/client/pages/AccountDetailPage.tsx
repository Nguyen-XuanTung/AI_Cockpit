import type {
  AccountNotificationPrefs,
  AiAccount,
  QuotaSnapshotPoint,
  SyncLogEntry,
} from '@shared/domain/types';
import { useCallback, useEffect, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { ArrowLeft, Bell, Link2, RefreshCw, Unlink } from 'lucide-react';
import { formatVietnamDateTime } from '@shared/domain/quotaTime';
import { ConnectGoogleModal } from '../components/ConnectGoogleModal';
import { ManualQuotaModal } from '../components/ManualQuotaModal';
import { QuotaBar } from '../components/QuotaBar';
import { QuotaHistoryChart } from '../components/QuotaHistoryChart';
import { useCockpit } from '../context/CockpitContext';
import {
  CONNECTION_STATUS_LABELS,
  getConnectionToneClass,
  PLAN_LABELS,
  PLAN_SOURCE_LABELS,
} from '../lib/accountLabels';
import { ApiError, apiFetch } from '../lib/apiClient';

export function AccountDetailPage() {
  const { accountId } = useParams<{ accountId: string }>();
  const navigate = useNavigate();
  const { overview, settings, refreshData } = useCockpit();
  const timezone = settings?.timezone ?? 'Asia/Ho_Chi_Minh';
  const companionOnline = overview?.companionOnline ?? false;

  const [account, setAccount] = useState<AiAccount | null>(null);
  const [snapshots, setSnapshots] = useState<QuotaSnapshotPoint[]>([]);
  const [logs, setLogs] = useState<SyncLogEntry[]>([]);
  const [prefs, setPrefs] = useState<AccountNotificationPrefs | null>(null);
  const [loading, setLoading] = useState(true);
  const [manualOpen, setManualOpen] = useState(false);
  const [connectOpen, setConnectOpen] = useState(false);
  const [notesDraft, setNotesDraft] = useState('');
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const loadDetail = useCallback(async () => {
    if (!accountId) return;
    setLoading(true);
    setError(null);
    try {
      const res = await apiFetch<{
        account: AiAccount;
        snapshots: QuotaSnapshotPoint[];
        syncLogs: SyncLogEntry[];
      }>(`/api/v1/accounts/${encodeURIComponent(accountId)}`);
      setAccount(res.account);
      setSnapshots(res.snapshots);
      setLogs(res.syncLogs);
      setPrefs(res.account.notificationPrefs ?? null);
      setNotesDraft(res.account.notes);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Không tải được chi tiết tài khoản');
    } finally {
      setLoading(false);
    }
  }, [accountId]);

  useEffect(() => {
    if (!accountId) return;
    let active = true;
    void apiFetch<{
      account: AiAccount;
      snapshots: QuotaSnapshotPoint[];
      syncLogs: SyncLogEntry[];
    }>(`/api/v1/accounts/${encodeURIComponent(accountId)}`)
      .then((res) => {
        if (!active) return;
        setAccount(res.account);
        setSnapshots(res.snapshots);
        setLogs(res.syncLogs);
        setPrefs(res.account.notificationPrefs ?? null);
        setNotesDraft(res.account.notes);
        setError(null);
      })
      .catch((err) => {
        if (!active) return;
        setError(err instanceof ApiError ? err.message : 'Không tải được chi tiết tài khoản');
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [accountId]);

  async function handleSaveNotes() {
    if (!account) return;
    await apiFetch(`/api/v1/accounts/${encodeURIComponent(account.id)}`, {
      method: 'PATCH',
      json: { notes: notesDraft },
    });
    setStatusMessage('Đã lưu ghi chú.');
    await loadDetail();
    await refreshData();
  }

  async function handleUpdatePref(patch: Partial<AccountNotificationPrefs>) {
    if (!account) return;
    const res = await apiFetch<{ preferences: AccountNotificationPrefs }>(
      `/api/v1/accounts/${encodeURIComponent(account.id)}/notifications`,
      {
        method: 'PUT',
        json: patch,
      },
    );
    setPrefs(res.preferences);
  }

  async function handleRequestRefresh() {
    if (!account) return;
    if (companionOnline) {
      try {
        await apiFetch('/api/v1/devices/commands', {
          method: 'POST',
          json: { commandType: 'refresh_now', targetAccountId: account.id },
        });
        setStatusMessage('Đã gửi lệnh làm mới ngay tới Windows Companion.');
        return;
      } catch (err) {
        if (!(err instanceof ApiError && err.status === 409)) {
          setError(err instanceof ApiError ? err.message : 'Không gửi được lệnh làm mới');
          return;
        }
      }
    }
    await apiFetch(`/api/v1/accounts/${encodeURIComponent(account.id)}/request-refresh`, {
      method: 'POST',
      json: {},
    });
    setStatusMessage('Đã đánh dấu yêu cầu làm mới cho lần đồng bộ tiếp theo.');
    await loadDetail();
  }

  async function handleDeleteAccount() {
    if (!account) return;
    await apiFetch(`/api/v1/accounts/${encodeURIComponent(account.id)}`, { method: 'DELETE' });
    await refreshData();
    navigate('/accounts');
  }

  if (loading) {
    return <div className="p-6 text-sm text-[var(--muted)]">Đang tải chi tiết tài khoản...</div>;
  }

  if (error || !account) {
    return (
      <div className="ac-panel p-6 space-y-3">
        <p className="text-sm text-[var(--danger)]">{error ?? 'Không tìm thấy tài khoản.'}</p>
        <Link to="/accounts" className="ac-btn-secondary inline-flex no-underline">
          Quay lại danh sách
        </Link>
      </div>
    );
  }

  const antigravityGroups = account.quotaGroups.filter(
    (g) => g.quotaCategory === 'antigravity_quota',
  );
  const creditGroups = account.quotaGroups.filter((g) => g.quotaCategory === 'google_ai_credits');
  const otherGroups = account.quotaGroups.filter(
    (g) => g.quotaCategory === 'gemini_web' || g.quotaCategory === 'gemini_api',
  );
  const observedResets = snapshots.filter((s) => s.resetObserved);

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <Link
            to="/accounts"
            className="touch-target inline-flex items-center justify-center rounded-lg border border-[var(--border)] text-[var(--text-secondary)] no-underline"
            aria-label="Quay lại danh sách"
          >
            <ArrowLeft size={18} />
          </Link>
          <div>
            <h1 className="text-2xl font-bold tracking-tight">{account.displayName}</h1>
            <p className="text-xs text-[var(--muted)]">
              {account.email ?? 'Ẩn email trên đám mây'} · Gói{' '}
              {PLAN_LABELS[account.planTier] ?? account.planTier} ({PLAN_SOURCE_LABELS[account.planSource] ?? account.planSource}) · Nhóm{' '}
              {account.accountGroup}
            </p>
            <p className={`mt-0.5 text-xs ${getConnectionToneClass(account.connectionStatus, account.isStale)}`}>
              Trạng thái: {CONNECTION_STATUS_LABELS[account.connectionStatus] ?? account.connectionStatus}
              {account.lastLiveDataAt || account.lastSyncedAt
                ? ` · Đồng bộ gần nhất: ${formatVietnamDateTime(account.lastLiveDataAt ?? account.lastSyncedAt!, timezone)}`
                : ''}
            </p>
          </div>
        </div>

        <div className="flex flex-wrap gap-2">
          <button type="button" className="ac-btn-secondary" onClick={() => void handleRequestRefresh()}>
            <RefreshCw size={15} />
            <span>Làm mới</span>
          </button>
          <button type="button" className="ac-btn-primary" onClick={() => setConnectOpen(true)}>
            <Link2 size={15} />
            <span>Kết nối lại</span>
          </button>
          <button type="button" className="ac-btn-secondary" onClick={() => setManualOpen(true)}>
            Cập nhật thủ công
          </button>
          <button
            type="button"
            className="ac-btn-secondary text-[var(--danger)]"
            onClick={() => void handleDeleteAccount()}
          >
            <Unlink size={15} />
            <span>Xóa liên kết</span>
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

      <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
        <section className="ac-panel space-y-3 p-4">
          <h2 className="text-base font-semibold">Hạn mức Antigravity</h2>
          {antigravityGroups.length === 0 ? (
            <p className="text-sm text-[var(--muted)]">
              Chưa có dữ liệu Antigravity từ Windows Companion.
            </p>
          ) : (
            <div className="space-y-2.5">
              {antigravityGroups.map((g) => (
                <div key={g.id} className="space-y-1">
                  <QuotaBar group={g} timezone={timezone} />
                  {g.modelNames.length > 0 ? (
                    <div className="px-1 text-[11px] text-[var(--muted)]">
                      Mô hình dùng chung hạn mức: {g.modelNames.join(', ')}
                    </div>
                  ) : null}
                </div>
              ))}
            </div>
          )}
        </section>

        <section className="ac-panel space-y-4 p-4">
          <div>
            <h2 className="text-base font-semibold">Google AI Credits</h2>
            <div className="mt-2 space-y-2">
              {creditGroups.length === 0 ? (
                <p className="text-sm text-[var(--muted)]">Chưa ghi nhận số dư credits.</p>
              ) : (
                creditGroups.map((g) => <QuotaBar key={g.id} group={g} timezone={timezone} />)
              )}
            </div>
          </div>

          <div className="border-t border-[var(--border)] pt-3">
            <h2 className="text-base font-semibold">Gemini Web và Gemini API</h2>
            <div className="mt-2 space-y-2">
              {otherGroups.length === 0 ? (
                <p className="text-xs text-[var(--muted)]">
                  Gemini Web không có API công khai; dùng nút Cập nhật thủ công nếu muốn ghi chú hạn mức.
                </p>
              ) : (
                otherGroups.map((g) => <QuotaBar key={g.id} group={g} timezone={timezone} />)
              )}
            </div>
          </div>
        </section>
      </div>

      <section className="ac-panel space-y-3 p-4">
        <h2 className="text-base font-semibold">Lịch sử thay đổi phần trăm hạn mức</h2>
        <QuotaHistoryChart snapshots={snapshots} timezone={timezone} />
      </section>

      <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
        <section className="ac-panel space-y-3 p-4">
          <div className="flex items-center gap-2">
            <Bell size={16} className="text-[var(--primary)]" />
            <h2 className="text-base font-semibold">Thông báo cho tài khoản này</h2>
          </div>
          {prefs ? (
            <div className="grid grid-cols-1 gap-2 text-xs sm:grid-cols-2">
              {[
                { key: 'enabled', label: 'Bật cảnh báo tài khoản' },
                { key: 'notifyBelow20', label: 'Cảnh báo dưới 20%' },
                { key: 'notifyBelow10', label: 'Cảnh báo dưới 10%' },
                { key: 'notifyExhausted', label: 'Cảnh báo khi hết quota (0%)' },
                { key: 'notifyResetObserved', label: 'Báo khi quan sát được reset' },
                { key: 'notifyAuthRequired', label: 'Báo khi cần xác thực lại' },
              ].map((item) => {
                const k = item.key as keyof AccountNotificationPrefs;
                return (
                  <label key={item.key} className="flex items-center gap-2">
                    <input
                      type="checkbox"
                      checked={Boolean(prefs[k])}
                      onChange={(e) => void handleUpdatePref({ [k]: e.target.checked })}
                      className="h-4 w-4 accent-[var(--primary)]"
                    />
                    <span>{item.label}</span>
                  </label>
                );
              })}
            </div>
          ) : null}

          <div className="border-t border-[var(--border)] pt-3 space-y-2">
            <label className="block text-xs font-medium text-[var(--muted)]">
              Ghi chú cá nhân
              <textarea
                rows={3}
                value={notesDraft}
                onChange={(e) => setNotesDraft(e.target.value)}
                className="ac-input mt-1"
              />
            </label>
            <button type="button" className="ac-btn-secondary" onClick={() => void handleSaveNotes()}>
              Lưu ghi chú
            </button>
          </div>
        </section>

        <section className="ac-panel space-y-3 p-4">
          <h2 className="text-base font-semibold">Lần reset đã quan sát và Nhật ký đồng bộ</h2>
          {observedResets.length > 0 ? (
            <ul className="divide-y divide-[var(--border)] text-xs">
              {observedResets.slice(0, 6).map((r) => (
                <li key={r.id} className="flex justify-between py-1.5">
                  <span>
                    {r.groupName} ({r.windowType}): phục hồi lên {r.remainingPercent}%
                  </span>
                  <span className="tabular-nums text-[var(--muted)]">
                    {formatVietnamDateTime(r.capturedAt, timezone)}
                  </span>
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-xs text-[var(--muted)]">Chưa ghi nhận lần reset nào.</p>
          )}

          <div className="border-t border-[var(--border)] pt-3">
            <h3 className="text-xs font-semibold text-[var(--muted)]">Nhật ký đồng bộ gần nhất</h3>
            {logs.length === 0 ? (
              <p className="mt-1 text-xs text-[var(--muted)]">Chưa có sự kiện lỗi hoặc cảnh báo.</p>
            ) : (
              <ul className="mt-1 divide-y divide-[var(--border)] text-xs">
                {logs.slice(0, 8).map((log) => (
                  <li key={log.id} className="py-1.5">
                    <div className="flex justify-between gap-2">
                      <span className="font-mono font-medium">{log.code}</span>
                      <span className="tabular-nums text-[var(--muted)]">
                        {formatVietnamDateTime(log.createdAt, timezone)}
                      </span>
                    </div>
                    <div className="text-[var(--text-secondary)]">{log.message}</div>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </section>
      </div>

      <ConnectGoogleModal
        open={connectOpen}
        onClose={() => setConnectOpen(false)}
        onCompleted={async () => {
          await loadDetail();
          await refreshData();
        }}
        companionOnline={companionOnline}
        targetAccount={account}
        timezone={timezone}
      />

      <ManualQuotaModal
        open={manualOpen}
        accountId={account.id}
        accountName={account.displayName}
        onClose={() => setManualOpen(false)}
        onSaved={async () => {
          await loadDetail();
          await refreshData();
        }}
      />
    </div>
  );
}

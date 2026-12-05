import type { AiAccount } from '@shared/domain/types';
import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  ArrowDown,
  ArrowUp,
  Edit3,
  Plus,
  RefreshCw,
  Search,
  Star,
  Trash2,
} from 'lucide-react';
import { formatCountdownVi, formatVietnamTimeShort } from '@shared/domain/quotaTime';
import { AccountFormModal } from '../components/AccountFormModal';
import { ManualQuotaModal } from '../components/ManualQuotaModal';
import { QuotaBar } from '../components/QuotaBar';
import { apiFetch } from '../lib/apiClient';
import { useCockpit } from '../context/CockpitContext';

const PLAN_LABELS: Record<string, string> = {
  ultra: 'Ultra',
  pro: 'Pro',
  paid: 'Trả phí',
  free: 'Free',
  unknown: 'Chưa rõ',
};

const PLAN_SOURCE_LABELS: Record<string, string> = {
  user_declared: 'Tự khai báo',
  inferred: 'Từ CLI',
  provider_verified: 'Xác minh',
  unknown: 'Chưa rõ nguồn',
};

const STATUS_LABELS: Record<string, string> = {
  connected: 'Đã kết nối',
  stale: 'Dữ liệu cũ',
  needs_reauth: 'Cần xác thực lại',
  error: 'Lỗi đồng bộ',
  offline: 'Ngoại tuyến',
  disconnected: 'Đã ngắt kết nối',
  manual_only: 'Thủ công',
  pending: 'Chờ đồng bộ',
};

export function AccountsPage() {
  const { accounts, settings, refreshData } = useCockpit();
  const timezone = settings?.timezone ?? 'Asia/Ho_Chi_Minh';

  const [search, setSearch] = useState('');
  const [planFilter, setPlanFilter] = useState('all');
  const [statusFilter, setStatusFilter] = useState('all');
  const [modelFilter, setModelFilter] = useState('all');
  const [sortBy, setSortBy] = useState<'order' | 'lowest_quota' | 'name'>('order');
  const [editingAccount, setEditingAccount] = useState<AiAccount | null>(null);
  const [modalOpen, setModalOpen] = useState(false);
  const [manualTarget, setManualTarget] = useState<AiAccount | null>(null);
  const [actionMessage, setActionMessage] = useState<string | null>(null);
  const [showDeleted, setShowDeleted] = useState(false);
  const [deletedAccounts, setDeletedAccounts] = useState<AiAccount[]>([]);

  async function loadDeletedAccounts() {
    const res = await apiFetch<{ deletedAccounts?: AiAccount[] }>('/api/v1/accounts?includeDeleted=true');
    setDeletedAccounts(res.deletedAccounts ?? []);
  }

  async function handleRestore(acc: AiAccount) {
    await apiFetch(`/api/v1/accounts/${encodeURIComponent(acc.id)}/restore`, { method: 'POST', json: {} });
    setActionMessage(`Đã khôi phục tài khoản ${acc.displayName}.`);
    await Promise.all([refreshData(), loadDeletedAccounts()]);
  }

  async function handlePermanentPurge(acc: AiAccount) {
    await apiFetch(`/api/v1/accounts/${encodeURIComponent(acc.id)}?permanent=true`, { method: 'DELETE' });
    setActionMessage(`Đã xóa vĩnh viễn ${acc.displayName} và chặn đồng bộ lại.`);
    await Promise.all([refreshData(), loadDeletedAccounts()]);
  }

  const availableModelGroups = useMemo(() => {
    const map = new Map<string, string>();
    for (const acc of accounts) {
      for (const g of acc.quotaGroups) {
        map.set(g.groupKey, g.groupName);
      }
    }
    return [...map.entries()];
  }, [accounts]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    const list = accounts.filter((acc) => {
      if (planFilter !== 'all' && acc.planTier !== planFilter) return false;
      if (statusFilter === 'stale' && !acc.isStale) return false;
      if (statusFilter !== 'all' && statusFilter !== 'stale' && acc.connectionStatus !== statusFilter) {
        return false;
      }
      if (modelFilter !== 'all' && !acc.quotaGroups.some((g) => g.groupKey === modelFilter)) {
        return false;
      }
      if (q) {
        const hay = [
          acc.displayName,
          acc.email ?? '',
          acc.accountGroup,
          acc.notes,
          ...acc.tags,
        ]
          .join(' ')
          .toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });

    if (sortBy === 'name') {
      return [...list].sort((a, b) => a.displayName.localeCompare(b.displayName, 'vi'));
    }
    if (sortBy === 'lowest_quota') {
      const minPct = (a: AiAccount) => {
        const nums = a.quotaGroups
          .filter((g) => g.quotaCategory === 'antigravity_quota' && g.remainingPercent !== null)
          .map((g) => g.remainingPercent ?? 100);
        return nums.length > 0 ? Math.min(...nums) : 999;
      };
      return [...list].sort((a, b) => minPct(a) - minPct(b));
    }
    return list;
  }, [accounts, modelFilter, planFilter, search, sortBy, statusFilter]);

  async function handleToggleFavorite(acc: AiAccount) {
    await apiFetch(`/api/v1/accounts/${encodeURIComponent(acc.id)}`, {
      method: 'PATCH',
      json: { isFavorite: !acc.isFavorite },
    });
    await refreshData();
  }

  async function handleRequestRefresh(acc: AiAccount) {
    await apiFetch(`/api/v1/accounts/${encodeURIComponent(acc.id)}/request-refresh`, {
      method: 'POST',
      json: {},
    });
    setActionMessage(`Đã gửi yêu cầu làm mới cho ${acc.displayName}. Companion sẽ cập nhật trong chu kỳ kế tiếp.`);
    await refreshData();
  }

  async function handleDelete(acc: AiAccount) {
    await apiFetch(`/api/v1/accounts/${encodeURIComponent(acc.id)}`, { method: 'DELETE' });
    setActionMessage(`Đã xóa tạm thời ${acc.displayName} (có thể khôi phục trong mục Tài khoản đã xóa).`);
    await refreshData();
    if (showDeleted) {
      await loadDeletedAccounts();
    }
  }

  async function handleMove(index: number, delta: -1 | 1) {
    const targetIndex = index + delta;
    if (targetIndex < 0 || targetIndex >= filtered.length) return;
    const ids = filtered.map((a) => a.id);
    const currentId = ids[index]!;
    ids[index] = ids[targetIndex]!;
    ids[targetIndex] = currentId;
    await apiFetch('/api/v1/accounts/reorder', {
      method: 'POST',
      json: { orderedIds: ids },
    });
    await refreshData();
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold tracking-tight">Tất cả tài khoản ({filtered.length})</h1>
          <p className="text-sm text-[var(--muted)]">
            Hỗ trợ quản lý nhiều tài khoản Google độc lập, không giới hạn số lượng.
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            className="ac-btn-secondary"
            onClick={() => {
              const next = !showDeleted;
              setShowDeleted(next);
              if (next) void loadDeletedAccounts();
            }}
          >
            <span>{showDeleted ? 'Ẩn tài khoản đã xóa' : 'Tài khoản đã xóa'}</span>
          </button>
          <button
            type="button"
            className="ac-btn-primary"
            onClick={() => {
              setEditingAccount(null);
              setModalOpen(true);
            }}
          >
            <Plus size={16} />
            <span>Thêm tài khoản</span>
          </button>
        </div>
      </div>

      <div className="ac-panel grid grid-cols-1 gap-2.5 p-3.5 sm:grid-cols-2 lg:grid-cols-5">
        <div className="relative lg:col-span-2">
          <Search size={15} className="absolute left-3 top-1/2 -translate-y-1/2 text-[var(--muted)]" />
          <input
            type="search"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Tìm theo tên, email, nhóm, ghi chú..."
            aria-label="Tìm kiếm tài khoản"
            className="ac-input pl-9"
          />
        </div>

        <select
          value={planFilter}
          onChange={(e) => setPlanFilter(e.target.value)}
          aria-label="Lọc theo gói"
          className="ac-input"
        >
          <option value="all">Tất cả gói</option>
          <option value="ultra">Ultra</option>
          <option value="pro">Pro</option>
          <option value="paid">Trả phí</option>
          <option value="free">Free</option>
          <option value="unknown">Chưa rõ</option>
        </select>

        <select
          value={statusFilter}
          onChange={(e) => setStatusFilter(e.target.value)}
          aria-label="Lọc theo trạng thái"
          className="ac-input"
        >
          <option value="all">Tất cả trạng thái</option>
          <option value="connected">Đã kết nối</option>
          <option value="stale">Dữ liệu cũ</option>
          <option value="needs_reauth">Cần xác thực lại</option>
          <option value="manual_only">Thủ công</option>
          <option value="pending">Chờ đồng bộ</option>
        </select>

        <div className="flex gap-2">
          <select
            value={modelFilter}
            onChange={(e) => setModelFilter(e.target.value)}
            aria-label="Lọc theo nhóm mô hình"
            className="ac-input"
          >
            <option value="all">Mọi nhóm mô hình</option>
            {availableModelGroups.map(([key, name]) => (
              <option key={key} value={key}>
                {name}
              </option>
            ))}
          </select>
          <select
            value={sortBy}
            onChange={(e) => setSortBy(e.target.value as typeof sortBy)}
            aria-label="Sắp xếp"
            className="ac-input"
          >
            <option value="order">Thứ tự</option>
            <option value="lowest_quota">Quota thấp</option>
            <option value="name">Tên A-Z</option>
          </select>
        </div>
      </div>

      {actionMessage ? (
        <div
          role="status"
          className="rounded-xl border border-[var(--primary)] bg-[var(--primary-soft)] px-3.5 py-2 text-xs text-[var(--primary)]"
        >
          {actionMessage}
        </div>
      ) : null}

      {filtered.length === 0 ? (
        <div className="ac-panel p-6 text-center text-sm text-[var(--muted)]">
          Không có tài khoản nào khớp bộ lọc hiện tại.
        </div>
      ) : (
        <>
          {/* Desktop dense table */}
          <div className="hidden lg:block ac-panel overflow-x-auto">
            <table className="w-full border-collapse text-left text-sm">
              <thead>
                <tr className="border-b border-[var(--border)] text-xs text-[var(--muted)]">
                  <th className="px-4 py-3 font-medium">Tài khoản</th>
                  <th className="px-3 py-3 font-medium">Gói</th>
                  <th className="px-3 py-3 font-medium">Trạng thái</th>
                  <th className="px-3 py-3 font-medium">Hạn mức &amp; Thời gian reset</th>
                  <th className="px-3 py-3 font-medium">Cập nhật</th>
                  <th className="px-4 py-3 font-medium text-right">Thao tác</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--border)]">
                {filtered.map((acc, idx) => (
                  <tr key={acc.id} className="align-top hover:bg-[var(--surface-subtle)]/60">
                    <td className="px-4 py-3">
                      <div className="flex items-center gap-2">
                        <span
                          className="h-3 w-3 shrink-0 rounded-full"
                          style={{ backgroundColor: acc.color }}
                        />
                        <Link
                          to={`/accounts/${encodeURIComponent(acc.id)}`}
                          className="font-semibold text-[var(--text)] hover:underline"
                        >
                          {acc.displayName}
                        </Link>
                      </div>
                      <div className="mt-0.5 text-xs text-[var(--muted)]">
                        {acc.email ?? 'Ẩn email trên đám mây'} · {acc.accountGroup}
                      </div>
                      {acc.notes ? (
                        <div className="mt-1 text-xs text-[var(--text-secondary)]">{acc.notes}</div>
                      ) : null}
                    </td>

                    <td className="px-3 py-3 whitespace-nowrap text-xs font-medium">
                      <div>{PLAN_LABELS[acc.planTier] ?? acc.planTier}</div>
                      <div className="text-[11px] font-normal text-[var(--muted)]">
                        {PLAN_SOURCE_LABELS[acc.planSource] ?? acc.planSource}
                      </div>
                    </td>

                    <td className="px-3 py-3 whitespace-nowrap text-xs">
                      <div
                        className={
                          acc.connectionStatus === 'needs_reauth' || acc.connectionStatus === 'error'
                            ? 'font-semibold text-[var(--danger)]'
                            : acc.isStale
                              ? 'font-medium text-[var(--warning)]'
                              : 'text-[var(--text-secondary)]'
                        }
                      >
                        {STATUS_LABELS[acc.connectionStatus] ?? acc.connectionStatus}
                      </div>
                      {acc.isStale ? (
                        <div className="text-[11px] text-[var(--warning)]">Dữ liệu đệm</div>
                      ) : null}
                    </td>

                    <td className="px-3 py-3 min-w-[300px]">
                      {acc.quotaGroups.length === 0 ? (
                        <span className="text-xs text-[var(--muted)]">Chưa có dữ liệu</span>
                      ) : (
                        <div className="space-y-1.5">
                          {acc.quotaGroups.map((g) => (
                            <div key={g.id} className="text-xs">
                              <div className="flex items-center justify-between gap-2">
                                <span className="font-medium">
                                  {g.groupName} ({g.windowType})
                                </span>
                                <span className="tabular-nums font-semibold">
                                  {g.quotaCategory === 'google_ai_credits'
                                    ? `${g.remainingAmount ?? 0} credits`
                                    : g.remainingPercent !== null
                                      ? `${g.remainingPercent}%`
                                      : 'N/A'}
                                </span>
                              </div>
                              <div className="text-[11px] text-[var(--muted)] tabular-nums">
                                {g.resetAtUtc
                                  ? `${formatVietnamTimeShort(g.resetAtUtc, timezone)} (${formatCountdownVi(g.resetAtUtc)})`
                                  : g.dataSource === 'manual'
                                    ? 'Nhập thủ công'
                                    : 'Chưa kích hoạt'}
                              </div>
                            </div>
                          ))}
                        </div>
                      )}
                    </td>

                    <td className="px-3 py-3 whitespace-nowrap text-xs text-[var(--muted)] tabular-nums">
                      {acc.lastSyncedAt
                        ? formatVietnamTimeShort(acc.lastSyncedAt, timezone)
                        : 'Chưa đồng bộ'}
                    </td>

                    <td className="px-4 py-3 whitespace-nowrap text-right">
                      <div className="inline-flex items-center gap-1">
                        <button
                          type="button"
                          onClick={() => void handleToggleFavorite(acc)}
                          aria-label={`Yêu thích ${acc.displayName}`}
                          className={`rounded-lg p-1.5 hover:bg-[var(--surface-subtle)] ${
                            acc.isFavorite ? 'text-[var(--warning)]' : 'text-[var(--muted)]'
                          }`}
                        >
                          <Star size={15} fill={acc.isFavorite ? 'currentColor' : 'none'} />
                        </button>
                        <button
                          type="button"
                          onClick={() => void handleMove(idx, -1)}
                          disabled={idx === 0 || sortBy !== 'order'}
                          aria-label={`Đưa ${acc.displayName} lên`}
                          className="rounded-lg p-1.5 text-[var(--muted)] hover:bg-[var(--surface-subtle)] disabled:opacity-40"
                        >
                          <ArrowUp size={15} />
                        </button>
                        <button
                          type="button"
                          onClick={() => void handleMove(idx, 1)}
                          disabled={idx === filtered.length - 1 || sortBy !== 'order'}
                          aria-label={`Đưa ${acc.displayName} xuống`}
                          className="rounded-lg p-1.5 text-[var(--muted)] hover:bg-[var(--surface-subtle)] disabled:opacity-40"
                        >
                          <ArrowDown size={15} />
                        </button>
                        <button
                          type="button"
                          onClick={() => void handleRequestRefresh(acc)}
                          aria-label={`Làm mới ${acc.displayName}`}
                          className="rounded-lg p-1.5 text-[var(--muted)] hover:bg-[var(--surface-subtle)]"
                        >
                          <RefreshCw size={15} />
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setEditingAccount(acc);
                            setModalOpen(true);
                          }}
                          aria-label={`Sửa ${acc.displayName}`}
                          className="rounded-lg p-1.5 text-[var(--muted)] hover:bg-[var(--surface-subtle)]"
                        >
                          <Edit3 size={15} />
                        </button>
                        <button
                          type="button"
                          onClick={() => setManualTarget(acc)}
                          className="rounded-lg border border-[var(--border)] px-2 py-1 text-[11px] font-medium text-[var(--text-secondary)] hover:border-[var(--border-strong)]"
                        >
                          Thủ công
                        </button>
                        <button
                          type="button"
                          onClick={() => void handleDelete(acc)}
                          aria-label={`Xóa ${acc.displayName}`}
                          className="rounded-lg p-1.5 text-[var(--danger)] hover:bg-[var(--danger-soft)]"
                        >
                          <Trash2 size={15} />
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          {/* Mobile compact list */}
          <div className="space-y-3 lg:hidden">
            {filtered.map((acc) => (
              <div key={acc.id} className="ac-panel space-y-3 p-3.5">
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <Link
                      to={`/accounts/${encodeURIComponent(acc.id)}`}
                      className="flex items-center gap-2 font-semibold text-[var(--text)] no-underline"
                    >
                      <span
                        className="h-3 w-3 shrink-0 rounded-full"
                        style={{ backgroundColor: acc.color }}
                      />
                      <span className="truncate">{acc.displayName}</span>
                    </Link>
                    <div className="mt-0.5 text-xs text-[var(--muted)]">
                      {PLAN_LABELS[acc.planTier]} · {STATUS_LABELS[acc.connectionStatus]}
                      {acc.isStale ? ' · Dữ liệu cũ' : ''}
                    </div>
                  </div>
                  <div className="flex items-center gap-1">
                    <button
                      type="button"
                      onClick={() => {
                        setEditingAccount(acc);
                        setModalOpen(true);
                      }}
                      aria-label={`Sửa ${acc.displayName}`}
                      className="touch-target inline-flex items-center justify-center rounded-lg text-[var(--muted)]"
                    >
                      <Edit3 size={16} />
                    </button>
                    <button
                      type="button"
                      onClick={() => void handleDelete(acc)}
                      aria-label={`Xóa ${acc.displayName}`}
                      className="touch-target inline-flex items-center justify-center rounded-lg text-[var(--danger)]"
                    >
                      <Trash2 size={16} />
                    </button>
                  </div>
                </div>

                <div className="space-y-2">
                  {acc.quotaGroups.map((g) => (
                    <QuotaBar key={g.id} group={g} timezone={timezone} compact />
                  ))}
                </div>
              </div>
            ))}
          </div>
        </>
      )}

      {showDeleted ? (
        <section className="ac-panel space-y-3 p-4">
          <h2 className="text-sm font-semibold">Tài khoản đã xóa ({deletedAccounts.length})</h2>
          {deletedAccounts.length === 0 ? (
            <p className="text-xs text-[var(--muted)]">Không có tài khoản nào đang nằm trong thùng rác.</p>
          ) : (
            <ul className="divide-y divide-[var(--border)] text-xs">
              {deletedAccounts.map((acc) => (
                <li key={acc.id} className="flex flex-wrap items-center justify-between gap-2 py-2.5">
                  <div>
                    <span className="font-semibold text-[var(--text)]">{acc.displayName}</span>
                    <span className="ml-2 text-[var(--muted)]">{acc.accountGroup}</span>
                  </div>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      className="ac-btn-secondary min-h-[34px] px-3 text-xs"
                      onClick={() => void handleRestore(acc)}
                    >
                      Khôi phục
                    </button>
                    <button
                      type="button"
                      className="ac-btn-secondary min-h-[34px] px-3 text-xs text-[var(--danger)]"
                      onClick={() => void handlePermanentPurge(acc)}
                    >
                      Xóa vĩnh viễn
                    </button>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </section>
      ) : null}

      <AccountFormModal
        open={modalOpen}
        account={editingAccount}
        onClose={() => setModalOpen(false)}
        onSaved={refreshData}
      />

      {manualTarget ? (
        <ManualQuotaModal
          open={Boolean(manualTarget)}
          accountId={manualTarget.id}
          accountName={manualTarget.displayName}
          onClose={() => setManualTarget(null)}
          onSaved={refreshData}
        />
      ) : null}
    </div>
  );
}

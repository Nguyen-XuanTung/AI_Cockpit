import type { AiAccount } from '@shared/domain/types';
import { Link } from 'react-router-dom';
import { Link2, RefreshCw, Unlink } from 'lucide-react';
import { formatVietnamDateTime } from '@shared/domain/quotaTime';
import {
  CONNECTION_STATUS_LABELS,
  getAccountInitials,
  getConnectionToneClass,
  PLAN_LABELS,
  PLAN_SOURCE_LABELS,
} from '../lib/accountLabels';
import { QuotaBar } from './QuotaBar';

export interface AccountCardProps {
  account: AiAccount;
  timezone?: string;
  compact?: boolean;
  onRefresh?: (account: AiAccount) => void | Promise<void>;
  onReconnect?: (account: AiAccount) => void;
  onDelete?: (account: AiAccount) => void | Promise<void>;
  busyAction?: boolean;
}

export function AccountCard({
  account,
  timezone = 'Asia/Ho_Chi_Minh',
  compact = false,
  onRefresh,
  onReconnect,
  onDelete,
  busyAction = false,
}: AccountCardProps) {
  const antigravityQuotas = account.quotaGroups.filter(
    (g) => g.quotaCategory === 'antigravity_quota',
  );
  const creditQuotas = account.quotaGroups.filter(
    (g) => g.quotaCategory === 'google_ai_credits',
  );
  const hasSafeAvatar = Boolean(
    account.avatarUrl && account.avatarUrl.toLowerCase().startsWith('https://'),
  );
  const lastSyncTimestamp = account.lastLiveDataAt ?? account.lastSyncedAt;

  return (
    <article className="ac-panel flex flex-col justify-between gap-3 p-4">
      <div className="space-y-3">
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-center gap-2.5 min-w-0">
            {hasSafeAvatar ? (
              <img
                src={account.avatarUrl!}
                alt={account.displayName}
                referrerPolicy="no-referrer"
                className="h-9 w-9 shrink-0 rounded-full border border-[var(--border)] object-cover"
              />
            ) : (
              <span
                className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-xs font-bold text-white"
                style={{ backgroundColor: account.color || '#315c49' }}
                aria-hidden="true"
              >
                {getAccountInitials(account.displayName, account.email)}
              </span>
            )}

            <div className="min-w-0">
              <Link
                to={`/accounts/${encodeURIComponent(account.id)}`}
                className="block truncate font-semibold text-[var(--text)] no-underline hover:underline"
              >
                {account.displayName}
              </Link>
              <div className="truncate text-xs text-[var(--muted)]">
                {account.email ?? 'Ẩn email trên đám mây'}
              </div>
            </div>
          </div>

          <div className="shrink-0 text-right">
            <div className="text-xs font-semibold text-[var(--text)]">
              {PLAN_LABELS[account.planTier] ?? account.planTier}
            </div>
            <div className="text-[11px] text-[var(--muted)]">
              {PLAN_SOURCE_LABELS[account.planSource] ?? account.planSource}
            </div>
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
          <span className={getConnectionToneClass(account.connectionStatus, account.isStale)}>
            {CONNECTION_STATUS_LABELS[account.connectionStatus] ?? account.connectionStatus}
            {account.isStale && account.connectionStatus !== 'stale' ? ' (Dữ liệu cũ)' : ''}
          </span>
          <span className="tabular-nums text-[11px] text-[var(--muted)]">
            {lastSyncTimestamp
              ? `Đồng bộ: ${formatVietnamDateTime(lastSyncTimestamp, timezone)}`
              : 'Chưa đồng bộ'}
          </span>
        </div>

        {account.connectionStatus === 'switched_away' ? (
          <p className="rounded-lg border border-[var(--border)] bg-[var(--surface-subtle)] px-2.5 py-1.5 text-[11px] text-[var(--text-secondary)]">
            Đang giữ dữ liệu hạn mức gần nhất. Nhấn Kết nối lại khi muốn đồng bộ mới cho Gmail này.
          </p>
        ) : account.lastErrorMessage ? (
          <p className="rounded-lg border border-[var(--danger)] bg-[var(--danger-soft)] px-2.5 py-1.5 text-[11px] text-[var(--danger)]">
            {account.lastErrorMessage}
          </p>
        ) : null}

        <div className="space-y-2">
          {antigravityQuotas.length === 0 ? (
            <div className="text-xs text-[var(--muted)]">Chưa có dữ liệu hạn mức Antigravity</div>
          ) : (
            (compact ? antigravityQuotas.slice(0, 3) : antigravityQuotas).map((g) => (
              <div key={g.id} className="space-y-1">
                <QuotaBar group={g} timezone={timezone} compact={compact} />
                {!compact && g.modelNames.length > 0 ? (
                  <div className="px-0.5 text-[11px] text-[var(--muted)]">
                    Nhóm mô hình: {g.modelNames.join(', ')}
                  </div>
                ) : null}
              </div>
            ))
          )}
        </div>

        {creditQuotas.length > 0 ? (
          <div className="space-y-1.5 border-t border-[var(--border)] pt-2">
            {creditQuotas.map((g) => (
              <QuotaBar key={g.id} group={g} timezone={timezone} />
            ))}
          </div>
        ) : null}
      </div>

      {onRefresh || onReconnect || onDelete ? (
        <div className="flex flex-wrap items-center gap-1.5 border-t border-[var(--border)] pt-2.5">
          {onRefresh ? (
            <button
              type="button"
              className="ac-btn-secondary min-h-[36px] px-2.5 text-xs"
              onClick={() => void onRefresh(account)}
              disabled={busyAction}
              aria-label={`Làm mới ${account.displayName}`}
            >
              <RefreshCw size={13} />
              <span>Làm mới</span>
            </button>
          ) : null}
          {onReconnect ? (
            <button
              type="button"
              className="ac-btn-secondary min-h-[36px] px-2.5 text-xs"
              onClick={() => onReconnect(account)}
              disabled={busyAction}
              aria-label={`Kết nối lại ${account.displayName}`}
            >
              <Link2 size={13} />
              <span>Kết nối lại</span>
            </button>
          ) : null}
          {onDelete ? (
            <button
              type="button"
              className="ac-btn-secondary min-h-[36px] px-2.5 text-xs text-[var(--danger)] ml-auto"
              onClick={() => void onDelete(account)}
              disabled={busyAction}
              aria-label={`Xóa ${account.displayName}`}
            >
              <Unlink size={13} />
              <span>Xóa liên kết</span>
            </button>
          ) : null}
        </div>
      ) : null}
    </article>
  );
}

import type { ConnectionStatus, PlanSource, PlanTier } from '@shared/domain/types';

export const COMPANION_DOWNLOAD_URL = 'https://github.com/Nguyen-XuanTung/AI_Cockpit/releases/latest';

export const PLAN_LABELS: Record<PlanTier, string> = {
  ultra: 'Ultra',
  pro: 'Pro',
  paid: 'Trả phí',
  free: 'Free',
  unknown: 'Chưa rõ',
};

export const PLAN_SOURCE_LABELS: Record<PlanSource, string> = {
  provider_verified: 'Xác minh từ Google ACP',
  inferred: 'Từ CLI',
  user_declared: 'Tự khai báo',
  unknown: 'Chưa rõ nguồn',
};

export const CONNECTION_STATUS_LABELS: Record<ConnectionStatus, string> = {
  connected: 'Đang kết nối',
  stale: 'Dữ liệu cũ',
  switched_away: 'Đã chuyển tài khoản CLI',
  unlinked_cli: 'Chưa liên kết CLI',
  needs_reauth: 'Cần kết nối lại',
  error: 'Lỗi đồng bộ',
  offline: 'Ngoại tuyến',
  disconnected: 'Đã ngắt kết nối',
  manual_only: 'Thủ công',
  pending: 'Chờ đồng bộ',
};

export function getConnectionToneClass(status: ConnectionStatus, isStale?: boolean): string {
  if (status === 'needs_reauth' || status === 'error') {
    return 'text-[var(--danger)] font-semibold';
  }
  if (status === 'switched_away' || status === 'stale' || status === 'unlinked_cli' || isStale) {
    return 'text-[var(--warning)] font-medium';
  }
  if (status === 'connected') {
    return 'text-[var(--primary)] font-medium';
  }
  return 'text-[var(--text-secondary)]';
}

export function getAccountInitials(displayName: string, email?: string | null): string {
  const source = (displayName || email || 'AI').trim();
  const parts = source.split(/\s+/).filter(Boolean);
  if (parts.length >= 2) {
    return `${parts[0]!.charAt(0)}${parts[parts.length - 1]!.charAt(0)}`.toUpperCase();
  }
  return source.slice(0, 2).toUpperCase();
}

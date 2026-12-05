import type { AiAccount, PlanTier } from '@shared/domain/types';
import React, { useState } from 'react';
import { X } from 'lucide-react';
import { ApiError, apiFetch } from '../lib/apiClient';

const PRESET_COLORS = ['#315c49', '#3b5768', '#8e4b3a', '#6e5a3e', '#1d4ed8', '#4e6b52'];
const PRESET_ICONS = ['Cpu', 'Sparkles', 'Terminal', 'Layers', 'ShieldCheck', 'Briefcase'];

export function AccountFormModal({
  open,
  account,
  onClose,
  onSaved,
}: {
  open: boolean;
  account: AiAccount | null;
  onClose: () => void;
  onSaved: () => Promise<void>;
}) {
  const [displayName, setDisplayName] = useState(account?.displayName ?? '');
  const [email, setEmail] = useState(account?.email ?? '');
  const [shareEmailToCloud, setShareEmailToCloud] = useState(account?.shareEmailToCloud ?? false);
  const [planTier, setPlanTier] = useState<PlanTier>(account?.planTier ?? 'unknown');
  const [accountGroup, setAccountGroup] = useState(account?.accountGroup ?? 'Cá nhân');
  const [tagsText, setTagsText] = useState(account?.tags.join(', ') ?? '');
  const [notes, setNotes] = useState(account?.notes ?? '');
  const [avatarIcon, setAvatarIcon] = useState(account?.avatarIcon ?? 'Cpu');
  const [color, setColor] = useState(account?.color ?? '#315c49');
  const [isFavorite, setIsFavorite] = useState(account?.isFavorite ?? false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (!open) return null;

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setSaving(true);
    try {
      const tags = tagsText
        .split(',')
        .map((t) => t.trim())
        .filter(Boolean);
      const payload = {
        displayName: displayName.trim(),
        email: shareEmailToCloud && email.trim() ? email.trim() : null,
        shareEmailToCloud,
        planTier,
        accountGroup: accountGroup.trim() || 'Cá nhân',
        tags,
        notes: notes.trim(),
        avatarIcon,
        color,
        isFavorite,
      };
      if (account) {
        await apiFetch(`/api/v1/accounts/${encodeURIComponent(account.id)}`, {
          method: 'PATCH',
          json: payload,
        });
      } else {
        await apiFetch('/api/v1/accounts', {
          method: 'POST',
          json: payload,
        });
      }
      await onSaved();
      onClose();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Không thể lưu tài khoản');
    } finally {
      setSaving(false);
    }
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4"
      role="dialog"
      aria-modal="true"
      aria-label={account ? 'Chỉnh sửa tài khoản' : 'Thêm tài khoản Google'}
    >
      <div className="ac-panel w-full max-w-lg max-h-[90dvh] overflow-y-auto p-5">
        <div className="flex items-center justify-between gap-2 border-b border-[var(--border)] pb-3">
          <h2 className="text-base font-semibold">
            {account ? 'Chỉnh sửa tài khoản' : 'Thêm tài khoản Google'}
          </h2>
          <button
            type="button"
            className="touch-target inline-flex items-center justify-center rounded-lg text-[var(--muted)] hover:bg-[var(--surface-subtle)]"
            onClick={onClose}
            aria-label="Đóng"
          >
            <X size={18} />
          </button>
        </div>

        <form onSubmit={(e) => void handleSubmit(e)} className="mt-4 space-y-3.5">
          <div className="ac-subtle p-3 text-xs text-[var(--text-secondary)]">
            AI Cockpit không yêu cầu mật khẩu Google hay quyền đọc Gmail/Drive. Sau khi lưu nhãn tài khoản, hãy mở Windows Companion để nhấn Đăng nhập Google chính thức cho tài khoản tương ứng.
          </div>

          <label className="block text-xs font-medium text-[var(--muted)]">
            Tên hiển thị
            <input
              type="text"
              required
              value={displayName}
              onChange={(e) => setDisplayName(e.target.value)}
              placeholder="Ví dụ: Ultra Công việc"
              className="ac-input mt-1"
            />
          </label>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <label className="block text-xs font-medium text-[var(--muted)]">
              Loại gói Google AI
              <select
                value={planTier}
                onChange={(e) => setPlanTier(e.target.value as PlanTier)}
                className="ac-input mt-1"
              >
                <option value="unknown">Chưa xác định</option>
                <option value="free">Free</option>
                <option value="paid">Trả phí (chưa rõ Pro/Ultra)</option>
                <option value="pro">Google AI Pro</option>
                <option value="ultra">Google AI Ultra</option>
              </select>
            </label>

            <label className="block text-xs font-medium text-[var(--muted)]">
              Nhóm tài khoản
              <input
                type="text"
                value={accountGroup}
                onChange={(e) => setAccountGroup(e.target.value)}
                placeholder="Cá nhân, Nghiên cứu, Dự phòng..."
                className="ac-input mt-1"
              />
            </label>
          </div>

          <div className="space-y-2">
            <label className="flex items-center gap-2 text-xs font-medium text-[var(--text)]">
              <input
                type="checkbox"
                checked={shareEmailToCloud}
                onChange={(e) => setShareEmailToCloud(e.target.checked)}
                className="h-4 w-4 accent-[var(--primary)]"
              />
              <span>Hiển thị địa chỉ email lên bảng điều khiển đám mây</span>
            </label>
            {shareEmailToCloud ? (
              <input
                type="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="ten-tai-khoan@example.com"
                className="ac-input"
              />
            ) : null}
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div>
              <div className="text-xs font-medium text-[var(--muted)]">Biểu tượng</div>
              <div className="mt-1.5 flex flex-wrap gap-1.5">
                {PRESET_ICONS.map((ic) => (
                  <button
                    key={ic}
                    type="button"
                    onClick={() => setAvatarIcon(ic)}
                    className={`rounded-lg border px-2.5 py-1.5 text-xs ${
                      avatarIcon === ic
                        ? 'border-[var(--primary)] bg-[var(--primary-soft)] text-[var(--primary)] font-semibold'
                        : 'border-[var(--border)] text-[var(--text-secondary)]'
                    }`}
                  >
                    {ic}
                  </button>
                ))}
              </div>
            </div>

            <div>
              <div className="text-xs font-medium text-[var(--muted)]">Màu nhận diện</div>
              <div className="mt-1.5 flex flex-wrap gap-2">
                {PRESET_COLORS.map((hex) => (
                  <button
                    key={hex}
                    type="button"
                    onClick={() => setColor(hex)}
                    aria-label={`Chọn màu ${hex}`}
                    className={`h-8 w-8 rounded-full border-2 ${
                      color === hex ? 'border-[var(--text)] scale-105' : 'border-transparent'
                    }`}
                    style={{ backgroundColor: hex }}
                  />
                ))}
              </div>
            </div>
          </div>

          <label className="block text-xs font-medium text-[var(--muted)]">
            Thẻ (phân cách bằng dấu phẩy)
            <input
              type="text"
              value={tagsText}
              onChange={(e) => setTagsText(e.target.value)}
              placeholder="coding, chinh, du-phong"
              className="ac-input mt-1"
            />
          </label>

          <label className="block text-xs font-medium text-[var(--muted)]">
            Ghi chú
            <textarea
              rows={2}
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder="Mục đích sử dụng hoặc lưu ý riêng"
              className="ac-input mt-1"
            />
          </label>

          <label className="flex items-center gap-2 text-xs font-medium text-[var(--text)]">
            <input
              type="checkbox"
              checked={isFavorite}
              onChange={(e) => setIsFavorite(e.target.checked)}
              className="h-4 w-4 accent-[var(--primary)]"
            />
            <span>Ghim tài khoản lên đầu danh sách</span>
          </label>

          {error ? (
            <p className="text-xs font-medium text-[var(--danger)]" role="alert">
              {error}
            </p>
          ) : null}

          <div className="flex justify-end gap-2 pt-2">
            <button type="button" className="ac-btn-secondary" onClick={onClose}>
              Hủy
            </button>
            <button type="submit" className="ac-btn-primary" disabled={saving}>
              {saving ? 'Đang lưu...' : account ? 'Lưu thay đổi' : 'Tạo tài khoản'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}

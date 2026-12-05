import React, { useState } from 'react';
import { X } from 'lucide-react';
import { ApiError, apiFetch } from '../lib/apiClient';

export function ManualQuotaModal({
  open,
  accountId,
  accountName,
  onClose,
  onSaved,
}: {
  open: boolean;
  accountId: string;
  accountName: string;
  onClose: () => void;
  onSaved: () => Promise<void>;
}) {
  const [quotaCategory, setQuotaCategory] = useState<'gemini_web' | 'antigravity_quota'>('gemini_web');
  const [groupName, setGroupName] = useState('Gemini Web');
  const [remainingPercent, setRemainingPercent] = useState('100');
  const [note, setNote] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (!open) return null;

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setSaving(true);
    setError(null);
    try {
      const pct = Number(remainingPercent);
      if (!Number.isFinite(pct) || pct < 0 || pct > 100) {
        throw new Error('Phần trăm phải nằm trong khoảng 0 đến 100');
      }
      await apiFetch(`/api/v1/accounts/${encodeURIComponent(accountId)}/manual-quota`, {
        method: 'POST',
        json: {
          quotaCategory,
          groupKey: quotaCategory === 'gemini_web' ? 'gemini-web-manual' : 'antigravity-manual',
          groupName: groupName.trim() || 'Ghi nhận thủ công',
          bucketId: 'manual-bucket',
          bucketName: 'Hạn mức ước tính thủ công',
          windowType: quotaCategory === 'gemini_web' ? 'daily' : '5h',
          remainingPercent: pct,
          note: note.trim(),
        },
      });
      await onSaved();
      onClose();
    } catch (err) {
      setError(
        err instanceof ApiError
          ? err.message
          : err instanceof Error
            ? err.message
            : 'Không thể lưu dữ liệu thủ công',
      );
    } finally {
      setSaving(false);
    }
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4"
      role="dialog"
      aria-modal="true"
      aria-label={`Nhập hạn mức thủ công cho ${accountName}`}
    >
      <div className="ac-panel w-full max-w-md p-5">
        <div className="flex items-center justify-between border-b border-[var(--border)] pb-3">
          <h2 className="text-base font-semibold">Cập nhật thủ công: {accountName}</h2>
          <button
            type="button"
            className="touch-target inline-flex items-center justify-center rounded-lg text-[var(--muted)]"
            onClick={onClose}
            aria-label="Đóng"
          >
            <X size={18} />
          </button>
        </div>

        <form onSubmit={(e) => void handleSubmit(e)} className="mt-4 space-y-3">
          <div className="ac-subtle p-3 text-xs text-[var(--text-secondary)]">
            Dữ liệu này luôn được gắn nhãn Thủ công và tách biệt hoàn toàn với dữ liệu trực tiếp từ Antigravity CLI.
          </div>

          <label className="block text-xs font-medium text-[var(--muted)]">
            Loại hạn mức
            <select
              value={quotaCategory}
              onChange={(e) => {
                const v = e.target.value as 'gemini_web' | 'antigravity_quota';
                setQuotaCategory(v);
                setGroupName(v === 'gemini_web' ? 'Gemini Web' : 'Antigravity (Thủ công)');
              }}
              className="ac-input mt-1"
            >
              <option value="gemini_web">Gemini Web (gemini.google.com)</option>
              <option value="antigravity_quota">Antigravity (Ghi chú thủ công)</option>
            </select>
          </label>

          <label className="block text-xs font-medium text-[var(--muted)]">
            Tên nhóm
            <input
              type="text"
              required
              value={groupName}
              onChange={(e) => setGroupName(e.target.value)}
              className="ac-input mt-1"
            />
          </label>

          <label className="block text-xs font-medium text-[var(--muted)]">
            Phần trăm ước tính còn lại (%)
            <input
              type="number"
              min={0}
              max={100}
              step={1}
              required
              value={remainingPercent}
              onChange={(e) => setRemainingPercent(e.target.value)}
              className="ac-input mt-1"
            />
          </label>

          <label className="block text-xs font-medium text-[var(--muted)]">
            Ghi chú
            <input
              type="text"
              value={note}
              onChange={(e) => setNote(e.target.value)}
              placeholder="Ví dụ: Deep Research hôm nay còn nhiều"
              className="ac-input mt-1"
            />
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
              {saving ? 'Đang lưu...' : 'Lưu ghi nhận'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}

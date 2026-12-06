import { useState } from 'react';
import { LogOut } from 'lucide-react';
import { useCockpit } from '../context/CockpitContext';
import { apiFetch } from '../lib/apiClient';

export function SettingsPage() {
  const { settings, setThemePreference, refreshData, logout } = useCockpit();
  const [savedMsg, setSavedMsg] = useState<string | null>(null);

  async function updateSettings(patch: Record<string, unknown>) {
    await apiFetch('/api/v1/settings', { method: 'PATCH', json: patch });
    setSavedMsg('Đã cập nhật cài đặt.');
    await refreshData();
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold tracking-tight">Cài đặt AI Cockpit</h1>
          <p className="text-sm text-[var(--muted)]">
            Tùy chỉnh giao diện, múi giờ hiển thị, chu kỳ đồng bộ và ngưỡng đánh dấu dữ liệu cũ.
          </p>
        </div>
        <button type="button" className="ac-btn-secondary text-[var(--danger)]" onClick={() => void logout()}>
          <LogOut size={16} />
          <span>Đăng xuất</span>
        </button>
      </div>

      {savedMsg ? (
        <div
          role="status"
          className="rounded-xl border border-[var(--primary)] bg-[var(--primary-soft)] px-3.5 py-2 text-xs text-[var(--primary)]"
        >
          {savedMsg}
        </div>
      ) : null}

      {settings ? (
        <section className="ac-panel grid grid-cols-1 gap-4 p-5 sm:grid-cols-2">
          <label className="block text-xs font-medium text-[var(--muted)]">
            Giao diện màu
            <select
              value={settings.theme}
              onChange={(e) => void setThemePreference(e.target.value as 'light' | 'dark' | 'system')}
              className="ac-input mt-1"
            >
              <option value="system">Theo hệ thống</option>
              <option value="light">Sáng (Light)</option>
              <option value="dark">Tối (Dark)</option>
            </select>
          </label>

          <label className="block text-xs font-medium text-[var(--muted)]">
            Múi giờ hiển thị
            <select
              value={settings.timezone}
              onChange={(e) => void updateSettings({ timezone: e.target.value })}
              className="ac-input mt-1"
            >
              <option value="Asia/Ho_Chi_Minh">Asia/Ho_Chi_Minh (GMT+7)</option>
              <option value="UTC">UTC</option>
            </select>
          </label>

          <label className="block text-xs font-medium text-[var(--muted)]">
            Chu kỳ đồng bộ mặc định (phút)
            <select
              value={settings.defaultPollIntervalSeconds}
              onChange={(e) =>
                void updateSettings({ defaultPollIntervalSeconds: Number(e.target.value) })
              }
              className="ac-input mt-1"
            >
              <option value={300}>5 phút</option>
              <option value={600}>10 phút</option>
              <option value={900}>15 phút (Khuyến nghị)</option>
              <option value={1800}>30 phút</option>
            </select>
          </label>

          <label className="block text-xs font-medium text-[var(--muted)]">
            Ngưỡng đánh dấu dữ liệu cũ (phút)
            <select
              value={settings.staleThresholdMinutes}
              onChange={(e) => void updateSettings({ staleThresholdMinutes: Number(e.target.value) })}
              className="ac-input mt-1"
            >
              <option value={30}>30 phút</option>
              <option value={45}>45 phút</option>
              <option value={90}>90 phút</option>
              <option value={180}>3 giờ</option>
            </select>
          </label>

          <label className="flex items-center gap-2 text-sm sm:col-span-2">
            <input
              type="checkbox"
              checked={settings.globalNotificationsEnabled}
              onChange={(e) =>
                void updateSettings({ globalNotificationsEnabled: e.target.checked })
              }
              className="h-4 w-4 accent-[var(--primary)]"
            />
            <span>Cho phép gửi cảnh báo sang LifeHub Web Push khi hạn mức xuống thấp hoặc cần đăng nhập lại</span>
          </label>
        </section>
      ) : null}
    </div>
  );
}

import { useEffect, useState } from 'react';
import { KeyRound, LogOut, Smartphone, Trash2 } from 'lucide-react';
import { formatVietnamDateTime } from '@shared/domain/quotaTime';
import { useCockpit } from '../context/CockpitContext';
import { apiFetch } from '../lib/apiClient';

interface SessionRow {
  id: string;
  deviceLabel: string;
  lastSeenAt: string;
  createdAt: string;
  isCurrent: boolean;
}

export function SettingsPage() {
  const { settings, setThemePreference, refreshData, logout } = useCockpit();
  const [sessions, setSessions] = useState<SessionRow[]>([]);
  const [pairCode, setPairCode] = useState<{ code: string; expiresAt: string } | null>(null);
  const [savedMsg, setSavedMsg] = useState<string | null>(null);

  async function loadSessions() {
    try {
      const res = await apiFetch<{ sessions: SessionRow[] }>('/api/v1/auth/sessions');
      setSessions(res.sessions);
    } catch {
      // Ignore
    }
  }

  useEffect(() => {
    let active = true;
    void apiFetch<{ sessions: SessionRow[] }>('/api/v1/auth/sessions')
      .then((res) => {
        if (active) setSessions(res.sessions);
      })
      .catch(() => undefined);
    return () => {
      active = false;
    };
  }, []);

  async function updateSettings(patch: Record<string, unknown>) {
    await apiFetch('/api/v1/settings', { method: 'PATCH', json: patch });
    setSavedMsg('Đã cập nhật cài đặt.');
    await refreshData();
  }

  async function handleCreateMobilePairCode() {
    const res = await apiFetch<{ code: string; expiresAt: string }>('/api/v1/auth/pair/create', {
      method: 'POST',
      json: {},
    });
    setPairCode(res);
  }

  async function handleRevokeSession(id: string) {
    await apiFetch(`/api/v1/auth/sessions/${encodeURIComponent(id)}`, { method: 'DELETE' });
    await loadSessions();
  }

  const timezone = settings?.timezone ?? 'Asia/Ho_Chi_Minh';

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold tracking-tight">Cài đặt AI Cockpit</h1>
          <p className="text-sm text-[var(--muted)]">
            Tùy chỉnh giao diện, chu kỳ đồng bộ, ngưỡng đánh dấu dữ liệu cũ và phiên thiết bị.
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

      <section className="ac-panel space-y-4 p-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-base font-semibold">Phiên đăng nhập &amp; Liên kết iPhone / Android</h2>
            <p className="text-xs text-[var(--muted)]">
              Phiên đăng nhập duy trì 30 ngày để bạn không phải đăng nhập lại mỗi lần mở ứng dụng.
            </p>
          </div>
          <button
            type="button"
            className="ac-btn-primary"
            onClick={() => void handleCreateMobilePairCode()}
          >
            <KeyRound size={15} />
            <span>Tạo mã liên kết di động</span>
          </button>
        </div>

        {pairCode ? (
          <div className="rounded-xl border border-[var(--primary)] bg-[var(--primary-soft)] p-3 text-center">
            <div className="font-mono text-xl font-bold tracking-widest">{pairCode.code}</div>
            <div className="text-xs text-[var(--muted)]">
              Hiệu lực đến {formatVietnamDateTime(pairCode.expiresAt, timezone)}
            </div>
          </div>
        ) : null}

        <ul className="divide-y divide-[var(--border)]">
          {sessions.map((s) => (
            <li key={s.id} className="flex items-center justify-between gap-3 py-2.5 text-sm">
              <div className="flex items-center gap-2">
                <Smartphone size={15} className="text-[var(--muted)]" />
                <div>
                  <div className="font-medium">
                    {s.deviceLabel} {s.isCurrent ? '(Phiên hiện tại)' : ''}
                  </div>
                  <div className="text-xs text-[var(--muted)] tabular-nums">
                    Tạo lúc: {formatVietnamDateTime(s.createdAt, timezone)}
                  </div>
                </div>
              </div>
              {!s.isCurrent ? (
                <button
                  type="button"
                  className="ac-btn-secondary min-h-[34px] px-2.5 text-xs text-[var(--danger)]"
                  onClick={() => void handleRevokeSession(s.id)}
                >
                  <Trash2 size={14} />
                  <span>Thu hồi</span>
                </button>
              ) : null}
            </li>
          ))}
        </ul>
      </section>
    </div>
  );
}

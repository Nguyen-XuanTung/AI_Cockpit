import React from 'react';
import { NavLink, useLocation } from 'react-router-dom';
import {
  Clock,
  Columns3,
  Gauge,
  Link2,
  Moon,
  RefreshCw,
  Settings,
  Sun,
  Users,
} from 'lucide-react';
import { useCockpit } from '../context/CockpitContext';

const NAV_ITEMS = [
  { to: '/', label: 'Tổng quan', icon: Gauge },
  { to: '/accounts', label: 'Tài khoản', icon: Users },
  { to: '/compare', label: 'So sánh', icon: Columns3 },
  { to: '/history', label: 'Lịch sử', icon: Clock },
  { to: '/connections', label: 'Kết nối', icon: Link2 },
  { to: '/settings', label: 'Cài đặt', icon: Settings },
];

export function AppShell({ children }: { children: React.ReactNode }) {
  const location = useLocation();
  const { overview, loading, isDark, settings, refreshData, setThemePreference } = useCockpit();

  const currentItem = NAV_ITEMS.find((i) =>
    i.to === '/' ? location.pathname === '/' : location.pathname.startsWith(i.to),
  );
  const title = currentItem?.label ?? 'Chi tiết tài khoản';

  return (
    <div className="flex min-h-[100dvh] bg-[var(--bg)] text-[var(--text)]">
      <aside className="hidden lg:flex lg:w-64 lg:shrink-0 lg:flex-col lg:border-r lg:border-[var(--border)] lg:bg-[var(--surface)]">
        <div className="flex items-center gap-3 border-b border-[var(--border)] px-5 py-4">
          <img src="/icons/logo.svg" alt="" width={30} height={30} className="rounded-lg" />
          <div>
            <div className="text-base font-bold tracking-tight">AI Cockpit</div>
            <div className="text-xs text-[var(--muted)]">Theo dõi hạn mức Google AI</div>
          </div>
        </div>

        <nav className="flex-1 space-y-1 px-3 py-3" aria-label="Điều hướng chính">
          {NAV_ITEMS.map((item) => {
            const Icon = item.icon;
            return (
              <NavLink
                key={item.to}
                to={item.to}
                end={item.to === '/'}
                className={({ isActive }) =>
                  `flex min-h-[42px] items-center gap-3 rounded-xl px-3.5 text-sm font-medium transition-colors ${
                    isActive
                      ? 'bg-[var(--primary-soft)] text-[var(--primary)]'
                      : 'text-[var(--text-secondary)] hover:bg-[var(--surface-subtle)] hover:text-[var(--text)]'
                  }`
                }
              >
                <Icon size={17} aria-hidden="true" />
                <span>{item.label}</span>
              </NavLink>
            );
          })}
        </nav>

        <div className="space-y-2.5 border-t border-[var(--border)] p-4">
          <div className="flex items-center justify-between text-xs text-[var(--muted)]">
            <span className="inline-flex items-center gap-1.5">
              <span
                className={`h-2 w-2 rounded-full ${
                  overview?.companionOnline ? 'bg-[var(--success)]' : 'bg-[var(--warning)]'
                }`}
              />
              <span>{overview?.companionOnline ? 'Companion trực tuyến' : 'Chế độ bộ đệm'}</span>
            </span>
            <span className="tabular-nums">{overview?.totalAccounts ?? 0} TK</span>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              className="ac-btn-secondary flex-1 justify-center"
              onClick={() => void setThemePreference(isDark ? 'light' : 'dark')}
              aria-label={isDark ? 'Chuyển giao diện sáng' : 'Chuyển giao diện tối'}
            >
              {isDark ? <Sun size={16} /> : <Moon size={16} />}
              <span>{isDark ? 'Sáng' : 'Tối'}</span>
            </button>
            <button
              type="button"
              className="ac-btn-secondary touch-target px-3"
              onClick={() => void refreshData()}
              disabled={loading}
              aria-label="Làm mới dữ liệu"
            >
              <RefreshCw size={16} className={loading ? 'animate-spin' : ''} />
            </button>
          </div>
        </div>
      </aside>

      <div className="flex min-w-0 flex-1 flex-col">
        <header
          className="sticky top-0 z-30 flex items-center justify-between border-b border-[var(--border)] bg-[var(--surface)]/95 px-4 py-2.5 lg:hidden"
          style={{ paddingTop: 'calc(10px + var(--safe-top))' }}
        >
          <div className="flex items-center gap-2.5">
            <img src="/icons/logo.svg" alt="" width={24} height={24} className="rounded-md" />
            <span className="text-base font-semibold tracking-tight">{title}</span>
          </div>
          <div className="flex items-center gap-1">
            <button
              type="button"
              className="touch-target inline-flex items-center justify-center rounded-lg text-[var(--text-secondary)]"
              onClick={() => void setThemePreference(isDark ? 'light' : 'dark')}
              aria-label={isDark ? 'Chuyển giao diện sáng' : 'Chuyển giao diện tối'}
            >
              {isDark ? <Sun size={18} /> : <Moon size={18} />}
            </button>
            <button
              type="button"
              className="touch-target inline-flex items-center justify-center rounded-lg text-[var(--text-secondary)]"
              onClick={() => void refreshData()}
              disabled={loading}
              aria-label="Làm mới dữ liệu"
            >
              <RefreshCw size={18} className={loading ? 'animate-spin' : ''} />
            </button>
          </div>
        </header>

        {overview && !overview.companionOnline && overview.totalAccounts > 0 ? (
          <div
            className="border-b border-[var(--border)] bg-[var(--warning-soft)] px-4 py-2 text-xs text-[var(--warning)]"
            role="status"
          >
            Windows Companion đang ngoại tuyến hoặc chưa đồng bộ gần đây. Số liệu hiển thị là dữ liệu đệm gần nhất
            {overview.lastSyncedAt
              ? ` (cập nhật lúc ${new Date(overview.lastSyncedAt).toLocaleString('vi-VN', {
                  timeZone: settings?.timezone ?? 'Asia/Ho_Chi_Minh',
                })})`
              : ''}
            .
          </div>
        ) : null}

        <main
          className="mx-auto w-full max-w-6xl flex-1 px-4 py-4 pb-24 sm:px-6 lg:py-6 lg:pb-8"
          style={{ paddingBottom: 'calc(84px + var(--safe-bottom))' }}
        >
          {children}
        </main>

        <nav
          className="fixed inset-x-0 bottom-0 z-30 border-t border-[var(--border)] bg-[var(--surface)]/95 lg:hidden"
          style={{ paddingBottom: 'var(--safe-bottom)' }}
          aria-label="Điều hướng di động"
        >
          <div className="grid grid-cols-5">
            {NAV_ITEMS.slice(0, 5).map((item) => {
              const Icon = item.icon;
              return (
                <NavLink
                  key={item.to}
                  to={item.to}
                  end={item.to === '/'}
                  className={({ isActive }) =>
                    `flex min-h-[54px] flex-col items-center justify-center gap-0.5 text-[11px] font-medium ${
                      isActive ? 'text-[var(--primary)]' : 'text-[var(--muted)]'
                    }`
                  }
                >
                  <Icon size={19} aria-hidden="true" />
                  <span>{item.label}</span>
                </NavLink>
              );
            })}
          </div>
        </nav>
      </div>
    </div>
  );
}

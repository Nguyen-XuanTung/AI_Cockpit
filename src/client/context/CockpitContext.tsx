import type {
  AiAccount,
  AlertEvent,
  OverviewSummary,
  OwnerSettings,
  SyncDevice,
  SyncLogEntry,
} from '@shared/domain/types';
import React, { createContext, useCallback, useContext, useEffect, useState } from 'react';
import { apiFetch } from '../lib/apiClient';

interface CockpitContextValue {
  loading: boolean;
  overview: OverviewSummary | null;
  accounts: AiAccount[];
  devices: SyncDevice[];
  deviceLogs: SyncLogEntry[];
  recentAlerts: AlertEvent[];
  settings: OwnerSettings | null;
  isDark: boolean;
  refreshData: () => Promise<void>;
  setThemePreference: (theme: OwnerSettings['theme']) => Promise<void>;
}

const CockpitContext = createContext<CockpitContextValue | null>(null);

function resolveDark(theme: OwnerSettings['theme']): boolean {
  const prefersDark =
    typeof window !== 'undefined' && window.matchMedia('(prefers-color-scheme: dark)').matches;
  return theme === 'dark' || (theme === 'system' && prefersDark);
}

function applyTheme(theme: OwnerSettings['theme']): boolean {
  const dark = resolveDark(theme);
  if (typeof document !== 'undefined') {
    document.documentElement.classList.toggle('dark', dark);
    try {
      localStorage.setItem('ac_theme', theme);
    } catch {
      // Ignore storage restrictions
    }
  }
  return dark;
}

const initialTheme = (() => {
  try {
    const saved = localStorage.getItem('ac_theme');
    if (saved === 'light' || saved === 'dark' || saved === 'system') return saved;
  } catch {
    // Ignore
  }
  return null;
})();
if (initialTheme) {
  applyTheme(initialTheme);
}

export function CockpitProvider({ children }: { children: React.ReactNode }) {
  const [loading, setLoading] = useState(true);
  const [overview, setOverview] = useState<OverviewSummary | null>(null);
  const [accounts, setAccounts] = useState<AiAccount[]>([]);
  const [devices, setDevices] = useState<SyncDevice[]>([]);
  const [deviceLogs, setDeviceLogs] = useState<SyncLogEntry[]>([]);
  const [recentAlerts, setRecentAlerts] = useState<AlertEvent[]>([]);
  const [settings, setSettings] = useState<OwnerSettings | null>(null);
  const [isDark, setIsDark] = useState(() =>
    typeof document !== 'undefined' ? document.documentElement.classList.contains('dark') : false,
  );

  const refreshData = useCallback(async () => {
    setLoading(true);
    try {
      const [overviewRes, accountsRes, devicesRes] = await Promise.all([
        apiFetch<{
          overview: OverviewSummary;
          settings: OwnerSettings;
          recentAlerts: AlertEvent[];
        }>('/api/v1/overview'),
        apiFetch<{ accounts: AiAccount[] }>('/api/v1/accounts'),
        apiFetch<{ devices: SyncDevice[]; logs: SyncLogEntry[] }>('/api/v1/devices'),
      ]);
      setOverview(overviewRes.overview);
      setSettings(overviewRes.settings);
      setRecentAlerts(overviewRes.recentAlerts);
      setAccounts(accountsRes.accounts);
      setDevices(devicesRes.devices);
      setDeviceLogs(devicesRes.logs);
      setIsDark(applyTheme(overviewRes.settings.theme));
    } catch {
      // Keep last loaded state if offline or request fails
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    let active = true;
    void Promise.all([
      apiFetch<{
        overview: OverviewSummary;
        settings: OwnerSettings;
        recentAlerts: AlertEvent[];
      }>('/api/v1/overview'),
      apiFetch<{ accounts: AiAccount[] }>('/api/v1/accounts'),
      apiFetch<{ devices: SyncDevice[]; logs: SyncLogEntry[] }>('/api/v1/devices'),
    ])
      .then(([overviewRes, accountsRes, devicesRes]) => {
        if (!active) return;
        setOverview(overviewRes.overview);
        setSettings(overviewRes.settings);
        setRecentAlerts(overviewRes.recentAlerts);
        setAccounts(accountsRes.accounts);
        setDevices(devicesRes.devices);
        setDeviceLogs(devicesRes.logs);
        setIsDark(applyTheme(overviewRes.settings.theme));
      })
      .catch(() => undefined)
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, []);

  const setThemePreference = useCallback(async (theme: OwnerSettings['theme']) => {
    setIsDark(applyTheme(theme));
    setSettings((prev) => (prev ? { ...prev, theme } : prev));
    try {
      const res = await apiFetch<{ settings: OwnerSettings }>('/api/v1/settings', {
        method: 'PATCH',
        json: { theme },
      });
      setSettings(res.settings);
      setIsDark(applyTheme(res.settings.theme));
    } catch {
      // Keep local choice if offline
    }
  }, []);

  return (
    <CockpitContext.Provider
      value={{
        loading,
        overview,
        accounts,
        devices,
        deviceLogs,
        recentAlerts,
        settings,
        isDark,
        refreshData,
        setThemePreference,
      }}
    >
      {children}
    </CockpitContext.Provider>
  );
}

export function useCockpit() {
  const ctx = useContext(CockpitContext);
  if (!ctx) {
    throw new Error('useCockpit must be used inside CockpitProvider');
  }
  return ctx;
}

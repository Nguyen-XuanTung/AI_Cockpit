import type {
  AiAccount,
  AlertEvent,
  OverviewSummary,
  OwnerSettings,
  SyncDevice,
  SyncLogEntry,
} from '@shared/domain/types';
import React, { createContext, useCallback, useContext, useEffect, useState } from 'react';
import { ApiError, apiFetch } from '../lib/apiClient';

interface CockpitContextValue {
  authenticated: boolean;
  authChecked: boolean;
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
  logout: () => Promise<void>;
  markAuthenticated: () => Promise<void>;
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
  const [authenticated, setAuthenticated] = useState(false);
  const [authChecked, setAuthChecked] = useState(false);
  const [loading, setLoading] = useState(false);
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
      setAuthenticated(true);
      setOverview(overviewRes.overview);
      setSettings(overviewRes.settings);
      setRecentAlerts(overviewRes.recentAlerts);
      setAccounts(accountsRes.accounts);
      setDevices(devicesRes.devices);
      setDeviceLogs(devicesRes.logs);
      setIsDark(applyTheme(overviewRes.settings.theme));
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) {
        setAuthenticated(false);
      }
    } finally {
      setLoading(false);
      setAuthChecked(true);
    }
  }, []);

  useEffect(() => {
    let active = true;
    void apiFetch<{ authenticated?: boolean }>('/api/v1/auth/status')
      .then(async (statusRes) => {
        if (!active) return;
        if (!statusRes.authenticated) {
          setAuthenticated(false);
          return;
        }
        const [overviewRes, accountsRes, devicesRes] = await Promise.all([
          apiFetch<{
            overview: OverviewSummary;
            settings: OwnerSettings;
            recentAlerts: AlertEvent[];
          }>('/api/v1/overview'),
          apiFetch<{ accounts: AiAccount[] }>('/api/v1/accounts'),
          apiFetch<{ devices: SyncDevice[]; logs: SyncLogEntry[] }>('/api/v1/devices'),
        ]);
        if (!active) return;
        setAuthenticated(true);
        setOverview(overviewRes.overview);
        setSettings(overviewRes.settings);
        setRecentAlerts(overviewRes.recentAlerts);
        setAccounts(accountsRes.accounts);
        setDevices(devicesRes.devices);
        setDeviceLogs(devicesRes.logs);
        setIsDark(applyTheme(overviewRes.settings.theme));
      })
      .catch((err) => {
        if (!active) return;
        if (err instanceof ApiError && err.status === 401) {
          setAuthenticated(false);
        }
      })
      .finally(() => {
        if (active) setAuthChecked(true);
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

  const logout = useCallback(async () => {
    try {
      await apiFetch('/api/v1/auth/logout', { method: 'POST' });
    } catch {
      // Ignore
    }
    try {
      sessionStorage.removeItem('ac_sso_attempted');
    } catch {
      // Ignore
    }
    setAuthenticated(false);
    setAccounts([]);
    setOverview(null);
  }, []);

  const markAuthenticated = useCallback(async () => {
    try {
      sessionStorage.removeItem('ac_sso_attempted');
    } catch {
      // Ignore
    }
    setAuthenticated(true);
    await refreshData();
  }, [refreshData]);

  return (
    <CockpitContext.Provider
      value={{
        authenticated,
        authChecked,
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
        logout,
        markAuthenticated,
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

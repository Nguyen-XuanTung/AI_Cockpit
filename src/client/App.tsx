import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import { AppShell } from './components/AppShell';
import { CockpitProvider, useCockpit } from './context/CockpitContext';
import { AccountDetailPage } from './pages/AccountDetailPage';
import { AccountsPage } from './pages/AccountsPage';
import { ComparePage } from './pages/ComparePage';
import { ConnectionsPage } from './pages/ConnectionsPage';
import { HandoffPage } from './pages/HandoffPage';
import { HistoryPage } from './pages/HistoryPage';
import { LoginPage } from './pages/LoginPage';
import { OverviewPage } from './pages/OverviewPage';
import { SettingsPage } from './pages/SettingsPage';

function CockpitRoutes() {
  const { authenticated, authChecked } = useCockpit();

  if (!authChecked) {
    return (
      <div className="flex min-h-[100dvh] items-center justify-center bg-[var(--bg)] text-sm text-[var(--muted)]">
        Đang khởi tạo AI Cockpit...
      </div>
    );
  }

  return (
    <Routes>
      <Route path="/auth/handoff" element={<HandoffPage />} />
      {!authenticated ? (
        <>
          <Route path="/login" element={<LoginPage />} />
          <Route path="*" element={<Navigate to="/login" replace />} />
        </>
      ) : (
        <Route
          path="*"
          element={
            <AppShell>
              <Routes>
                <Route path="/" element={<OverviewPage />} />
                <Route path="/accounts" element={<AccountsPage />} />
                <Route path="/accounts/:accountId" element={<AccountDetailPage />} />
                <Route path="/compare" element={<ComparePage />} />
                <Route path="/history" element={<HistoryPage />} />
                <Route path="/connections" element={<ConnectionsPage />} />
                <Route path="/settings" element={<SettingsPage />} />
                <Route path="/login" element={<Navigate to="/" replace />} />
                <Route path="*" element={<Navigate to="/" replace />} />
              </Routes>
            </AppShell>
          }
        />
      )}
    </Routes>
  );
}

export function App() {
  return (
    <BrowserRouter>
      <CockpitProvider>
        <CockpitRoutes />
      </CockpitProvider>
    </BrowserRouter>
  );
}

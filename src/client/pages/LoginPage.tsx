import React, { useEffect, useState } from 'react';
import { Eye, EyeOff, KeyRound, Smartphone } from 'lucide-react';
import { ApiError, apiFetch } from '../lib/apiClient';
import { useCockpit } from '../context/CockpitContext';

interface AuthStatusResponse {
  accessKeyEnabled: boolean;
  lifehubSsoEnabled: boolean;
  devLoginEnabled: boolean;
  environment: string;
}

export function LoginPage() {
  const { markAuthenticated } = useCockpit();
  const [status, setStatus] = useState<AuthStatusResponse | null>(null);
  const [accessKey, setAccessKey] = useState('');
  const [showKey, setShowKey] = useState(false);
  const [rememberDevice, setRememberDevice] = useState(true);
  const [pairMode, setPairMode] = useState(false);
  const [pairCode, setPairCode] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    void apiFetch<AuthStatusResponse>('/api/v1/auth/status')
      .then(setStatus)
      .catch(() => undefined);
  }, []);

  async function handleAccessKeySubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setSubmitting(true);
    try {
      await apiFetch('/api/v1/auth/access-key', {
        method: 'POST',
        json: { accessKey: accessKey.trim(), rememberDevice },
      });
      await markAuthenticated();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Không thể đăng nhập');
    } finally {
      setSubmitting(false);
    }
  }

  async function handlePairSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setSubmitting(true);
    try {
      await apiFetch('/api/v1/auth/pair/redeem', {
        method: 'POST',
        json: { code: pairCode.trim(), deviceLabel: 'Trình duyệt di động' },
      });
      await markAuthenticated();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Mã liên kết không hợp lệ');
    } finally {
      setSubmitting(false);
    }
  }

  async function handleDevLogin() {
    setError(null);
    setSubmitting(true);
    try {
      await apiFetch('/api/v1/auth/dev-login', { method: 'POST' });
      await markAuthenticated();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Đăng nhập phát triển không khả dụng');
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="flex min-h-[100dvh] items-center justify-center bg-[var(--bg)] p-4">
      <div className="ac-panel w-full max-w-md space-y-5 p-6">
        <div className="flex items-center gap-3">
          <img src="/icons/logo.svg" alt="" width={36} height={36} className="rounded-xl" />
          <div>
            <h1 className="text-xl font-bold tracking-tight">AI Cockpit</h1>
            <p className="text-xs text-[var(--muted)]">
              Quản lý hạn mức Google Antigravity và gói Google AI cá nhân
            </p>
          </div>
        </div>

        {!pairMode ? (
          <form onSubmit={(e) => void handleAccessKeySubmit(e)} className="space-y-3">
            <label className="block text-xs font-medium text-[var(--muted)]">
              Mã truy cập cá nhân
              <div className="relative mt-1">
                <input
                  type={showKey ? 'text' : 'password'}
                  required
                  value={accessKey}
                  onChange={(e) => setAccessKey(e.target.value)}
                  placeholder="Nhập mã truy cập..."
                  className="ac-input pr-11"
                />
                <button
                  type="button"
                  onClick={() => setShowKey((s) => !s)}
                  aria-label={showKey ? 'Ẩn mã truy cập' : 'Hiện mã truy cập'}
                  className="touch-target absolute right-1 top-1/2 -translate-y-1/2 inline-flex items-center justify-center rounded-lg text-[var(--muted)]"
                >
                  {showKey ? <EyeOff size={16} /> : <Eye size={16} />}
                </button>
              </div>
            </label>

            <label className="flex items-center gap-2 text-xs text-[var(--text-secondary)]">
              <input
                type="checkbox"
                checked={rememberDevice}
                onChange={(e) => setRememberDevice(e.target.checked)}
                className="h-4 w-4 accent-[var(--primary)]"
              />
              <span>Duy trì đăng nhập trên thiết bị này (30 ngày)</span>
            </label>

            <button
              type="submit"
              disabled={submitting || status?.accessKeyEnabled === false}
              className="ac-btn-primary w-full"
            >
              <KeyRound size={16} />
              <span>{submitting ? 'Đang kiểm tra...' : 'Đăng nhập'}</span>
            </button>
          </form>
        ) : (
          <form onSubmit={(e) => void handlePairSubmit(e)} className="space-y-3">
            <label className="block text-xs font-medium text-[var(--muted)]">
              Mã liên kết nhanh từ thiết bị đã đăng nhập
              <input
                type="text"
                required
                value={pairCode}
                onChange={(e) => setPairCode(e.target.value)}
                placeholder="XXXX-XXXX"
                className="ac-input mt-1 text-center font-mono tracking-widest uppercase"
              />
            </label>
            <button type="submit" disabled={submitting} className="ac-btn-primary w-full">
              <Smartphone size={16} />
              <span>{submitting ? 'Đang xác nhận...' : 'Liên kết thiết bị'}</span>
            </button>
          </form>
        )}

        {error ? (
          <div
            role="alert"
            className="rounded-lg border border-[var(--danger)] bg-[var(--danger-soft)] px-3 py-2 text-xs text-[var(--danger)]"
          >
            {error}
          </div>
        ) : null}

        <div className="space-y-2 border-t border-[var(--border)] pt-3">
          <button
            type="button"
            className="ac-btn-secondary w-full text-xs"
            onClick={() => {
              setPairMode((v) => !v);
              setError(null);
            }}
          >
            {pairMode ? 'Dùng mã truy cập cá nhân' : 'Đăng nhập nhanh bằng mã liên kết iPhone / Android'}
          </button>

          {status?.devLoginEnabled ? (
            <button
              type="button"
              className="ac-btn-secondary w-full text-xs"
              onClick={() => void handleDevLogin()}
              disabled={submitting}
            >
              Đăng nhập phiên phát triển (localhost)
            </button>
          ) : null}

          <p className="text-[11px] text-[var(--muted)]">
            Nếu bạn đã đăng nhập LifeHub, hãy mở AI Cockpit trực tiếp từ LifeHub để tự động đồng bộ phiên mà không cần nhập mã lại.
          </p>
        </div>
      </div>
    </div>
  );
}

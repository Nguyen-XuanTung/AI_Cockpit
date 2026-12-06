import { useEffect, useRef, useState } from 'react';
import { ExternalLink, Shield } from 'lucide-react';
import { useLocation } from 'react-router-dom';
import { ApiError, apiFetch } from '../lib/apiClient';
import { useCockpit } from '../context/CockpitContext';

interface AuthStatusResponse {
  authenticated: boolean;
  lifehubSsoEnabled: boolean;
  lifehubSsoStartUrl?: string;
  googleOidcEnabled?: boolean;
  googleClientId?: string | null;
  devLoginEnabled: boolean;
  environment: string;
}

declare global {
  interface Window {
    google?: {
      accounts?: {
        id?: {
          initialize: (cfg: {
            client_id: string;
            callback: (res: { credential?: string }) => void;
          }) => void;
          renderButton: (el: HTMLElement, opts: Record<string, unknown>) => void;
        };
      };
    };
  }
}

export function AuthGatePage() {
  const { markAuthenticated } = useCockpit();
  const location = useLocation();
  const [status, setStatus] = useState<AuthStatusResponse | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [redirecting, setRedirecting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const googleBtnRef = useRef<HTMLDivElement | null>(null);

  const rawPath = location.pathname === '/login' ? '/' : `${location.pathname}${location.search}`;
  const safeReturnPath =
    rawPath.startsWith('/') && !rawPath.startsWith('//') && rawPath.length <= 200 ? rawPath : '/';

  useEffect(() => {
    let active = true;
    void apiFetch<AuthStatusResponse>('/api/v1/auth/status')
      .then((res) => {
        if (!active) return;
        setStatus(res);
        if (res.authenticated) {
          void markAuthenticated();
          return;
        }
        const alreadyAttempted = (() => {
          try {
            return sessionStorage.getItem('ac_sso_attempted') === '1';
          } catch {
            return true;
          }
        })();
        if (
          res.lifehubSsoEnabled &&
          res.lifehubSsoStartUrl &&
          !res.devLoginEnabled &&
          !alreadyAttempted
        ) {
          try {
            sessionStorage.setItem('ac_sso_attempted', '1');
          } catch {
            // Ignore storage restriction
          }
          setRedirecting(true);
          window.location.assign(
            `${res.lifehubSsoStartUrl}?returnPath=${encodeURIComponent(safeReturnPath)}`,
          );
        }
      })
      .catch(() => undefined);
    return () => {
      active = false;
    };
  }, [markAuthenticated, safeReturnPath]);

  useEffect(() => {
    const clientId = status?.googleClientId;
    if (!clientId || !googleBtnRef.current) return;

    function initGoogleButton() {
      const api = window.google?.accounts?.id;
      if (!api || !googleBtnRef.current) return;
      api.initialize({
        client_id: clientId!,
        callback: (resp) => {
          if (!resp.credential) return;
          setSubmitting(true);
          setError(null);
          void apiFetch('/api/v1/auth/google/oidc', {
            method: 'POST',
            json: { credential: resp.credential, rememberDevice: true },
          })
            .then(() => markAuthenticated())
            .catch((err) => {
              setError(err instanceof ApiError ? err.message : 'Xác thực Google OIDC thất bại.');
            })
            .finally(() => setSubmitting(false));
        },
      });
      googleBtnRef.current.innerHTML = '';
      api.renderButton(googleBtnRef.current, {
        theme: 'outline',
        size: 'large',
        width: 320,
      });
    }

    if (window.google?.accounts?.id) {
      initGoogleButton();
      return;
    }

    const script = document.createElement('script');
    script.src = 'https://accounts.google.com/gsi/client';
    script.async = true;
    script.defer = true;
    script.onload = initGoogleButton;
    document.head.appendChild(script);
  }, [markAuthenticated, status?.googleClientId]);

  function handleLifehubSsoClick() {
    if (!status?.lifehubSsoStartUrl) return;
    try {
      sessionStorage.setItem('ac_sso_attempted', '1');
    } catch {
      // Ignore
    }
    setRedirecting(true);
    window.location.assign(
      `${status.lifehubSsoStartUrl}?returnPath=${encodeURIComponent(safeReturnPath)}`,
    );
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
              Quản lý tập trung các tài khoản Google AI và hạn mức Antigravity
            </p>
          </div>
        </div>

        <div className="ac-subtle flex items-start gap-2.5 p-3 text-xs text-[var(--text-secondary)]">
          <Shield size={16} className="mt-0.5 shrink-0 text-[var(--primary)]" />
          <span>
            AI Cockpit sử dụng phiên xác thực trực tiếp từ LifeHub hoặc Google OIDC, không yêu cầu nhập thêm mã truy cập riêng.
          </span>
        </div>

        {redirecting ? (
          <p className="text-center text-sm text-[var(--muted)]">
            Đang kiểm tra phiên đăng nhập từ LifeHub...
          </p>
        ) : null}

        {status?.lifehubSsoEnabled && status.lifehubSsoStartUrl ? (
          <button
            type="button"
            className="ac-btn-primary w-full justify-center"
            onClick={handleLifehubSsoClick}
            disabled={redirecting || submitting}
          >
            <ExternalLink size={16} />
            <span>Đăng nhập qua LifeHub</span>
          </button>
        ) : null}

        {status?.googleClientId ? (
          <div className="flex flex-col items-center gap-2 pt-1">
            <div ref={googleBtnRef} />
          </div>
        ) : null}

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

        {error ? (
          <div
            role="alert"
            className="rounded-lg border border-[var(--danger)] bg-[var(--danger-soft)] px-3 py-2 text-xs text-[var(--danger)]"
          >
            {error}
          </div>
        ) : null}
      </div>
    </div>
  );
}

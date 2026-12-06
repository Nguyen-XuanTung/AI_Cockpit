import { useEffect, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { ApiError, apiFetch } from '../lib/apiClient';
import { useCockpit } from '../context/CockpitContext';

const inFlightRedeemPromises = new Map<string, Promise<unknown>>();

function redeemHandoffTokenOnce(token: string): Promise<unknown> {
  const existing = inFlightRedeemPromises.get(token);
  if (existing) {
    return existing;
  }
  const req = apiFetch('/api/v1/auth/handoff/redeem', {
    method: 'POST',
    json: { token },
  });
  inFlightRedeemPromises.set(token, req);
  setTimeout(() => {
    inFlightRedeemPromises.delete(token);
  }, 60_000);
  return req;
}

function sanitizeNextPath(raw: string | null): string {
  const trimmed = (raw ?? '').trim();
  if (!trimmed || !trimmed.startsWith('/') || trimmed.startsWith('//') || trimmed.length > 200) {
    return '/';
  }
  return trimmed;
}

export function HandoffPage() {
  const [params] = useSearchParams();
  const navigate = useNavigate();
  const { markAuthenticated } = useCockpit();
  const [token] = useState(() => params.get('token')?.trim() ?? '');
  const [nextPath] = useState(() => sanitizeNextPath(params.get('next')));
  const [retrySsoUrl, setRetrySsoUrl] = useState(
    'https://lifehub.hanpath.workers.dev/api/ai-cockpit/sso-start?returnPath=%2F',
  );
  const [error, setError] = useState<string | null>(
    token ? null : 'Thiếu mã chuyển phiên từ LifeHub.',
  );

  useEffect(() => {
    if (typeof window !== 'undefined' && window.location.search) {
      window.history.replaceState({}, '', '/auth/handoff');
    }
  }, []);

  useEffect(() => {
    if (!token) return;

    let cancelled = false;
    void redeemHandoffTokenOnce(token)
      .then(async () => {
        if (cancelled) return;
        try {
          sessionStorage.removeItem('ac_sso_attempted');
        } catch {
          // Ignore storage restriction
        }
        await markAuthenticated();
        navigate(nextPath, { replace: true });
      })
      .catch((err) => {
        if (cancelled) return;
        setError(
          err instanceof ApiError
            ? err.message
            : 'Không thể xác thực phiên chuyển từ LifeHub.',
        );
        void apiFetch<{ lifehubSsoStartUrl?: string }>('/api/v1/auth/status')
          .then((s) => {
            if (!cancelled && s.lifehubSsoStartUrl) {
              setRetrySsoUrl(
                `${s.lifehubSsoStartUrl}?returnPath=${encodeURIComponent(nextPath)}`,
              );
            }
          })
          .catch(() => undefined);
      });

    return () => {
      cancelled = true;
    };
  }, [markAuthenticated, navigate, nextPath, token]);

  return (
    <div className="flex min-h-[100dvh] items-center justify-center bg-[var(--bg)] p-4">
      <div className="ac-panel w-full max-w-md space-y-4 p-6 text-center">
        <h1 className="text-lg font-semibold">Đang mở AI Cockpit</h1>
        {error ? (
          <>
            <p className="text-sm text-[var(--danger)]" role="alert">
              {error}
            </p>
            <div className="flex flex-col gap-2">
              <a href={retrySsoUrl} className="ac-btn-primary w-full justify-center no-underline">
                Thử lại qua LifeHub
              </a>
              <button
                type="button"
                className="ac-btn-secondary w-full justify-center"
                onClick={() => navigate('/login', { replace: true })}
              >
                Về trang xác thực
              </button>
            </div>
          </>
        ) : (
          <p className="text-sm text-[var(--muted)]">Đang xác nhận phiên an toàn từ LifeHub...</p>
        )}
      </div>
    </div>
  );
}

import { useEffect, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { ApiError, apiFetch } from '../lib/apiClient';
import { useCockpit } from '../context/CockpitContext';

export function HandoffPage() {
  const [params] = useSearchParams();
  const navigate = useNavigate();
  const { markAuthenticated } = useCockpit();
  const token = params.get('token')?.trim() ?? '';
  const [error, setError] = useState<string | null>(
    token ? null : 'Thiếu mã chuyển phiên từ LifeHub.',
  );

  useEffect(() => {
    if (!token) return;

    let cancelled = false;
    void apiFetch('/api/v1/auth/handoff/redeem', {
      method: 'POST',
      json: { token },
    })
      .then(async () => {
        if (cancelled) return;
        await markAuthenticated();
        navigate('/', { replace: true });
      })
      .catch((err) => {
        if (cancelled) return;
        setError(
          err instanceof ApiError
            ? err.message
            : 'Không thể xác thực phiên chuyển từ LifeHub.',
        );
      });

    return () => {
      cancelled = true;
    };
  }, [markAuthenticated, navigate, token]);

  return (
    <div className="flex min-h-[100dvh] items-center justify-center bg-[var(--bg)] p-4">
      <div className="ac-panel w-full max-w-md space-y-3 p-6 text-center">
        <h1 className="text-lg font-semibold">Đang mở AI Cockpit</h1>
        {error ? (
          <>
            <p className="text-sm text-[var(--danger)]" role="alert">
              {error}
            </p>
            <button
              type="button"
              className="ac-btn-primary w-full"
              onClick={() => navigate('/login', { replace: true })}
            >
              Về trang đăng nhập
            </button>
          </>
        ) : (
          <p className="text-sm text-[var(--muted)]">Đang xác nhận phiên an toàn từ LifeHub...</p>
        )}
      </div>
    </div>
  );
}

import { useState } from 'react';
import { Check, Copy, KeyRound, Laptop, Pause, Play, ShieldCheck, Trash2 } from 'lucide-react';
import { formatVietnamDateTime } from '@shared/domain/quotaTime';
import { useCockpit } from '../context/CockpitContext';
import { apiFetch } from '../lib/apiClient';

export function ConnectionsPage() {
  const { devices, deviceLogs, settings, refreshData } = useCockpit();
  const timezone = settings?.timezone ?? 'Asia/Ho_Chi_Minh';
  const [pairInfo, setPairInfo] = useState<{ pairCode: string; expiresAt: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [copied, setCopied] = useState(false);

  async function handleCopyPairCode() {
    if (!pairInfo) return;
    try {
      await navigator.clipboard.writeText(pairInfo.pairCode);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      setCopied(false);
    }
  }

  async function handleGeneratePairCode() {
    setBusy(true);
    try {
      const res = await apiFetch<{ pairCode: string; expiresAt: string }>(
        '/api/v1/devices/pair-code',
        { method: 'POST', json: {} },
      );
      setPairInfo(res);
    } finally {
      setBusy(false);
    }
  }

  async function handleTogglePause(deviceId: string, currentStatus: string) {
    await apiFetch(`/api/v1/devices/${encodeURIComponent(deviceId)}`, {
      method: 'PATCH',
      json: { status: currentStatus === 'paused' ? 'active' : 'paused' },
    });
    await refreshData();
  }

  async function handleRevokeDevice(deviceId: string) {
    await apiFetch(`/api/v1/devices/${encodeURIComponent(deviceId)}`, { method: 'DELETE' });
    await refreshData();
  }

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold tracking-tight">Quản lý kết nối và Windows Companion</h1>
        <p className="text-sm text-[var(--muted)]">
          Token Google luôn được giữ cục bộ trên máy Windows bằng Windows DPAPI. Máy chủ Cloudflare chỉ nhận phần trăm hạn mức và mốc reset.
        </p>
      </div>

      <section className="ac-panel space-y-4 p-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-base font-semibold">Ghép nối Windows Companion</h2>
            <p className="text-xs text-[var(--muted)]">
              Tạo mã ghép nối dùng một lần (hiệu lực 10 phút) để kết nối ứng dụng khay hệ thống trên Windows với bảng điều khiển này.
            </p>
          </div>
          <button
            type="button"
            className="ac-btn-primary"
            disabled={busy}
            onClick={() => void handleGeneratePairCode()}
          >
            <KeyRound size={15} />
            <span>Tạo mã ghép nối</span>
          </button>
        </div>

        {pairInfo ? (
          <div className="rounded-xl border border-[var(--primary)] bg-[var(--primary-soft)] p-4 text-center space-y-2">
            <div className="text-xs font-medium text-[var(--primary)]">
              Nhập mã định dạng WIN-XXXXX-XXXXX vào Windows Companion cùng URL dashboard hiện tại:
            </div>
            <div className="font-mono text-2xl font-bold tracking-widest text-[var(--text)]">
              {pairInfo.pairCode}
            </div>
            <div>
              <button
                type="button"
                className="ac-btn-secondary min-h-[34px] px-3 text-xs"
                onClick={() => void handleCopyPairCode()}
              >
                {copied ? <Check size={14} /> : <Copy size={14} />}
                <span>{copied ? 'Đã sao chép mã' : 'Sao chép mã ghép nối'}</span>
              </button>
            </div>
            <div className="text-xs text-[var(--muted)]">
              Hết hạn lúc {formatVietnamDateTime(pairInfo.expiresAt, timezone)}
            </div>
          </div>
        ) : null}

        <div className="ac-subtle space-y-2.5 p-3.5 text-xs">
          <div className="font-semibold text-[var(--text)]">Quy trình sử dụng an toàn (không cần dùng terminal hằng ngày):</div>
          <ol className="list-decimal pl-5 space-y-1 text-[var(--text-secondary)]">
            <li>Tải và cài đặt Windows Companion từ GitHub Releases (ứng dụng tự phát hiện agy.exe trên máy).</li>
            <li>Nếu chưa có Antigravity CLI, nhấn liên kết cài chính thức từ Google trong ứng dụng Companion.</li>
            <li>Nhấn Tạo mã ghép nối bên trên và dán mã WIN-XXXXX-XXXXX vào Windows Companion.</li>
            <li>
              Nhấn <strong>Thêm tài khoản Google</strong> trên bảng điều khiển để mở đăng nhập Google chính thức trong trình duyệt qua <code>agy.exe acp</code>. Companion tự nhận diện email, gói đăng ký và hạn mức mà không đọc/trích xuất token OAuth. Các Gmail thêm trước đó giữ nguyên dữ liệu đã đồng bộ với trạng thái <em>Đã chuyển tài khoản CLI</em>.
            </li>
          </ol>
          <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
            <div className="flex items-center gap-2 text-[var(--text-secondary)]">
              <ShieldCheck size={16} className="text-[var(--primary)]" />
              <span>
                Chế độ an toàn mặc định: không trích xuất token OAuth của Google, khóa thiết bị dùng Windows DPAPI và ECDSA P-256.
              </span>
            </div>
            <div className="flex flex-wrap gap-2">
              <a
                href="https://antigravity.google/docs/install"
                target="_blank"
                rel="noopener noreferrer"
                className="ac-btn-secondary min-h-[36px] px-3 text-xs no-underline"
              >
                Cài đặt Antigravity CLI
              </a>
              <a
                href="https://github.com/Nguyen-XuanTung/AI_Cockpit/releases/latest"
                target="_blank"
                rel="noopener noreferrer"
                className="ac-btn-secondary min-h-[36px] px-3 text-xs no-underline"
              >
                Tải Windows Companion (v1.1.0)
              </a>
            </div>
          </div>
        </div>
      </section>

      <section className="ac-panel space-y-3 p-5">
        <h2 className="text-base font-semibold">Thiết bị đã liên kết ({devices.length})</h2>
        {devices.length === 0 ? (
          <p className="text-sm text-[var(--muted)]">Chưa có thiết bị nào được ghép nối.</p>
        ) : (
          <ul className="divide-y divide-[var(--border)]">
            {devices.map((dev) => (
              <li key={dev.id} className="flex flex-wrap items-center justify-between gap-3 py-3 text-sm">
                <div className="min-w-0">
                  <div className="flex items-center gap-2 font-semibold">
                    <Laptop size={16} className="text-[var(--primary)]" />
                    <span>{dev.deviceName}</span>
                    <span className="text-xs font-normal text-[var(--muted)]">({dev.status})</span>
                  </div>
                  <div className="mt-0.5 text-xs text-[var(--muted)] tabular-nums">
                    Agent v{dev.agentVersion}
                    {dev.agyCliVersion ? ` · agy v${dev.agyCliVersion}` : ''} · Chu kỳ{' '}
                    {Math.round(dev.pollIntervalSeconds / 60)} phút · Gần nhất:{' '}
                    {dev.lastSeenAt ? formatVietnamDateTime(dev.lastSeenAt, timezone) : 'Chưa có'}
                  </div>
                </div>

                {dev.status !== 'revoked' ? (
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      className="ac-btn-secondary min-h-[36px] px-3 text-xs"
                      onClick={() => void handleTogglePause(dev.id, dev.status)}
                    >
                      {dev.status === 'paused' ? <Play size={14} /> : <Pause size={14} />}
                      <span>{dev.status === 'paused' ? 'Tiếp tục' : 'Tạm dừng'}</span>
                    </button>
                    <button
                      type="button"
                      className="ac-btn-secondary min-h-[36px] px-3 text-xs text-[var(--danger)]"
                      onClick={() => void handleRevokeDevice(dev.id)}
                    >
                      <Trash2 size={14} />
                      <span>Thu hồi</span>
                    </button>
                  </div>
                ) : null}
              </li>
            ))}
          </ul>
        )}
      </section>

      <section className="ac-panel space-y-3 p-5">
        <h2 className="text-base font-semibold">Nhật ký đồng bộ gần đây</h2>
        {deviceLogs.length === 0 ? (
          <p className="text-xs text-[var(--muted)]">Chưa có bản ghi nhật ký nào.</p>
        ) : (
          <ul className="divide-y divide-[var(--border)] text-xs">
            {deviceLogs.slice(0, 15).map((log) => (
              <li key={log.id} className="flex flex-wrap justify-between gap-2 py-2">
                <div>
                  <span className="font-mono font-semibold">{log.code}</span>
                  <span className="ml-2 text-[var(--text-secondary)]">{log.message}</span>
                </div>
                <span className="tabular-nums text-[var(--muted)]">
                  {formatVietnamDateTime(log.createdAt, timezone)}
                </span>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}

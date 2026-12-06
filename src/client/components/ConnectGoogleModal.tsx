import type { AiAccount, CompanionCommand } from '@shared/domain/types';
import { useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  Copy,
  ExternalLink,
  KeyRound,
  Laptop,
  Loader2,
  RefreshCw,
  X,
} from 'lucide-react';
import { formatVietnamTimeShort } from '@shared/domain/quotaTime';
import { ApiError, apiFetch } from '../lib/apiClient';
import { COMPANION_DOWNLOAD_URL, PLAN_LABELS } from '../lib/accountLabels';

export interface ConnectGoogleModalProps {
  open: boolean;
  onClose: () => void;
  onCompleted: () => Promise<void> | void;
  companionOnline: boolean;
  targetAccount?: AiAccount | null;
  apiBasePath?: string;
  timezone?: string;
  onOpenManualCreate?: () => void;
}

function formatCommandError(cmd: CompanionCommand): string {
  if (cmd.errorCode === 'IDENTITY_MISMATCH') {
    return (
      cmd.statusMessage ||
      'Tài khoản Google vừa đăng nhập không khớp với tài khoản đang chọn. Dữ liệu tài khoản cũ đã được giữ nguyên; vui lòng chọn đúng email hoặc dùng Thêm tài khoản Google.'
    );
  }
  return cmd.statusMessage || 'Không thể hoàn tất đăng nhập Google trên Windows Companion.';
}

export function ConnectGoogleModal(props: ConnectGoogleModalProps) {
  if (!props.open) return null;
  return (
    <ConnectGoogleModalInner
      key={props.targetAccount?.id ?? 'new'}
      {...props}
    />
  );
}

function ConnectGoogleModalInner({
  onClose,
  onCompleted,
  companionOnline,
  targetAccount = null,
  apiBasePath = '/api/v1',
  timezone = 'Asia/Ho_Chi_Minh',
  onOpenManualCreate,
}: ConnectGoogleModalProps) {
  const [command, setCommand] = useState<CompanionCommand | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [forceOfflineGuide, setForceOfflineGuide] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [pairInfo, setPairInfo] = useState<{ pairCode: string; expiresAt: string } | null>(null);
  const [pairBusy, setPairBusy] = useState(false);
  const [copiedPair, setCopiedPair] = useState(false);
  const [checkingConnection, setCheckingConnection] = useState(false);
  const completedNotifiedRef = useRef<string | null>(null);

  const isReauth = Boolean(targetAccount);
  const effectiveOffline = forceOfflineGuide || !companionOnline;

  // Poll command execution status until completed, failed, or expired
  useEffect(() => {
    if (!command) return;
    if (command.status !== 'pending' && command.status !== 'running') {
      if (command.status === 'completed' && completedNotifiedRef.current !== command.id) {
        completedNotifiedRef.current = command.id;
        void Promise.resolve(onCompleted());
      }
      return;
    }

    let cancelled = false;
    const timer = setInterval(() => {
      void apiFetch<{ command: CompanionCommand }>(
        `${apiBasePath}/devices/commands/${encodeURIComponent(command.id)}`,
      )
        .then((res) => {
          if (cancelled) return;
          setCommand(res.command);
        })
        .catch(() => undefined);
    }, 1500);

    return () => {
      cancelled = true;
      clearInterval(timer);
    };
  }, [apiBasePath, command, onCompleted]);

  // While waiting for one-time pairing, check every 4s whether Companion came online
  useEffect(() => {
    if (!effectiveOffline || command) return;
    const timer = setInterval(() => {
      void Promise.resolve(onCompleted()).then(() => {
        setForceOfflineGuide(false);
      });
    }, 4000);
    return () => clearInterval(timer);
  }, [command, effectiveOffline, onCompleted]);

  async function handleStartGoogleConnect() {
    setErrorMessage(null);
    setSubmitting(true);
    try {
      const res = await apiFetch<{ command: CompanionCommand }>(`${apiBasePath}/devices/commands`, {
        method: 'POST',
        json: {
          commandType: isReauth ? 'reauth_account' : 'connect_google_account',
          targetAccountId: targetAccount?.id,
        },
      });
      setCommand(res.command);
    } catch (err) {
      if (err instanceof ApiError && (err.status === 409 || err.code === 'COMPANION_OFFLINE')) {
        setForceOfflineGuide(true);
        setErrorMessage(err.message);
      } else {
        setErrorMessage(
          err instanceof ApiError
            ? err.message
            : 'Không thể gửi yêu cầu đăng nhập Google tới Windows Companion.',
        );
      }
    } finally {
      setSubmitting(false);
    }
  }

  async function handleGeneratePairCode() {
    setPairBusy(true);
    setErrorMessage(null);
    try {
      const res = await apiFetch<{ pairCode: string; expiresAt: string }>(
        `${apiBasePath}/devices/pair-code`,
        { method: 'POST', json: {} },
      );
      setPairInfo(res);
      setCopiedPair(false);
    } catch (err) {
      setErrorMessage(
        err instanceof ApiError ? err.message : 'Không thể tạo mã ghép nối lúc này.',
      );
    } finally {
      setPairBusy(false);
    }
  }

  async function handleCopyPairCode() {
    if (!pairInfo) return;
    try {
      await navigator.clipboard.writeText(pairInfo.pairCode);
      setCopiedPair(true);
      setTimeout(() => setCopiedPair(false), 2000);
    } catch {
      setCopiedPair(false);
    }
  }

  async function handleManualConnectionRecheck() {
    setCheckingConnection(true);
    try {
      await Promise.resolve(onCompleted());
    } finally {
      setCheckingConnection(false);
    }
  }

  function handleAddAnother() {
    setCommand(null);
    setErrorMessage(null);
    completedNotifiedRef.current = null;
  }

  const title = isReauth ? 'Kết nối lại tài khoản Google' : 'Thêm tài khoản Google';
  const isWaitingCommand =
    command !== null && (command.status === 'pending' || command.status === 'running');
  const isCompleted = command !== null && command.status === 'completed';
  const isFailed =
    command !== null && (command.status === 'failed' || command.status === 'expired');

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4"
      role="dialog"
      aria-modal="true"
      aria-label={title}
    >
      <div className="ac-panel w-full max-w-lg max-h-[90dvh] overflow-y-auto p-5 space-y-4">
        <div className="flex items-start justify-between gap-2 border-b border-[var(--border)] pb-3">
          <div>
            <h2 className="text-base font-semibold text-[var(--text)]">{title}</h2>
            <p className="mt-0.5 text-xs text-[var(--muted)]">
              {isReauth && targetAccount
                ? `Đăng nhập lại đúng Gmail của hồ sơ ${targetAccount.displayName}${targetAccount.email ? ` (${targetAccount.email})` : ''}.`
                : 'Đăng nhập bằng trình duyệt Google chính thức qua Antigravity CLI để tự động lấy email, gói và hạn mức.'}
            </p>
          </div>
          <button
            type="button"
            className="touch-target inline-flex items-center justify-center rounded-lg text-[var(--muted)] hover:bg-[var(--surface-subtle)]"
            onClick={onClose}
            aria-label="Đóng"
          >
            <X size={18} />
          </button>
        </div>

        {errorMessage ? (
          <div
            role="alert"
            className="rounded-xl border border-[var(--danger)] bg-[var(--danger-soft)] px-3.5 py-2.5 text-xs text-[var(--danger)]"
          >
            {errorMessage}
          </div>
        ) : null}

        {isWaitingCommand && command ? (
          <div className="ac-subtle space-y-3 p-4">
            <div className="flex items-center gap-2.5 text-sm font-semibold text-[var(--text)]">
              <Loader2 size={18} className="animate-spin text-[var(--primary)] shrink-0" />
              <span>
                {command.status === 'pending'
                  ? 'Đang chờ Windows Companion nhận lệnh...'
                  : 'Đang xác thực Google trên Windows...'}
              </span>
            </div>
            <p className="text-xs text-[var(--text-secondary)]">
              {command.statusMessage ||
                'Vui lòng chọn Gmail trong cửa sổ trình duyệt vừa mở trên máy Windows của bạn và hoàn tất đăng nhập.'}
            </p>
            <div className="text-[11px] text-[var(--muted)]">
              Trạng thái tự động cập nhật sau mỗi 1,5 giây. Nếu dùng trên điện thoại, hãy thao tác đăng nhập trên máy Windows đang chạy Companion.
            </div>
          </div>
        ) : isCompleted && command ? (
          <div className="space-y-4">
            <div className="rounded-xl border border-[var(--primary)] bg-[var(--primary-soft)] p-4 space-y-2">
              <div className="flex items-center gap-2 text-sm font-semibold text-[var(--primary)]">
                <CheckCircle2 size={18} />
                <span>Kết nối tài khoản Google thành công</span>
              </div>
              <dl className="grid grid-cols-1 gap-1.5 text-xs sm:grid-cols-2">
                <div>
                  <dt className="text-[var(--muted)]">Email nhận diện</dt>
                  <dd className="font-semibold text-[var(--text)]">
                    {command.resultEmail ?? 'Đã đồng bộ (ẩn email trên cloud)'}
                  </dd>
                </div>
                <div>
                  <dt className="text-[var(--muted)]">Gói Antigravity</dt>
                  <dd className="font-semibold text-[var(--text)]">
                    {command.resultPlanTier
                      ? PLAN_LABELS[command.resultPlanTier]
                      : 'Chưa xác định'}
                  </dd>
                </div>
              </dl>
              {command.statusMessage ? (
                <p className="text-xs text-[var(--text-secondary)]">{command.statusMessage}</p>
              ) : null}
            </div>

            <div className="flex flex-wrap justify-end gap-2">
              {!isReauth ? (
                <button
                  type="button"
                  className="ac-btn-secondary"
                  onClick={handleAddAnother}
                >
                  Thêm tài khoản Google khác
                </button>
              ) : null}
              <button type="button" className="ac-btn-primary" onClick={onClose}>
                Hoàn tất
              </button>
            </div>
          </div>
        ) : isFailed && command ? (
          <div className="space-y-4">
            <div className="rounded-xl border border-[var(--danger)] bg-[var(--danger-soft)] p-4 space-y-2">
              <div className="flex items-center gap-2 text-sm font-semibold text-[var(--danger)]">
                <AlertTriangle size={18} />
                <span>Không thể hoàn tất kết nối</span>
              </div>
              <p className="text-xs text-[var(--text-secondary)]">{formatCommandError(command)}</p>
            </div>

            <div className="flex flex-wrap justify-end gap-2">
              <button type="button" className="ac-btn-secondary" onClick={onClose}>
                Đóng
              </button>
              <button
                type="button"
                className="ac-btn-primary"
                onClick={() => {
                  setCommand(null);
                  void handleStartGoogleConnect();
                }}
              >
                Thử lại
              </button>
            </div>
          </div>
        ) : effectiveOffline ? (
          <div className="space-y-4">
            <div className="ac-subtle space-y-3 p-4 text-xs">
              <div className="flex items-center gap-2 font-semibold text-[var(--text)]">
                <Laptop size={16} className="text-[var(--primary)]" />
                <span>Cần ghép nối Windows Companion (chỉ thiết lập 1 lần)</span>
              </div>
              <p className="text-[var(--text-secondary)]">
                AI Cockpit không lưu mật khẩu Google hay đọc cookie trình duyệt từ máy chủ. Máy Windows có cài Antigravity CLI cần mở Companion để hiển thị cửa sổ đăng nhập Google chính thức.
              </p>
              <ol className="list-decimal space-y-1.5 pl-4 text-[var(--text-secondary)]">
                <li>
                  Tải và mở Windows Companion v1.1.0 trên máy Windows của bạn (không cần mở terminal khi sử dụng).
                </li>
                <li>
                  Nhấn <strong>Tạo mã ghép nối</strong> bên dưới, sao chép mã <code>WIN-XXXXX-XXXXX</code> và dán vào Companion.
                </li>
                <li>
                  Sau khi Companion trực tuyến, bảng này sẽ tự chuyển sang nút mở trình duyệt đăng nhập Google.
                </li>
              </ol>

              <div className="flex flex-wrap gap-2 pt-1">
                <a
                  href={COMPANION_DOWNLOAD_URL}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="ac-btn-secondary min-h-[36px] px-3 text-xs no-underline"
                >
                  <ExternalLink size={14} />
                  <span>Tải Windows Companion (v1.1.0)</span>
                </a>
                <button
                  type="button"
                  className="ac-btn-primary min-h-[36px] px-3 text-xs"
                  onClick={() => void handleGeneratePairCode()}
                  disabled={pairBusy}
                >
                  <KeyRound size={14} />
                  <span>{pairBusy ? 'Đang tạo mã...' : 'Tạo mã ghép nối'}</span>
                </button>
              </div>
            </div>

            {pairInfo ? (
              <div className="rounded-xl border border-[var(--primary)] bg-[var(--primary-soft)] p-3.5 text-center space-y-2">
                <div className="font-mono text-xl font-bold tracking-widest text-[var(--text)]">
                  {pairInfo.pairCode}
                </div>
                <div className="flex flex-wrap items-center justify-center gap-2">
                  <button
                    type="button"
                    className="ac-btn-secondary min-h-[34px] px-3 text-xs"
                    onClick={() => void handleCopyPairCode()}
                  >
                    {copiedPair ? <Check size={14} /> : <Copy size={14} />}
                    <span>{copiedPair ? 'Đã sao chép mã' : 'Sao chép mã ghép nối'}</span>
                  </button>
                  <button
                    type="button"
                    className="ac-btn-secondary min-h-[34px] px-3 text-xs"
                    onClick={() => void handleManualConnectionRecheck()}
                    disabled={checkingConnection}
                  >
                    <RefreshCw size={14} className={checkingConnection ? 'animate-spin' : ''} />
                    <span>Kiểm tra lại kết nối</span>
                  </button>
                </div>
                <div className="text-[11px] text-[var(--muted)] tabular-nums">
                  Hết hạn lúc {formatVietnamTimeShort(pairInfo.expiresAt, timezone)}
                </div>
              </div>
            ) : (
              <div className="flex justify-end">
                <button
                  type="button"
                  className="ac-btn-secondary text-xs"
                  onClick={() => void handleManualConnectionRecheck()}
                  disabled={checkingConnection}
                >
                  <RefreshCw size={14} className={checkingConnection ? 'animate-spin' : ''} />
                  <span>Tôi đã mở Companion, kiểm tra lại</span>
                </button>
              </div>
            )}
          </div>
        ) : (
          <div className="space-y-4">
            <div className="ac-subtle space-y-2 p-4 text-xs text-[var(--text-secondary)]">
              <div className="flex items-center gap-2 font-semibold text-[var(--text)]">
                <Laptop size={16} className="text-[var(--primary)]" />
                <span>Windows Companion đang trực tuyến</span>
              </div>
              <p>
                Hệ thống sẽ mở cửa sổ đăng nhập Google chính thức của Antigravity CLI trên máy Windows. Sau khi bạn chọn Gmail và xác nhận quyền, AI Cockpit sẽ tự nhận diện email, gói đăng ký (Free, Pro hoặc Ultra nếu ACP trả về) và hạn mức hiện tại.
              </p>
              <p className="text-[var(--muted)]">
                Lưu ý kỹ thuật của Antigravity CLI: tại một thời điểm, OS Keyring chỉ giữ phiên trực tiếp của Gmail đăng nhập gần nhất; các Gmail đã thêm trước đó vẫn giữ nguyên dữ liệu đã đồng bộ và chuyển sang trạng thái Đã chuyển tài khoản CLI.
              </p>
            </div>

            <div className="flex flex-wrap items-center justify-end gap-2">
              <button type="button" className="ac-btn-secondary" onClick={onClose}>
                Hủy
              </button>
              <button
                type="button"
                className="ac-btn-primary"
                onClick={() => void handleStartGoogleConnect()}
                disabled={submitting}
              >
                {submitting ? <Loader2 size={15} className="animate-spin" /> : null}
                <span>
                  {submitting
                    ? 'Đang gửi lệnh...'
                    : isReauth
                      ? 'Mở trình duyệt kết nối lại Google'
                      : 'Mở đăng nhập Google trên trình duyệt'}
                </span>
              </button>
            </div>
          </div>
        )}

        {onOpenManualCreate && !isWaitingCommand && !isCompleted ? (
          <div className="border-t border-[var(--border)] pt-3 flex items-center justify-between gap-2 text-xs text-[var(--muted)]">
            <span>Hoặc cần tạo bản ghi ghi chú thủ công?</span>
            <button
              type="button"
              className="font-medium text-[var(--text-secondary)] underline hover:text-[var(--text)]"
              onClick={() => {
                onClose();
                onOpenManualCreate();
              }}
            >
              Thêm hồ sơ thủ công
            </button>
          </div>
        ) : null}
      </div>
    </div>
  );
}

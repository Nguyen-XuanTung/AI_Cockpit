# Báo cáo kiểm thử AI Cockpit

## 1. Phạm vi và dữ liệu kiểm thử

- Kiểm thử tự động dùng dữ liệu mẫu (fixture) gắn nhãn rõ ràng cho tối đa 20 tài khoản giả lập (`example.invalid`).
- Kiểm thử thực tế lệnh chính thức trên máy cục bộ đã xác nhận `agy.exe` phiên bản `1.5.23` trả về JSON `usage` (nhóm mô hình, phần trăm còn lại, mốc reset) và `credits` với tài khoản đang đăng nhập trong OS Keyring, cũng như khả năng cô lập hồ sơ trống bằng `AGY_CLI_FORCE_FILE_TOKEN_STORAGE=1`.
- Xác thực Google đa tài khoản thực tế của chủ sở hữu (5 đến 10 tài khoản cá nhân qua trình duyệt) chưa được đánh dấu live-verified cho tới khi chủ sở hữu hoàn thành bước đăng nhập từng tài khoản trong Windows Companion.

## 2. Kết quả kiểm thử tự động

- `npm run lint` (`eslint . --max-warnings 0`): PASS (0 lỗi, 0 cảnh báo).
- `npm run typecheck`: PASS (`tsconfig.app.json` và `tsconfig.worker.json`).
- `npm run test:unit`: PASS 3 tệp, 13/13 kiểm thử (`quotaNormalization.test.ts`, `resetAndStale.test.ts`, `validationAndSecurity.test.ts`).
- `npm run test:integration`: PASS 1 tệp, 4/4 kiểm thử trên Cloudflare Worker + D1 thật (fail-closed `401`, chặn `dev-login` ở production `403`, CSRF `403`, LifeHub SSO handoff một lần, chống phát lại nonce `409`, timestamp cũ `401`, xuất CSV an toàn, dọn dẹp dữ liệu định kỳ, thu hồi thiết bị `401`).
- `npm run test:e2e`: PASS 2/2 dự án Playwright (`chromium-desktop` 1440x900 và `chromium-mobile` 390x844), kiểm thử 10 tài khoản fixture, lọc gói, chế độ sáng/tối, không tràn ngang, 0 lỗi console.
- `npm run companion:package`: Biên dịch `AICockpitCompanion.exe` (53 KB), `--self-test` PASS (`dpapi=pass redaction=pass parse=pass backoff=pass agy_detected=True`), đóng gói `AI-Cockpit-Companion-Windows-x64.zip` (`SHA256: 21bf73f6b7ed9dcbbbed21d56d46fd378be7bb88108ffb62943e56bed766290f`).
- `npm run scan:secrets`: PASS (0 phát hiện rò rỉ bí mật hoặc email cá nhân).

## 3. Hiệu năng theo số lượng tài khoản (D1 Local Proxy)

Thực thi trong `tests/integration/worker.test.ts` (đo trọn vòng `POST /api/v1/sync/ingest` + `GET /api/v1/accounts`):
- Đã xác minh xử lý ổn định cho các mốc 1, 5, 10 và 20 tài khoản; tổng thời gian chạy trọn 4 mốc và kiểm thử thu hồi thiết bị là 4.237 ms.

## 4. Kiểm thử triển khai production

- `https://ai-cockpit.hanpath.workers.dev/api/health`: `200 OK` (`{"status":"ok","service":"ai-cockpit","apiVersion":"v1"}`), kèm đầy đủ security headers (`Content-Security-Policy`, `X-Frame-Options: DENY`, `Strict-Transport-Security`, `X-Content-Type-Options: nosniff`, `Referrer-Policy`).
- `https://ai-cockpit.hanpath.workers.dev/api/v1/accounts` (chưa đăng nhập): `401 Unauthorized`.
- `https://ai-cockpit.hanpath.workers.dev/api/v1/auth/dev-login`: `403 DEV_LOGIN_DISABLED`.

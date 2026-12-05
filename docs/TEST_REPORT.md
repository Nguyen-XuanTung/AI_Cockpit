# Báo cáo kiểm thử AI Cockpit (v1.0.1)

## 1. Phân loại bằng chứng xác minh

- **STATIC VERIFIED**: `npm run scan:secrets` (0 rò rỉ), `npm run lint` (0 lỗi, 0 cảnh báo), `npm run typecheck` (`tsconfig.app.json` và `tsconfig.worker.json`).
- **AUTOMATED TEST VERIFIED**: Toàn bộ unit test, Worker/D1 integration test, Playwright E2E và C# Companion `--self-test` chạy bằng dữ liệu mẫu (`example.invalid` / fixture tổng hợp) và xác minh chéo ECDSA P-256 giữa C# và WebCrypto.
- **REAL ACCOUNT VERIFIED**: Đã chạy trực tiếp `agy.exe v1.5.25` (`agy usage --json` và `agy -p /credits --output-format json`) ở chế độ chỉ đọc trên 1 phiên đăng nhập hiện có trên máy cục bộ (`num_turns: 0`, `total_tokens: 0`).
- **USER ACTION REQUIRED**: Xác thực trình duyệt cho 5 đến 10 tài khoản Google cá nhân của chủ sở hữu trên Windows Companion v1.0.1.

## 2. Kết quả kiểm thử tự động

- `npm run scan:secrets`: PASS (0 phát hiện rò rỉ bí mật hoặc email cá nhân).
- `npm run lint` (`eslint . --max-warnings 0`): PASS (0 lỗi, 0 cảnh báo).
- `npm run typecheck`: PASS (`tsconfig.app.json` và `tsconfig.worker.json`).
- `npm run test:unit`: PASS 3 tệp, 14/14 kiểm thử (`quotaNormalization.test.ts` 5, `resetAndStale.test.ts` 5, `validationAndSecurity.test.ts` 4), bao phủ các trạng thái `0%`, `100%`, `unknown`, `disabled`, `1970-01-01` -> `null`, quá mốc reset chưa đồng bộ (`Đã qua mốc reset (chờ đồng bộ mới)`), phân loại `paid`, schema lỗi, circuit breaker `/credits` và chặn email trong `externalIdentityKey`.
- `npm run test:integration`: PASS 1 tệp, 5/5 kiểm thử trên Cloudflare Worker + D1 thật (với migration `0001` và `0002`), kiểm thử: ghép nối ECDSA P-256, tampering chữ ký (`401`), replay nonce (`409`), timestamp skew (`401`), dùng lại mã ghép nối (`401`), service token scope (`403`), thu hồi thiết bị (`401`), xoay vòng token (`401`/`200`), yêu cầu đồng thời (`Promise.all`), che/xóa email khi `shareEmailToCloud=false`, di chuyển định danh cũ `agy-email:` giữ nguyên lịch sử, chặn bản ghi muộn out-of-order, dọn bucket thừa, soft-delete tombstone/khôi phục/xóa vĩnh viễn, ngắt kết nối `/sync/disconnect`, và hiệu năng 1, 5, 10, 20 tài khoản.
- `npm run test:e2e`: PASS 2/2 dự án Playwright (`chromium-desktop` và `chromium-mobile`), xác minh không tràn ngang và 0 lỗi console trên cả 5 kích thước màn hình (`375x812`, `390x844`, `768x1024`, `1366x768`, `1920x1080`) ở cả chế độ sáng và tối, với `0`, `1`, `5`, `10` và `20` tài khoản fixture, lọc gói `paid`, trạng thái `Tạm vô hiệu hóa`, nhãn quá mốc reset và luồng xóa tạm thời/khôi phục.
- `npm run companion:package`: Biên dịch `AICockpitCompanion.exe` (94,5 KB), `--self-test` PASS (`SELF_TEST_OK v1.0.1 acl=pass dpapi=pass atomic=pass crash_recovery=pass identity=pass privacy=pass transport=pass p256=pass parser=pass backoff=pass agy_detected=True`), kiểm thử chéo `ECDsaCng` với Node WebCrypto P-256 (`WEBCRYPTO_INTEROP ok=true tampered=false`), kiểm thử `install.ps1` và `uninstall.ps1` sạch, đóng gói `AI-Cockpit-Companion-Windows-x64.zip` (`SHA256` bản đóng gói cục bộ `a6ea686085782aadd89ee3a7cd829c4e3db424d6ab1de55fe719caf7eb680325`; bản phát hành chính thức kèm `SHA256SUMS.txt` tại GitHub Release `v1.0.1`).
- `npm audit --omit=dev --audit-level=high`: PASS (`found 0 vulnerabilities`).

# Đánh giá bảo mật AI Cockpit (v1.0.1)

## 1. Mô hình tin cậy và bảo vệ credential Google

Repository `Nguyen-XuanTung/AI_Cockpit` là public nên toàn bộ mã nguồn, workflow CI, artifact phát hành và tài liệu không được chứa bất kỳ email cá nhân, token, mật khẩu hay cấu hình bí mật nào.

- **Bảo vệ lưu trữ nghỉ bằng Windows DPAPI**: Token OAuth của các hồ sơ phụ trên Windows Companion được lưu tại `%LOCALAPPDATA%\AICockpitCompanion\profiles\<id>\token.dpapi` (mã hóa `ProtectedData` `DataProtectionScope.CurrentUser` với ghi file nguyên tử `FileOptions.WriteThrough` + `File.Replace`). Khóa bí mật ký ECDSA P-256 của thiết bị và email ràng buộc cục bộ (`ProtectedBoundEmail`) cũng được mã hóa bằng DPAPI trong `config.json`.
- **Thư mục runtime cô lập và kiểm tra ACL nghiêm ngặt (fail-closed)**: Vì `agy.exe` chỉ cô lập nhiều tài khoản khỏi Windows Credential Manager khi đặt `AGY_CLI_FORCE_FILE_TOKEN_STORAGE=1` và thư mục `HOME`/`GEMINI_HOME` riêng, Companion giải mã tạm token plaintext vào `%LOCALAPPDATA%\AICockpitCompanion\runtime\ac-run-<guid>` trong vài giây khi `agy.exe` chạy. Thư mục runtime được từ chối nếu phát hiện reparse point/symlink, được thiết lập ACL chỉ cấp quyền cho Windows user hiện tại, được xác minh lại qua `Directory.GetAccessControl` (lỗi ACL sẽ fail-closed, không fallback thiếu an toàn), xóa ngay token sau khi đọc xong và dọn các thư mục bỏ lại sau crash/mất điện dựa trên tệp `.pid` khi khởi động lại.
- **Giới hạn vật lý của runtime plaintext và SSD**: Companion không tuyên bố token không bao giờ tồn tại ở dạng plaintext trong lúc `agy.exe` thực thi, và ghi đè số `0` trước khi xóa trên Windows (`BestEffortDeleteDirectory`) chỉ giảm thiểu trên tầng hệ thống tệp chứ không cam kết xóa vật lý tuyệt đối trên ổ SSD/NVMe có wear-leveling. Khuyến nghị bật BitLocker trên máy Windows cá nhân.
- **Quyền riêng tư email và định danh mờ**: `ExternalIdentityKey` sử dụng định danh ngẫu nhiên `acp:<uuid>` (backend từ chối mọi key chứa `@`). Khi tắt chia sẻ email (`share_email_to_cloud = 0`), email không được gửi lên Cloudflare, bị xóa ngay khỏi bảng `ai_accounts`, bị che khỏi thông báo lỗi/log và không xuất hiện trong cảnh báo/webhook LifeHub.

## 2. Cơ chế xác thực API, chữ ký yêu cầu và webhook

Cơ chế xác thực giữa **Windows Companion**, **Web Frontend**, **LifeHub Proxy** và **LifeHub Webhook** được tách bạch rõ ràng:

1. **Web Dashboard (`/api/v1/*`)**: Phiên cookie `ac_session` (`HttpOnly`, `SameSite=Lax`, `Secure` trên HTTPS), `X-CSRF-Token` khớp cookie `ac_csrf` và kiểm tra `Origin` trên mọi request thay đổi dữ liệu. Đăng nhập phát triển (`dev-login`) bị khóa cứng (`403 DEV_LOGIN_DISABLED`) ngoài `localhost` development.
2. **Windows Companion Sync (`/api/v1/sync/*`, `/api/v1/devices/self/*`)**:
   - Ghép nối dùng mã một lần `WIN-XXXXX-XXXXX` (khử dấu gạch khi kiểm tra hàm băm SHA-256), phát hành Bearer `deviceToken` (lưu SHA-256 hash trong `sync_devices`) kèm khóa công khai ECDSA P-256 (`publicKeyJwk`).
   - Mọi request đồng bộ bắt buộc kèm `Authorization: Bearer <deviceToken>`, `X-Device-Id`, `X-Sync-Timestamp` (biên độ +-300 giây), `X-Sync-Nonce` duy nhất lưu vào bảng `sync_nonces` (`409 REPLAY_DETECTED` nếu lặp lại) và chữ ký ECDSA P-256 (`X-Sync-Signature`) ký trên chuỗi chuẩn `v1\nMETHOD\nPATH\nTIMESTAMP\nNONCE\nSHA256_HEX(BODY)` nhằm phát hiện sửa đổi nội dung (`401 INVALID_SIGNATURE`).
   - Device token bị từ chối ở tất cả các route chỉnh sửa tài khoản từ web (`401`), hỗ trợ xoay vòng token + khóa (`POST /api/v1/devices/self/rotate-token`) và tự thu hồi (`POST /api/v1/devices/self/revoke`).
   - Toàn bộ truy vấn HTTPS trong `SyncClient.cs` ép TLS 1.2+, không bỏ qua kiểm tra chứng chỉ và tắt auto-redirect (`AllowAutoRedirect = false`), chặn URL chứa `userinfo` hoặc HTTP ngoài `localhost --allow-local-http`.
3. **LifeHub Service Proxy (`/api/v1/*` trừ quản trị session riêng)**: Dùng `LIFEHUB_SERVICE_TOKEN` so khớp SHA-256 hash và bị giới hạn scope qua `isLifehubServicePathAllowed` (trả `403 FORBIDDEN_SCOPE` với `/api/v1/auth/sessions`, `/api/v1/auth/pair/create`, `/api/v1/auth/logout`). Bên phía LifeHub, toàn bộ `/api/ai-cockpit/*` chỉ cho phép `OWNER_EMAIL` (`403 FORBIDDEN_OWNER` với user khác).
4. **LifeHub Alert Webhook (`POST /api/ai-cockpit/webhook/alert`)**: Sử dụng **HMAC-SHA256** (`X-AI-Cockpit-Timestamp`, `X-AI-Cockpit-Event-Id`, `X-AI-Cockpit-Signature`) dùng chung `LIFEHUB_WEBHOOK_SECRET` / `AI_COCKPIT_WEBHOOK_SECRET`, chống phát lại qua khóa duy nhất `event_id` và tôn trọng giờ yên tĩnh.

## 3. Bảo vệ chống xóa nhầm và XSS/Injection

- Xóa tài khoản trên web mặc định là xóa mềm (`deleted_at`), có thể khôi phục qua `POST /api/v1/accounts/:id/restore`; xóa vĩnh viễn (`?permanent=true`) ghi tombstone vào `deleted_account_tombstones` để Companion không tự phục hồi. Xóa hồ sơ trên Companion gọi `/api/v1/sync/disconnect` giữ nguyên lịch sử web.
- Mọi truy vấn SQL D1 dùng prepared statements; response áp dụng CSP chặn inline script (`script-src 'self'`), `X-Frame-Options: DENY`, `X-Content-Type-Options: nosniff`, `Referrer-Policy` và chống CSV Formula Injection (`escapeCsvFormula`).

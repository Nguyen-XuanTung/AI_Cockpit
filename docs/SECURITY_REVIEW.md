# Đánh giá bảo mật AI Cockpit

## 1. Mô hình tin cậy và bảo vệ thông tin nhạy cảm

Repository `Nguyen-XuanTung/AI_Cockpit` là public nên toàn bộ mã nguồn, workflow CI, artifact phát hành và tài liệu không được chứa bất kỳ email cá nhân, token, mật khẩu hay cấu hình bí mật nào.

- **Không đưa credential Google lên cloud**: Access token và refresh token của từng hồ sơ `agy.exe` chỉ nằm trong `%LOCALAPPDATA%\AICockpitCompanion\profiles\<id>\token.dpapi`, mã hóa theo user Windows bằng DPAPI (`DataProtectionScope.CurrentUser`) trong thư mục khóa ACL chỉ cho chủ sở hữu hiện tại.
- **Không thu thập mật khẩu hay cookie trình duyệt**: Người dùng xác thực trực tiếp qua trình duyệt chính thức khi `agy.exe` khởi chạy luồng Google OAuth chuẩn.
- **Khử nhạy cảm log**: Cả backend (`redactSensitiveText`) và Windows Companion (`SecurityHelper.RedactSensitiveText`) tự động che các chuỗi khớp `ya29.*`, `1//*`, `GOCSPX-*`, JWT `eyJ*` và khóa `Bearer`.

## 2. Kiểm soát truy cập API và chống tấn công

- **Fail-closed**: Toàn bộ `/api/v1/*` trừ route đăng nhập công khai và sync thiết bị yêu cầu phiên cookie hợp lệ (`ac_session` `HttpOnly`, `SameSite=Lax`, `Secure` trên HTTPS) hoặc Bearer service token của LifeHub (so sánh hash SHA-256 theo thời gian hằng).
- **Chống CSRF và kiểm tra Origin**: Mọi request ghi từ trình duyệt bắt buộc kèm header `X-CSRF-Token` khớp cookie `ac_csrf` và khớp `Origin`.
- **Chống replay cho thiết bị đồng bộ**: `POST /api/v1/sync/ingest`, `/sync/heartbeat` và `/devices/self/revoke` yêu cầu đồng thời Bearer device token (lưu hash trong `sync_devices`), `X-Device-Id`, `X-Sync-Timestamp` trong biên độ 300 giây và `X-Sync-Nonce` duy nhất lưu vào bảng `sync_nonces` (trùng nonce trả `409 REPLAY_DETECTED`).
- **Chống brute-force đăng nhập**: Giới hạn 5 lần/15 phút theo IP và khóa toàn cục sau 10 lần nhập sai mã truy cập cá nhân.
- **Chống XSS và SQL Injection**: Toàn bộ truy vấn D1 dùng prepared statements tham số hóa; phản hồi thiết lập `Content-Security-Policy` chặn inline script (`script-src 'self'`), `X-Frame-Options: DENY`, `X-Content-Type-Options: nosniff`, `Referrer-Policy` và `Cache-Control: no-store`.
- **Chống CSV Formula Injection**: Mọi ô xuất CSV bắt đầu bằng `=`, `+`, `-`, `@`, `\t`, `\r` được thêm tiền tố `'`.

## 3. Thu hồi quyền

- Người dùng có thể thu hồi từng thiết bị Companion từ giao diện web (`DELETE /api/v1/devices/:id`) hoặc chạy `uninstall.ps1` trên Windows để tự thu hồi token (`POST /api/v1/devices/self/revoke`) và xóa sạch thư mục DPAPI cục bộ.
- Có thể xoay vòng mã truy cập cá nhân bất kỳ lúc nào qua `npm run auth:rotate-key`, tự động hủy toàn bộ phiên cũ.

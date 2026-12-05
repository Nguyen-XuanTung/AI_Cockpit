# AI Cockpit Companion (Windows)

Ứng dụng khay hệ thống gọn nhẹ cho Windows giúp đồng bộ hạn mức Google Antigravity CLI chính thức (`agy.exe`) về bảng điều khiển AI Cockpit mà không cần mở terminal mỗi ngày.

## Cách cài đặt nhanh

1. Giải nén `AI-Cockpit-Companion-Windows-x64.zip`.
2. Nhấn chuột phải vào `install.ps1` chọn **Run with PowerShell** (hoặc chạy trực tiếp `AICockpitCompanion.exe` ở chế độ portable).
3. Trong giao diện Companion, dán URL dashboard và mã ghép nối lấy từ mục **Kết nối** trên AI Cockpit.
4. Nhấn **Thêm hồ sơ OS Keyring chính thức...** để đồng bộ phiên đang đăng nhập trong Antigravity CLI chính thức (`agy.exe`, dùng OS Keyring của Google).

## Chế độ an toàn mặc định và bảo mật (v1.0.2)

- Mặc định sử dụng CLI nguyên bản `agy.exe usage --json` với kho credential OS Keyring chính thức của Google, không đọc hoặc trích xuất file token OAuth.
- Truy vấn `/credits` (`EnableCreditsQuery`) và chế độ đa hồ sơ file thử nghiệm (`--enable-experimental-file-profiles`) đều **tắt mặc định** để tuân thủ chặt chẽ điều khoản dịch vụ.
- Đối chiếu danh tính tài khoản theo 3 trạng thái (`Match`, `Mismatch`, `Unknown`): giải mã JWT không có xác minh chữ ký JWKS luôn đánh dấu `Unverified`, và hệ thống không tự ghi đè credential hay lịch sử nếu danh tính ở trạng thái `Mismatch` hoặc `Unknown`.
- Toàn bộ trạng thái cục bộ nếu có được lưu nguyên tử (`WriteThrough` + `File.Replace`) và mã hóa DPAPI (`CurrentUser`) trong `%LOCALAPPDATA%\AICockpitCompanion`.
- Bắt buộc HTTPS cho production, ký mọi request đồng bộ bằng ECDSA P-256 (`X-Sync-Signature`) kèm nonce chống phát lại và giữ định danh mờ `acp:<uuid>`.
- Để gỡ cài đặt hoàn toàn và xóa dữ liệu cục bộ, chạy `uninstall.ps1` hoặc gỡ trong Windows Settings > Apps.

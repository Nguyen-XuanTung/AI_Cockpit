# AI Cockpit Companion (Windows)

Ứng dụng khay hệ thống gọn nhẹ cho Windows giúp đồng bộ hạn mức Google Antigravity CLI chính thức (`agy.exe`) về bảng điều khiển AI Cockpit mà không cần mở terminal mỗi ngày.

## Cách cài đặt nhanh

1. Giải nén `AI-Cockpit-Companion-Windows-x64.zip`.
2. Nhấn chuột phải vào `install.ps1` chọn **Run with PowerShell** (hoặc chạy trực tiếp `AICockpitCompanion.exe` ở chế độ portable).
3. Trong giao diện Companion, dán URL dashboard và mã ghép nối lấy từ mục **Kết nối** trên AI Cockpit.
4. Sau khi ghép nối thành công, nhấn **Thêm tài khoản Google** ngay trên web AI Cockpit hoặc LifeHub (hoặc nút trong ứng dụng Companion) để mở đăng nhập Google chính thức trong trình duyệt qua `agy.exe acp`.

## Chế độ an toàn mặc định và bảo mật (v1.1.0)

- Chỉ sử dụng CLI nguyên bản `agy.exe acp --disable-telemetry`, `agy.exe usage --json` và `agy.exe -p /credits --output-format json` với kho credential OS Keyring chính thức của Google; không đọc hoặc trích xuất file token OAuth.
- Khi nhận diện gói qua `_meta.antigravity.tier` của `agy.exe acp` (`session/new`), dữ liệu được gắn `planSource = provider_verified`; email nhận diện được dùng để tạo khóa định danh mờ `acp:g-<hash>`.
- Truy vấn `/credits` tích hợp bộ ngắt mạch tự động (tạm nghỉ nếu gặp lỗi liên tiếp), còn chế độ đa hồ sơ file thử nghiệm vẫn **tắt mặc định** để tuân thủ điều khoản dịch vụ.
- Vì Antigravity CLI dùng một OS Keyring chung trên mỗi user Windows, khi bạn kết nối Gmail mới từ web hoặc Companion, các Gmail trước đó được đánh dấu `switched_away` trên server để giữ nguyên hạn mức đã lưu cho tới khi bạn nhấn **Kết nối lại** đúng email đó.
- Đối chiếu danh tính tài khoản theo 3 trạng thái (`Match`, `Mismatch`, `Unknown`): giải mã JWT không có xác minh chữ ký JWKS luôn đánh dấu `Unverified`, và hệ thống không tự ghi đè dữ liệu nếu danh tính bị `Mismatch` hoặc `Unknown`.
- Toàn bộ trạng thái cục bộ nếu có được lưu nguyên tử (`WriteThrough` + `File.Replace`) và mã hóa DPAPI (`CurrentUser`) trong `%LOCALAPPDATA%\AICockpitCompanion`.
- Bắt buộc HTTPS cho production, ký mọi request đồng bộ bằng ECDSA P-256 (`X-Sync-Signature`) kèm nonce chống phát lại và giữ định danh mờ `acp:g-<hash>`.
- Để gỡ cài đặt hoàn toàn và xóa dữ liệu cục bộ, chạy `uninstall.ps1` hoặc gỡ trong Windows Settings > Apps.

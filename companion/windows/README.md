# AI Cockpit Companion (Windows)

Ứng dụng khay hệ thống gọn nhẹ cho Windows giúp đồng bộ hạn mức Google Antigravity CLI chính thức (`agy.exe`) về bảng điều khiển AI Cockpit mà không cần mở terminal mỗi ngày.

## Cách cài đặt nhanh

1. Giải nén `AI-Cockpit-Companion-Windows-x64.zip`.
2. Nhấn chuột phải vào `install.ps1` chọn **Run with PowerShell** (hoặc chạy trực tiếp `AICockpitCompanion.exe` ở chế độ portable).
3. Trong giao diện Companion, dán URL dashboard và mã ghép nối lấy từ mục **Kết nối** trên AI Cockpit.
4. Nhấn **Thêm tài khoản Google...** để mở luồng đăng nhập trình duyệt chính thức của Google Antigravity CLI cho từng tài khoản.

## Bảo mật cục bộ

- Toàn bộ token OAuth của từng hồ sơ được mã hóa bằng Windows DPAPI (`CurrentUser`) trong `%LOCALAPPDATA%\AICockpitCompanion\profiles`.
- Không gửi token Google lên Cloudflare hoặc LifeHub.
- Để gỡ cài đặt hoàn toàn và xóa dữ liệu DPAPI cục bộ, chạy `uninstall.ps1` hoặc gỡ trong Windows Settings > Apps.

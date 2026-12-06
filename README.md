# AI Cockpit

Bảng điều khiển cá nhân theo dõi hạn mức sử dụng Google Antigravity, số dư Google AI Credits và các gói tài khoản Google AI (Free, Pro, Ultra), hỗ trợ đồng bộ nhiều thiết bị và tích hợp trực tiếp vào LifeHub.

## Tính năng chính

- Quản lý tập trung nhiều tài khoản Google (không giới hạn ở 10 tài khoản) với tên hiển thị, nhóm, màu nhận diện, thẻ, ghi chú, định danh mờ `acp:<uuid>` (không lộ email khi tắt chia sẻ) và thứ tự tùy chỉnh.
- Truy vấn hạn mức Antigravity bằng Google Antigravity CLI nguyên bản (`agy.exe usage --json`) ở chế độ an toàn mặc định: sử dụng kho credential chính thức của Google (OS Keyring), không đọc hoặc trích xuất file token OAuth. Các tài khoản Google bổ sung có thể theo dõi qua nhập snapshot thủ công trên web hoặc dùng CLI chính thức.
- Phân tách rõ các nhóm dữ liệu: Antigravity Quota (5 giờ và tuần theo nhóm mô hình), Google AI Credits, Gemini Web (nhập thủ công) và Gemini API (Google Cloud).
- Hiển thị thời điểm reset theo múi giờ Việt Nam (`Asia/Ho_Chi_Minh`) kèm đếm ngược và phân biệt rõ dữ liệu trực tiếp, dữ liệu đệm khi máy Windows tắt và dữ liệu thủ công.
- Biểu đồ lịch sử 24 giờ, 7 ngày, 30 ngày, ghi nhận các lần reset quan sát được và xuất JSON/CSV an toàn.
- Tích hợp LifeHub qua API phiên bản `v1`, SSO một lần và Web Push tôn trọng giờ yên tĩnh.

## Giao diện thực tế (Dữ liệu mẫu kiểm thử)

![Tổng quan AI Cockpit trên máy tính](docs/screenshots/cockpit-overview-desktop-light.png)

![Danh sách tài khoản chế độ tối](docs/screenshots/cockpit-accounts-desktop-dark.png)

## Kiến trúc tổng quan

1. `src/shared`: Kiểu dữ liệu, schema Zod, chuẩn hóa múi giờ Việt Nam, adapter nhà cung cấp quota (`antigravityCliProvider`, `manualQuotaProvider`, `geminiApiProvider`) và bộ đánh giá cảnh báo.
2. `src/worker`: Cloudflare Worker + D1 REST API (`/api/v1/*`), mở truy cập trực tiếp cho bảng điều khiển kèm kiểm tra Origin chống CSRF, liên kết dịch vụ LifeHub, xác thực thiết bị Companion bằng chữ ký ECDSA P-256 chống phát lại và dọn dẹp dữ liệu định kỳ.
3. `src/client`: Giao diện React + Vite + Tailwind CSS cho desktop và điện thoại (chế độ sáng/tối).
4. `companion/windows`: Ứng dụng khay hệ thống Windows gọn nhẹ biên dịch từ C# (.NET Framework), mặc định chạy `agy.exe usage --json` với OS Keyring chính thức của Google và chỉ lưu trạng thái cục bộ tối thiểu.

## Cài đặt và sử dụng nhanh

1. Mở dashboard web AI Cockpit hoặc mở mục **AI Cockpit** trong LifeHub.
2. Tải gói `AI-Cockpit-Companion-Windows-x64.zip` từ GitHub Releases, giải nén và chạy `install.ps1` (hoặc chạy trực tiếp `AICockpitCompanion.exe`).
3. Tại mục **Kết nối** trên dashboard, nhấn **Tạo mã ghép nối** và nhập vào Windows Companion.
4. Trong Windows Companion, nhấn **Thêm hồ sơ OS Keyring chính thức...** để gắn hồ sơ với `agy.exe` qua OS Keyring chính thức của Google (đăng nhập bằng `agy auth login` nếu chưa đăng nhập). Các tài khoản Google khác có thể tạo và cập nhật bằng **Nhập snapshot thủ công** ngay trên web dashboard.

Chi tiết vận hành xem tại [Hướng dẫn sử dụng (Tiếng Việt)](docs/USER_GUIDE_VI.md).

## Giới hạn của nguồn quota

- Google hiện không cung cấp REST API đám mây công khai cho hạn mức tiêu dùng Antigravity cá nhân. Khi máy Windows tắt, dashboard và LifeHub hiển thị bản đệm gần nhất kèm nhãn dữ liệu cũ và đếm ngược đến mốc reset đã biết.
- `agy usage --json` trả về phần trăm còn lại (`remaining_fraction`) theo nhóm mô hình và mốc reset, không cung cấp tổng số token tối đa.
- `agy usage --json` phân biệt được nhóm Free (chỉ có chu kỳ tuần) với nhóm trả phí (`paid`, có chu kỳ 5 giờ và mô hình đối tác), nhưng không phân tách tự động giữa Google AI Pro và Ultra 5x/20x; người dùng có thể chọn gói trực tiếp trên giao diện (nhãn tự khai báo được giữ ưu tiên).
- `agy.exe` (`v1.5.25`) chạy mặc định ở chế độ chỉ đọc (`agy usage --json`) với kho credential OS Keyring chính thức của Google; truy vấn `/credits` và chế độ đa hồ sơ file thử nghiệm đều tắt mặc định do Google chưa xác nhận hỗ trợ chính thức trong điều khoản/tài liệu công khai. Khi đối chiếu danh tính tài khoản, hệ thống phân biệt 3 trạng thái `Match`, `Mismatch` và `Unknown`, không tự động ghi đè khi không xác định được danh tính. Chi tiết xem tại [Báo cáo xử lý kiểm toán độc lập](docs/INDEPENDENT_AUDIT_RESOLUTION.md).
- `gemini.google.com` bản web tiêu dùng chưa có API công khai nên tách riêng ở mục nhập thủ công.

Xem phân tích đầy đủ tại [Nghiên cứu nguồn quota](docs/QUOTA_PROVIDER_RESEARCH.md).

## Tài liệu chi tiết

- [Báo cáo xử lý kiểm toán độc lập (v1.0.2)](docs/INDEPENDENT_AUDIT_RESOLUTION.md)
- [Kiến trúc hệ thống](docs/ARCHITECTURE.md)
- [Đánh giá bảo mật](docs/SECURITY_REVIEW.md)
- [Nghiên cứu nguồn quota](docs/QUOTA_PROVIDER_RESEARCH.md)
- [Tích hợp LifeHub](docs/LIFEHUB_INTEGRATION.md)
- [Báo cáo kiểm thử](docs/TEST_REPORT.md)
- [Hướng dẫn triển khai](docs/DEPLOYMENT.md)
- [Hướng dẫn sử dụng](docs/USER_GUIDE_VI.md)

## Giấy phép và ghi nhận

Mã nguồn AI Cockpit phát hành theo giấy phép [MIT](LICENSE).

Dự án tham khảo khái niệm về phân nhóm mô hình, phát hiện dữ liệu cũ và lưu lịch sử quota từ `jlcodes99/vscode-antigravity-cockpit` (giấy phép MIT). Toàn bộ cơ chế xác thực và truy vấn quota trong AI Cockpit được viết mới hoàn toàn dựa trên giao diện dòng lệnh chính thức `agy` của Google Antigravity và không tái sử dụng mã nguồn hoặc bí mật OAuth từ `cockpit-tools` (CC BY-NC-SA 4.0).

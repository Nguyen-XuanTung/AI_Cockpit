# AI Cockpit

Bảng điều khiển cá nhân theo dõi hạn mức sử dụng Google Antigravity, số dư Google AI Credits và các gói tài khoản Google AI (Free, Pro, Ultra), hỗ trợ đồng bộ nhiều thiết bị và tích hợp trực tiếp vào LifeHub.

## Tính năng chính

- Quản lý tập trung nhiều tài khoản Google với tên hiển thị, email (tùy chọn ẩn/hiện trên đám mây), nhóm, màu nhận diện, thẻ, ghi chú, định danh mờ `acp:<hash>` và thứ tự tùy chỉnh.
- Kết nối trực tiếp qua luồng đăng nhập Google chính thức trên trình duyệt bằng Antigravity CLI ACP (`agy.exe acp --disable-telemetry`) ngay khi nhấn **Thêm tài khoản Google** trên web AI Cockpit hoặc LifeHub: tự động nhận diện email, gói đăng ký (`Free`, `Pro`, `Ultra` qua `_meta.antigravity.tier`) với trạng thái xác minh `provider_verified`, cùng hạn mức (`agy.exe usage --json`) và số dư `Google AI Credits` (`agy.exe -p /credits --output-format json`).
- Mặc định chỉ dùng kho credential OS Keyring chính thức của Google, không đọc/trích xuất file token OAuth và không bật chế độ đa hồ sơ file thử nghiệm. Khi chuyển sang tài khoản Gmail khác, tài khoản trước đó tự chuyển sang `switched_away` và vẫn giữ nguyên hạn mức, gói và mốc reset gần nhất đã đồng bộ.
- Xác thực truy cập fail-closed (`401` mặc định) thông qua LifeHub SSO một bước (`/api/ai-cockpit/sso-start`) hoặc Google OIDC (`@react`/`GIS` + xác minh RS256 JWKS trên Worker), không cần nhập mã truy cập riêng khi dùng cùng LifeHub.
- Phân tách rõ các nhóm dữ liệu: Antigravity Quota (5 giờ và tuần theo nhóm mô hình), Google AI Credits, Gemini Web (nhập thủ công) và Gemini API (Google Cloud).
- Hiển thị thời điểm reset theo múi giờ Việt Nam (`Asia/Ho_Chi_Minh`) kèm đếm ngược và phân biệt rõ dữ liệu trực tiếp, dữ liệu đệm khi máy Windows tắt và dữ liệu thủ công.
- Biểu đồ lịch sử 24 giờ, 7 ngày, 30 ngày, ghi nhận các lần reset quan sát được và xuất JSON/CSV an toàn.
- Tích hợp LifeHub qua API phiên bản `v1`, SSO một lần và Web Push tôn trọng giờ yên tĩnh.

## Giao diện thực tế (Dữ liệu mẫu kiểm thử)

![Tổng quan AI Cockpit trên máy tính](docs/screenshots/cockpit-overview-desktop-light.png)

![Danh sách tài khoản chế độ tối](docs/screenshots/cockpit-accounts-desktop-dark.png)

## Kiến trúc tổng quan

1. `src/shared`: Kiểu dữ liệu, schema Zod, chuẩn hóa múi giờ Việt Nam, adapter nhà cung cấp quota (`antigravityCliProvider`, `manualQuotaProvider`, `geminiApiProvider`) và bộ đánh giá cảnh báo.
2. `src/worker`: Cloudflare Worker + D1 REST API (`/api/v1/*`), xác thực fail-closed qua session LifeHub SSO / Google OIDC kèm CSRF double-submit và kiểm tra Origin, liên kết dịch vụ LifeHub, hàng đợi lệnh Web-to-Companion (`/api/v1/devices/commands`), xác thực thiết bị Companion bằng chữ ký ECDSA P-256 chống phát lại và dọn dẹp dữ liệu định kỳ.
3. `src/client`: Giao diện React + Vite + Tailwind CSS cho desktop và điện thoại (chế độ sáng/tối).
4. `companion/windows`: Ứng dụng khay hệ thống Windows gọn nhẹ biên dịch từ C# (.NET Framework), mặc định chạy `agy.exe usage --json` với OS Keyring chính thức của Google và chỉ lưu trạng thái cục bộ tối thiểu.

## Cài đặt và sử dụng nhanh

1. Mở dashboard web AI Cockpit (tự động chuyển SSO qua LifeHub hoặc đăng nhập Google OIDC) hoặc mở mục **AI Cockpit** ngay trong LifeHub.
2. Tải gói `AI-Cockpit-Companion-Windows-x64.zip` (`v1.1.0`) từ GitHub Releases, giải nén và chạy `install.ps1` (hoặc chạy trực tiếp `AICockpitCompanion.exe`).
3. Nhấn **Thêm tài khoản Google** trên dashboard (hoặc mục **Kết nối** -> **Tạo mã ghép nối**) để hoàn tất ghép nối Windows Companion một lần duy nhất (`WIN-XXXXX-XXXXX`).
4. Sau khi Companion trực tuyến, nhấn **Thêm tài khoản Google** -> **Mở đăng nhập Google trên trình duyệt**, chọn Gmail chính thức và xác nhận. AI Cockpit tự nhận diện email, gói và hạn mức Antigravity; lặp lại cho các tài khoản tiếp theo.

Chi tiết vận hành xem tại [Hướng dẫn sử dụng (Tiếng Việt)](docs/USER_GUIDE_VI.md).

## Giới hạn của nguồn quota

- Google hiện không cung cấp REST API đám mây công khai cho hạn mức tiêu dùng Antigravity cá nhân. Khi máy Windows tắt, dashboard và LifeHub hiển thị bản đệm gần nhất kèm nhãn dữ liệu cũ và đếm ngược đến mốc reset đã biết.
- `agy.exe` dùng duy nhất kho credential OS Keyring toàn cục theo tài khoản Windows (không hỗ trợ đa hồ sơ độc lập chính thức và thử nghiệm bằng biến môi trường riêng tư không được áp dụng mặc định). Vì vậy Companion chỉ đồng bộ trực tiếp tài khoản đang đăng nhập gần nhất trên OS Keyring; các tài khoản Google đã kết nối trước đó được giữ lại nguyên vẹn hạn mức ở trạng thái `switched_away` cho tới khi người dùng nhấn **Kết nối lại** để làm mới.
- `agy usage --json` trả về phần trăm còn lại (`remaining_fraction`) theo nhóm mô hình và mốc reset, không cung cấp tổng số token tối đa.
- Gói dịch vụ (`Free`, `Pro`, `Ultra`) được đọc từ `_meta.antigravity.tier` qua `agy.exe acp --disable-telemetry` (`session/new`) ở mức `provider_verified` khi phiên CLI hợp lệ; trường hợp chưa mở được phiên ACP sẽ suy đoán từ cửa sổ `usage` (`free`/`paid`) hoặc cho phép người dùng bổ sung thủ công.
- `agy.exe` (`v1.5.25`) chạy với `--disable-telemetry`, không đọc/trích xuất token OAuth và không gửi prompt suy luận LLM để đo quota; `/credits` chạy qua `agy -p /credits --output-format json` với bộ ngắt mạch tự động khi gặp lỗi liên tiếp. Chi tiết xem tại [Báo cáo xử lý kiểm toán độc lập](docs/INDEPENDENT_AUDIT_RESOLUTION.md).
- `gemini.google.com` bản web tiêu dùng chưa có API công khai nên tách riêng ở mục nhập thủ công.

Xem phân tích đầy đủ tại [Nghiên cứu nguồn quota](docs/QUOTA_PROVIDER_RESEARCH.md).

## Tài liệu chi tiết

- [Báo cáo xử lý kiểm toán độc lập](docs/INDEPENDENT_AUDIT_RESOLUTION.md)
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

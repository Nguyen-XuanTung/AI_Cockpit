# Hướng dẫn sử dụng AI Cockpit

## 1. Cách mở AI Cockpit
Bạn có thể mở trực tiếp tại địa chỉ web của AI Cockpit trên máy tính, iPhone hoặc Android, hoặc mở mục **AI Cockpit** ngay trong thanh điều hướng của LifeHub.

## 2. Cách thêm tài khoản Google (Chế độ an toàn mặc định v1.0.2)
1. **Cách khuyến nghị (CLI nguyên bản + OS Keyring chính thức)**: Mở **AI Cockpit Companion** từ khay hệ thống Windows, nhấn **Thêm hồ sơ OS Keyring chính thức...**, đặt tên gợi nhớ rồi chạy `agy auth login` nếu máy chưa đăng nhập Google trong Antigravity CLI. Companion chạy `agy.exe usage --json` trực tiếp trên kho credential chính thức của Google và không trích xuất hay lưu lại file token OAuth.
2. **Cách thủ công cho nhiều tài khoản (5 đến 10+ tài khoản)**: Trên web AI Cockpit (hoặc mục **AI Cockpit** trong LifeHub), nhấn **Thêm tài khoản** để tạo mục theo dõi mới, sau đó cập nhật phần trăm còn lại (`5 giờ`, `Tuần`), gói dịch vụ và hạn mức bằng nút **Nhập snapshot thủ công** sau khi kiểm tra tài khoản tương ứng bằng CLI chính thức hoặc giao diện Google.

## 3. Cách theo dõi nhiều tài khoản an toàn
Do Google chưa xác nhận hỗ trợ chính thức cho việc đọc và lưu lại file token OAuth nhiều hồ sơ (`AGY_CLI_FORCE_FILE_TOKEN_STORAGE`), chế độ đa hồ sơ file thử nghiệm được **tắt mặc định** kể từ bản `v1.0.2`. Bạn nên dùng tối đa 1 hồ sơ đồng bộ tự động gắn với OS Keyring chính thức trên Windows Companion và cập nhật các tài khoản còn lại bằng **Nhập snapshot thủ công** để tuân thủ chặt chẽ điều khoản dịch vụ.

## 4. Xác nhận danh tính và bảo vệ chống ghi đè nhầm
AI Cockpit mở trực tiếp không yêu cầu mã truy cập riêng (quyền đăng nhập cá nhân được quản lý tại LifeHub), còn kho credential chính thức của `agy.exe` trên Windows tự duy trì khi còn hiệu lực. Khi cập nhật hoặc xác thực lại, hệ thống kiểm tra danh tính theo 3 trạng thái (`Match`, `Mismatch`, `Unknown`): mọi trường hợp lệch tài khoản (`Mismatch`) đều bị chặn tự động, và mọi trường hợp thiếu dữ liệu đối chiếu hoặc chưa xác minh chữ ký (`Unknown` / `Unverified`) đều giữ nguyên cấu hình cũ và yêu cầu bạn xác nhận tường minh trước khi lưu.

## 5. Cách xem quota và giờ reset
Mở **Tổng quan** hoặc **Tài khoản** để xem đồng thời nhiều tài khoản với thanh phần trăm còn lại cho từng nhóm mô hình (`5 giờ` và `Tuần`), số dư `Google AI Credits` tách riêng và giờ reset đã quy đổi sang giờ Việt Nam kèm bộ đếm ngược.

## 6. Cách nhận thông báo
AI Cockpit đẩy thông báo qua Web Push của LifeHub khi hạn mức xuống dưới 20%, dưới 10%, về 0%, khi quan sát được reset hoặc khi có tài khoản cần đăng nhập lại. Bạn có thể bật/tắt chi tiết từng loại cho mỗi tài khoản trong trang chi tiết tài khoản và cài đặt giờ yên tĩnh trong LifeHub.

## 7. Cách sử dụng trên iPhone và Android
Mở LifeHub (hoặc AI Cockpit) trên Safari (iPhone) hoặc Chrome (Android), chọn **Thêm vào Màn hình chính** để dùng như ứng dụng PWA. Bạn có thể mở thẳng AI Cockpit mà không cần nhập thêm mã truy cập riêng.

## 8. Cách cài Windows Companion
1. Tải `AI-Cockpit-Companion-Windows-x64.zip` từ mục Releases trên GitHub.
2. Giải nén và chạy `install.ps1` (chuột phải chọn Run with PowerShell).
3. Mở **Kết nối** trên web AI Cockpit hoặc LifeHub, bấm **Tạo mã ghép nối** (`WIN-XXXXX-XXXXX`), nhấn sao chép và dán mã cùng URL HTTPS vào cửa sổ Companion.
4. Bật tùy chọn **Khởi động cùng Windows** để Companion tự chạy nền dưới khay hệ thống, không cần mở terminal mỗi ngày.

## 9. Điều gì xảy ra khi máy tính tắt?
Khi máy Windows tắt, Companion tạm dừng truy vấn `agy.exe`. Dashboard trên iPhone, Android và LifeHub vẫn mở bình thường, hiển thị dữ liệu đệm gần nhất kèm nhãn **Dữ liệu đệm cũ** và vẫn tiếp tục đếm ngược tới mốc thời gian reset đã biết.

## 10. Cách xóa, khôi phục tài khoản và thu hồi quyền
- Khi bấm xóa tài khoản trên web, tài khoản chuyển vào mục **Tài khoản đã xóa** để có thể **Khôi phục** (Companion sẽ không tự đồng bộ lại tài khoản đó). Để xóa hẳn dữ liệu lịch sử và chặn đồng bộ vĩnh viễn, chọn **Xóa vĩnh viễn**.
- Khi bấm **Xóa hồ sơ cục bộ** trong Windows Companion, token DPAPI trên máy Windows bị xóa còn dữ liệu lịch sử trên web được giữ lại ở trạng thái **Đã ngắt kết nối**.
- Để ngắt hoàn toàn một máy Windows: nhấn **Thu hồi** tại mục **Kết nối** trên web hoặc chạy `uninstall.ps1` trên máy Windows để gỡ cài đặt và xóa toàn bộ dữ liệu cục bộ.

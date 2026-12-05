# Hướng dẫn sử dụng AI Cockpit

## 1. Cách mở AI Cockpit
Bạn có thể mở trực tiếp tại địa chỉ web của AI Cockpit trên máy tính, iPhone hoặc Android, hoặc mở mục **AI Cockpit** ngay trong thanh điều hướng của LifeHub.

## 2. Cách thêm tài khoản Gmail
1. Mở **AI Cockpit Companion** từ khay hệ thống Windows (hoặc Start Menu). Ứng dụng tự phát hiện `agy.exe` nếu đã cài sẵn; nếu chưa, nhấn liên kết cài đặt Antigravity CLI chính thức ngay dưới thanh trạng thái.
2. Nhấn **Thêm tài khoản Google...** và đặt tên gợi nhớ (ví dụ: Ultra Chính, Pro Phụ 1).
3. Trình duyệt mặc định sẽ mở màn hình đăng nhập Google chính thức của `agy.exe`. Hãy chọn tài khoản Gmail bạn muốn thêm và cấp quyền.
4. Nếu hoàn tất thành công (và không trùng với hồ sơ đã có), Companion lưu phiên cục bộ bằng Windows DPAPI và đồng bộ hạn mức lên dashboard sau vài giây. Nếu bạn hủy giữa chừng, không có hồ sơ rác nào bị tạo thêm.

## 3. Cách thêm nhiều tài khoản (5 đến 10+ tài khoản)
Lặp lại bước **Thêm tài khoản Google...** cho từng tài khoản. Mỗi tài khoản được giữ trong một hồ sơ tách biệt nên không làm mất đăng nhập của tài khoản trước đó và không ảnh hưởng tới tài khoản đang mở trong Antigravity IDE.

## 4. Có cần đăng nhập lại hoặc lo ghi đè nhầm tài khoản?
Không. Cả phiên đăng nhập web (30 ngày) và token từng tài khoản trên Windows Companion đều tự duy trì và tự làm mới khi còn hiệu lực. Khi nhấn **Xác thực lại**, Companion staging phiên đăng nhập mới trong thư mục tách biệt trước khi ghi đè nên luôn giữ nguyên credential cũ nếu bạn hủy, đồng thời chặn ghi đè nếu bạn vô tình chọn nhầm một Gmail khác.

## 5. Cách xem quota và giờ reset
Mở **Tổng quan** hoặc **Tài khoản** để xem đồng thời nhiều tài khoản với thanh phần trăm còn lại cho từng nhóm mô hình (`5 giờ` và `Tuần`), số dư `Google AI Credits` tách riêng và giờ reset đã quy đổi sang giờ Việt Nam kèm bộ đếm ngược.

## 6. Cách nhận thông báo
AI Cockpit đẩy thông báo qua Web Push của LifeHub khi hạn mức xuống dưới 20%, dưới 10%, về 0%, khi quan sát được reset hoặc khi có tài khoản cần đăng nhập lại. Bạn có thể bật/tắt chi tiết từng loại cho mỗi tài khoản trong trang chi tiết tài khoản và cài đặt giờ yên tĩnh trong LifeHub.

## 7. Cách sử dụng trên iPhone và Android
Mở LifeHub (hoặc AI Cockpit) trên Safari (iPhone) hoặc Chrome (Android), chọn **Thêm vào Màn hình chính** để dùng như ứng dụng PWA. Bạn cũng có thể tạo mã liên kết một lần trong mục **Cài đặt** để đăng nhập nhanh trên điện thoại.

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

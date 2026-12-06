# Hướng dẫn sử dụng AI Cockpit

## 1. Cách mở AI Cockpit và đăng nhập
Bạn có thể mở trực tiếp AI Cockpit trên máy tính, iPhone hoặc Android, hoặc mở mục **AI Cockpit** ngay trong thanh điều hướng của LifeHub. AI Cockpit sử dụng xác thực fail-closed mặc định thông qua phiên SSO từ LifeHub (tự động đăng nhập 1 lần không cần nhập thêm mã truy cập riêng) hoặc nút đăng nhập Google OIDC khi mở độc lập.

## 2. Cách thêm tài khoản Google (v1.1.0)
1. **Lần đầu thiết lập Windows Companion (1 lần duy nhất)**: Tải `AI-Cockpit-Companion-Windows-x64.zip` (`v1.1.0`), giải nén và mở `AICockpitCompanion.exe` (hoặc chạy `install.ps1`), sau đó dán mã ghép nối `WIN-XXXXX-XXXXX` từ mục **Kết nối** (hoặc trực tiếp trong hộp thoại **Thêm tài khoản Google**).
2. **Thêm từng tài khoản Google trực tiếp trên web**: Trên Tổng quan AI Cockpit (hoặc trang AI Cockpit trong LifeHub), nhấn **Thêm tài khoản Google** rồi chọn **Mở đăng nhập Google trên trình duyệt**. Windows Companion gọi luồng đăng nhập OAuth chính thức của `agy.exe acp`, tự nhận diện email, gói (`Free`, `Pro`, `Ultra` qua ACP) và hạn mức hiện tại rồi gửi về dashboard mà không đọc file token OAuth.
3. **Lặp lại cho 5 đến 10 tài khoản**: Khi kết nối Gmail tiếp theo, tài khoản vừa thêm trở thành phiên đang hoạt động trên OS Keyring của Windows, còn các Gmail thêm trước đó chuyển sang trạng thái **Đã chuyển tài khoản CLI (`switched_away`)** và vẫn giữ nguyên hạn mức, gói và giờ reset đã đồng bộ gần nhất.

## 3. Làm mới, kết nối lại và giới hạn đa tài khoản của Google
Do Antigravity CLI dùng kho credential OS Keyring toàn cục theo tài khoản Windows và Google chưa hỗ trợ API đọc đồng thời nhiều hồ sơ ở chế độ nền, Companion chỉ đồng bộ trực tiếp tài khoản đang hoạt động gần nhất trên OS Keyring. Khi muốn cập nhật số liệu mới cho một tài khoản đang ở trạng thái **Đã chuyển tài khoản CLI**, nhấn nút **Kết nối lại** trên thẻ tài khoản đó và chọn đúng Gmail tương ứng (hệ thống tự chặn nếu chọn nhầm email khác). Ngoài ra vẫn có **Cập nhật thủ công** để ghi nhận Gemini Web hoặc bổ sung nhanh khi không ngồi trước máy Windows.

## 4. Xác nhận danh tính và bảo vệ chống ghi đè nhầm
Hệ thống đối chiếu danh tính theo 3 trạng thái (`Match`, `Mismatch`, `Unknown`). Khi nhấn **Kết nối lại**, nếu người dùng chọn sai Gmail (`Mismatch`), thao tác bị từ chối với mã `IDENTITY_MISMATCH` và dữ liệu cũ được giữ nguyên. Nếu thiếu dữ liệu đối chiếu (`Unknown`), Companion không tự ghi đè vào tài khoản cũ.

## 5. Cách xem quota và giờ reset
Mở **Tổng quan** hoặc **Tài khoản** để xem đồng thời nhiều tài khoản với thanh phần trăm còn lại cho từng nhóm mô hình (`5 giờ` và `Tuần`), số dư `Google AI Credits` tách riêng và giờ reset đã quy đổi sang giờ Việt Nam kèm bộ đếm ngược.

## 6. Cách nhận thông báo
AI Cockpit đẩy thông báo qua Web Push của LifeHub khi hạn mức xuống dưới 20%, dưới 10%, về 0%, khi quan sát được reset hoặc khi có tài khoản cần đăng nhập lại. Bạn có thể bật/tắt chi tiết từng loại cho mỗi tài khoản trong trang chi tiết tài khoản và cài đặt giờ yên tĩnh trong LifeHub.

## 7. Cách sử dụng trên iPhone và Android
Mở LifeHub (hoặc AI Cockpit) trên Safari (iPhone) hoặc Chrome (Android), chọn **Thêm vào Màn hình chính** để dùng như ứng dụng PWA. Khi bấm vào AI Cockpit từ LifeHub, phiên đăng nhập được chuyển tiếp an toàn qua SSO một bước. Bạn có thể xem toàn bộ tài khoản, gửi lệnh **Làm mới** / **Kết nối lại** tới máy Windows ở nhà và quản lý danh sách mọi lúc.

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

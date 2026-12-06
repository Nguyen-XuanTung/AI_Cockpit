# Nghiên cứu nguồn Quota (Quota Provider Research)

## 1. Các nguồn đã kiểm tra

### Dự án tham khảo 1: `jlcodes99/cockpit-tools`
- Commit kiểm tra: `2d70a5b70016e8797ac3444d7bf02bea0c07fe84` (cập nhật `2026-12-05T05:39:00Z`)
- Giấy phép trong repository: `CC BY-NC-SA 4.0` (`README.en.md`: chỉ cho phép sử dụng phi thương mại kèm nghĩa vụ chia sẻ tương tự).
- Tệp đã kiểm tra:
  - `crates/cockpit-core/src/modules/oauth.rs`
  - `crates/cockpit-core/src/modules/quota.rs`
  - `crates/cockpit-core/src/models/quota.rs`
  - `src-tauri/src/modules/antigravity_cli_quota.rs`
  - `src-tauri/src/modules/t3code_antigravity_identity.rs`
- Đánh giá tuân thủ:
  - Module OAuth cũ gắn cứng `CLIENT_ID` và `CLIENT_SECRET` của ứng dụng khác cùng header giả lập `User-Agent` để gọi endpoint nội bộ. Phương thức này bị loại bỏ hoàn toàn và không tái sử dụng.
  - Module mới hơn (`antigravity_cli_quota.rs`) gọi binary chính thức `agy` (`>= 1.5.22`) bằng cờ `-p /credits` và `usage --json`, đồng thời dùng `AGY_CLI_FORCE_FILE_TOKEN_STORAGE=1` kết hợp `HOME` / `USERPROFILE` / `GEMINI_HOME` tách biệt để chạy nhiều hồ sơ.
  - Chính sách của AI Cockpit: không sao chép mã nguồn từ `cockpit-tools` (tránh xung đột giấy phép CC BY-NC-SA 4.0 và tránh tiêm token OAuth trích xuất từ ngoài). Thay vào đó, Windows Companion tự khởi chạy chính `agy.exe` nguyên bản để người dùng đăng nhập trực tiếp qua trình duyệt.

### Dự án tham khảo 2: `jlcodes99/vscode-antigravity-cockpit`
- Commit kiểm tra: `14d40df3771d399a0596221351852bcc721b423a` (cập nhật `2026-11-12T08:56:56Z`)
- Giấy phép: `MIT` (`LICENSE`)
- Tệp đã kiểm tra: `src/engine/local_quota.ts`, `src/engine/hunter.ts`, `src/shared/cloudcode_base.ts`, `src/auto_trigger/oauth_service.ts`.
- Đánh giá tuân thủ:
  - Các phần quét tiến trình nội bộ (`hunter.ts`), gọi endpoint riêng tư `cloudcode` và tự gửi prompt đánh thức (`trigger_service.ts`) bị loại bỏ hoàn toàn.
  - Chỉ tham khảo khái niệm gộp biến thể mô hình dùng chung cửa sổ reset, đánh dấu snapshot cũ (`stale`) và lưu lịch sử thay đổi phần trăm.

### Tài liệu chính thức của Google và kiểm thử thực tế `agy.exe`
- Tài liệu chính thức đã đọc trực tiếp:
  - `https://antigravity.google/docs/plans.md`
  - `https://antigravity.google/pricing`
  - `https://antigravity.google/docs/install.md`
  - `https://antigravity.google/docs/cli/reference.md`
  - `https://antigravity.google/docs/cli/headless.md`
  - `https://antigravity.google/docs/cli/commands/usage.md`
  - `https://antigravity.google/docs/cli/commands/credits.md`
  - `https://antigravity.google/docs/faq.md`
- Trích dẫn quy định sử dụng hợp lệ từ `https://antigravity.google/docs/faq.md`:
  - Không được dùng token OAuth hoặc quyền lợi Antigravity trực tiếp bên trong phần mềm bên thứ ba ngoài runtime chính thức, hoặc biến harness thành proxy chia sẻ/bán lại hạn mức.
  - Được phép chạy Antigravity CLI nguyên bản ở chế độ headless (`agy -p` / `agy usage`) từ harness khác cho nhu cầu cá nhân.
- Kiểm thử thực tế trên máy Windows cài sẵn `agy.exe` phiên bản `1.5.25` (và `1.5.23` trước đó), cùng tài liệu ACP chính thức `https://antigravity.google/docs/cli/acp.md`:
  - `agy usage --json` trả về JSON `status: "SUCCESS"` với `command.name = "usage"`, gồm mảng `groups` (`name`, `description` liệt kê các mô hình dùng chung hạn mức, và `buckets` với `id`, `name`, `window`, `remaining_fraction`, `reset_time`).
  - Lượng token tiêu thụ của lệnh này là `0` (`num_turns: 0`, `usage.total_tokens: 0`).
  - Trường hợp biên đã xác nhận thực tế: khi bucket 5 giờ đang ở 100% chưa sử dụng, CLI trả `reset_time: "1970-01-01T00:00:00Z"`. AI Cockpit chuẩn hóa mọi mốc thời gian trước năm 2000 thành `null` (hiển thị "Chưa kích hoạt chu kỳ").
  - `agy -p /credits --output-format json --print-timeout 15s` trả về `command.name = "credits"` với `remaining_credits` (bật trong Companion v1.1.0 kèm bộ ngắt mạch tự động khi lỗi liên tiếp).
  - `agy acp --disable-telemetry --log-file <logPath>` trả về thông tin gói thực tế trong phản hồi JSON-RPC `session/new` tại `_meta.antigravity.tier` (ví dụ `{"name":"Google AI Ultra","id":"g1-ultra-tier"}`), đồng thời ghi dòng nhật ký `OAuth: authenticated successfully as <email>` để nhận diện email chính thức mà không đọc file token OAuth. Gọi `logout` rồi `authenticate` (`{"methodId":"oauth-personal"}`) qua ACP sẽ tự mở trình duyệt Google và callback cục bộ.
  - Thử nghiệm cô lập `--gemini-dir` và `--app-data-dir` cho thấy `agy acp` vẫn dùng chung kho OS Keyring toàn cục theo tài khoản Windows (không hỗ trợ đa hồ sơ độc lập bằng hai tham số này). Cơ chế `AGY_CLI_FORCE_FILE_TOKEN_STORAGE=1` không được Google xác nhận hỗ trợ chính thức nên AI Cockpit giữ **tắt mặc định**.

## 2. Trả lời các câu hỏi nghiên cứu bắt buộc

1. **Lấy quota Antigravity từ đâu?** Từ đầu ra JSON chính thức của `agy usage --json` và `agy -p /credits --output-format json` chạy qua `agy.exe` nguyên bản trên Windows.
2. **Có theo dõi nhiều tài khoản được không?** Được theo dạng quản lý danh sách nhiều tài khoản tuần tự (nhấn **Thêm tài khoản Google** cho từng Gmail, rồi nhấn **Kết nối lại** khi muốn làm mới Gmail cụ thể). Do Google dùng chung một OS Keyring theo user Windows và chưa hỗ trợ API đọc đồng thời nhiều hồ sơ ở chế độ nền, các tài khoản thêm trước đó giữ nguyên dữ liệu đã đồng bộ ở trạng thái `switched_away` thay vì chạy polling đồng thời không được hỗ trợ chính thức.
3. **Có theo dõi đồng thời tất cả tài khoản không đang mở ở chế độ nền không?** Không ở chế độ an toàn mặc định. Companion chỉ đồng bộ trực tiếp tài khoản đang đăng nhập gần nhất trong OS Keyring chính thức của Google; không bật mặc định biến môi trường file token thử nghiệm hoặc gọi API nội bộ riêng tư.
4. **Có theo dõi khi Antigravity App/IDE đóng không?** Có. `agy.exe usage --json`, `agy.exe acp` và `agy -p /credits` hoạt động độc lập, không cần IDE đang mở.
5. **Có theo dõi khi Windows tắt hẳn không?** Không. Google không cung cấp cloud REST API chính thức cho hạn mức Antigravity cá nhân. Khi Windows tắt, dashboard và LifeHub hiển thị bản đệm gần nhất kèm nhãn dữ liệu cũ và bộ đếm ngược tới mốc reset đã biết.
6. **Có nguồn dữ liệu Gemini Web (`gemini.google.com`) chính thức không?** Không. Google không cung cấp API công khai để đọc số lượt còn lại trên giao diện web tiêu dùng Gemini. AI Cockpit tách riêng mục `gemini_web` cho phép ghi chú thủ công.
7. **Có phân biệt gói Free, Pro và Ultra không?** Có trong `v1.1.0`. Khi thiết lập phiên `agy acp` thành công, trường `_meta.antigravity.tier` trả về định danh gói thực tế (Free, Pro hoặc Ultra) với `planSource = provider_verified`; chỉ khi không truy vấn được ACP mới lùi về suy đoán `free`/`paid` từ `agy usage` hoặc nhãn do người dùng chọn.
8. **Có lấy được thời gian reset không?** Có, trường `reset_time` chuẩn ISO UTC (trừ mốc sentinel `1970-01-01T00:00:00Z` khi chu kỳ 5 giờ chưa bắt đầu). AI Cockpit quy đổi sang múi giờ `Asia/Ho_Chi_Minh` (GMT+7).
9. **Có lấy được quota theo nhóm mô hình không?** Có, `agy usage --json` nhóm theo từng quota pool thực tế (ví dụ `Gemini Models` và `Claude and GPT models`) và liệt kê tên mô hình dùng chung trong `description`. Hệ thống không hardcode danh sách mô hình.
10. **Có lấy được số token thực tế hay chỉ phần trăm?** Chỉ lấy được phần trăm còn lại (`remaining_fraction` từ `0` đến `1`) và số dư AI credits. Không thể suy diễn số token tuyệt đối từ phần trăm.
11. **Gemini API (Google Cloud) thì sao?** Có API chính thức (`serviceusage.googleapis.com` và `monitoring.googleapis.com`) theo từng Google Cloud Project. AI Cockpit cung cấp adapter `geminiApiProvider` tách biệt hoàn toàn với `antigravity_quota`.

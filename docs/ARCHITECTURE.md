# Kiến trúc hệ thống AI Cockpit

## 1. Thành phần độc lập

AI Cockpit được tổ chức thành một dự án TypeScript độc lập có thể triển khai riêng trên Cloudflare Workers + D1 và tích hợp vào LifeHub qua API phiên bản `v1`:

- `src/shared/domain`: Kiểu dữ liệu, schema kiểm tra runtime Zod, chuẩn hóa mốc thời gian `Asia/Ho_Chi_Minh`, phát hiện reset thực sự, tính backoff và khử nhạy cảm log. Không phụ thuộc React hay Workers.
- `src/shared/providers`: Adapter chuẩn hóa cho `antigravity-cli`, `manual` (`gemini_web`), và `gemini-api-gcp`.
- `src/worker`: Backend API trên Cloudflare Workers và D1 (`migrations/0001_initial_schema.sql`), quản lý xác thực, nhận snapshot từ Companion, lưu lịch sử, phát cảnh báo HMAC sang LifeHub và dọn dẹp dữ liệu định kỳ.
- `src/client`: Giao diện React + Vite + Tailwind CSS cho desktop và điện thoại, hỗ trợ chế độ sáng/tối.
- `src/adapter/lifehubClient.ts`: Client TypeScript chuẩn để LifeHub gọi `/api/v1/*` và tạo phiên handoff SSO.
- `companion/windows`: Ứng dụng khay hệ thống Windows viết bằng C# (.NET Framework), quản lý hồ sơ `agy.exe` cô lập, mã hóa token bằng DPAPI và đồng bộ định kỳ lên API.

## 2. Luồng dữ liệu Local-First

1. Trên máy Windows của chủ sở hữu, `AICockpitCompanion.exe` gọi `agy.exe usage --json` và `agy.exe -p /credits --output-format json` cho từng hồ sơ đã đăng nhập.
2. Token OAuth Google chỉ tồn tại cục bộ dưới dạng `token.dpapi` (mã hóa `ProtectedData.Protect(..., CurrentUser)`).
3. Companion chỉ gửi payload không chứa credential lên `POST /api/v1/sync/ingest`: định danh tài khoản nội bộ, tên hiển thị, email (chỉ khi người dùng bật chia sẻ), loại gói suy luận, từng nhóm mô hình, phần trăm còn lại, mốc reset UTC và thời điểm đồng bộ.
4. Backend Cloudflare lưu trạng thái hiện tại vào `quota_groups`, ghi lịch sử giảm trùng lặp vào `quota_snapshots`, đánh giá ngưỡng cảnh báo và đẩy thông báo đã ký HMAC sang LifeHub Web Push.

## 3. Ranh giới khi máy Windows tắt

Khi Companion ngoại tuyến quá ngưỡng cấu hình (`stale_threshold_minutes`, mặc định 45 phút), backend và giao diện tự động đánh dấu tài khoản ở trạng thái dữ liệu đệm (`cached` / `stale`) kèm thời điểm đồng bộ cuối cùng, giữ nguyên khả năng theo dõi trên iPhone và Android qua bộ đếm ngược tới mốc reset đã lưu.

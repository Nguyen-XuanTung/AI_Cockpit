# Tích hợp AI Cockpit vào LifeHub

## 1. Nguyên tắc tích hợp

- AI Cockpit và LifeHub dùng chung một nguồn dữ liệu hạn mức đặt tại Worker/D1 của AI Cockpit, không nhân bản bảng dữ liệu tài khoản và lịch sử sang cơ sở dữ liệu của LifeHub.
- Giao diện AI Cockpit trong LifeHub (`/ai-cockpit`) được dựng nguyên bản bằng design system, token màu, dark mode và layout responsive của LifeHub, không dùng iframe.
- Nếu AI Cockpit API ngừng phản hồi hoặc chưa cấu hình, route `GET /api/ai-cockpit/overview` trả trạng thái `available: false` để LifeHub hiển thị thông báo nhẹ nhàng mà không làm lỗi các màn hình khác.

## 2. Cơ chế xác thực hai lớp

1. Người dùng đăng nhập một lần vào LifeHub như bình thường.
2. Worker của LifeHub kiểm tra quyền sở hữu nghiêm ngặt (`isLifeHubOwner`): chỉ tài khoản khớp `OWNER_EMAIL` mới được truy cập `/api/ai-cockpit/*`; mọi tài khoản LifeHub khác nhận mã `403 FORBIDDEN_OWNER`.
3. Worker LifeHub gọi `AI_COCKPIT_API_URL/api/v1/*` kèm `Authorization: Bearer <AI_COCKPIT_SERVICE_TOKEN>` (secret chỉ nằm phía server).
4. Khi bấm **Mở dashboard đầy đủ**, LifeHub gọi `POST /api/v1/auth/handoff/create` để lấy token SSO dùng một lần (hiệu lực 60 giây) mở sang `https://ai-cockpit.hanpath.workers.dev/auth/handoff?token=...` mà không phải đăng nhập lại.

## 3. Tích hợp Web Push và Giờ yên tĩnh

- Khi phát sinh cảnh báo mới (quota dưới 20%, dưới 10%, hết 0%, reset được quan sát hoặc cần đăng nhập lại), AI Cockpit gửi webhook tới `POST /api/ai-cockpit/webhook/alert` của LifeHub kèm chữ ký HMAC-SHA256 (`X-AI-Cockpit-Signature`), timestamp và `eventId` chống phát lại.
- LifeHub kiểm tra `user_settings` của chủ sở hữu: nếu ngoài giờ yên tĩnh sẽ đẩy Web Push ngay tới iPhone/Android/Desktop đã đăng ký; nếu đang trong giờ yên tĩnh, bản ghi được lưu vào bảng `ai_cockpit_alert_deliveries` ở trạng thái `deferred` để `schedulerService` gửi khi kết thúc giờ yên tĩnh.

# Hướng dẫn triển khai AI Cockpit

## 1. Yêu cầu hạ tầng

- Tài khoản Cloudflare (gói Free: Cloudflare Workers + D1).
- Node.js 22+ và Wrangler CLI (`npx wrangler`).
- Trên máy Windows sử dụng thực tế: cài sẵn `agy.exe` (Google Antigravity CLI chính thức `>= 1.5.22`) và .NET Framework 4.x (có sẵn trên Windows 10/11).

## 2. Tạo cơ sở dữ liệu D1 và áp dụng migration

```powershell
npx wrangler d1 create ai-cockpit-db
# Cập nhật database_id trả về vào wrangler.jsonc
npx wrangler d1 migrations apply ai-cockpit-db --remote
```

## 3. Cấu hình Secrets trên Cloudflare Worker

Thiết lập mã truy cập cá nhân:

```powershell
npm run auth:setup-key
```

Thiết lập liên kết với LifeHub (sinh chuỗi ngẫu nhiên mật độ cao, không lưu vào git):

- `LIFEHUB_SERVICE_TOKEN_HASH`: SHA-256 base64url của `AI_COCKPIT_SERVICE_TOKEN` bên LifeHub.
- `LIFEHUB_WEBHOOK_URL`: `https://lifehub.hanpath.workers.dev/api/ai-cockpit/webhook/alert`
- `LIFEHUB_WEBHOOK_SECRET`: Khóa bí mật HMAC dùng chung với `AI_COCKPIT_WEBHOOK_SECRET` bên LifeHub.
- `ALLOWED_ORIGINS`: `https://ai-cockpit.hanpath.workers.dev,https://lifehub.hanpath.workers.dev`

## 4. Build và Deploy

```powershell
npm run build
npx wrangler deploy
```

## 5. Build và phát hành Windows Companion

```powershell
npm run companion:package
```

Artifact tạo ra tại `companion/windows/dist/AI-Cockpit-Companion-Windows-x64.zip` kèm `SHA256SUMS.txt` sạch hoàn toàn không chứa thông tin cá nhân hay token.

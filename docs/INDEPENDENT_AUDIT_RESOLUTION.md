# Báo cáo xử lý kiểm toán độc lập AI Cockpit v1.0.1

Tài liệu này ghi nhận chi tiết từng phát hiện từ cuộc kiểm toán độc lập mã nguồn `AI_Cockpit` (`3df89ad`) và `LifeHub` (`aa8627d`), nguyên nhân gốc rễ, giải pháp đã triển khai trong phiên bản `v1.0.1`, bằng chứng kiểm thử phân loại theo mức độ xác minh và các giới hạn thực tế còn tồn tại.

## 1. Phân loại mức độ xác minh trong báo cáo

- **STATIC VERIFIED**: Xác minh qua rà soát mã nguồn, `eslint --max-warnings 0`, `tsc --noEmit` và `scripts/scan-secrets.mjs`.
- **AUTOMATED TEST VERIFIED**: Xác minh qua Vitest (unit + Worker/D1 integration), Playwright E2E, `AICockpitCompanion.exe --self-test`, kiểm thử chéo C# `ECDsaCng` với WebCrypto P-256 và `install.ps1` / `uninstall.ps1`. Dùng dữ liệu mẫu (`fixture`), không dùng token Google thật.
- **PRODUCTION SMOKE VERIFIED**: Xác minh trực tiếp qua HTTPS tới `https://ai-cockpit.hanpath.workers.dev` và `https://lifehub.hanpath.workers.dev` sau khi triển khai.
- **REAL ACCOUNT VERIFIED**: Đã xác minh chỉ đọc lệnh chính thức `agy.exe` (`v1.5.25`) trên 1 phiên đăng nhập hiện có trên máy cục bộ (`agy usage --json` trả 0 token tiêu thụ; `agy -p /credits --output-format json` trả 0 token tiêu thụ).
- **USER ACTION REQUIRED**: Đăng nhập từng tài khoản trong số 5 đến 10 tài khoản Google cá nhân trên trình duyệt chính thức thông qua nút **Thêm tài khoản Google...** của Windows Companion v1.0.1.

## 2. Chi tiết từng phát hiện và khắc phục

### P0-1: Bảo mật credential Google và file runtime tạm (`AgyRunner.cs`, `Security.cs`)

- **Nguyên nhân trước khi sửa**: Khi truy vấn nhiều hồ sơ độc lập bằng `AGY_CLI_FORCE_FILE_TOKEN_STORAGE=1`, `QueryProfile` tạo thư mục tạm trong `%TEMP%`, áp dụng ACL theo kiểu best-effort (bỏ qua ngoại lệ nếu không áp được), chưa kiểm tra lại ACL, ghi đè token trực tiếp không nguyên tử, chưa xử lý dọn thư mục runtime sót lại khi máy tắt đột ngột/kill tiến trình và chưa tách lock theo từng hồ sơ.
- **Khắc phục trong v1.0.1**:
  - Giữ chế độ OS Keyring của `agy.exe` cho hồ sơ mặc định (không ghi file token tạm), và cô lập thư mục runtime cho các hồ sơ phụ dưới `%LOCALAPPDATA%\AICockpitCompanion\runtime` (không dùng `%TEMP%` dùng chung).
  - Thêm `EnsureSecureDirectoryStrict`: từ chối symlink/reparse point, áp quyền NTFS chỉ cho `WindowsIdentity.GetCurrent().User`, gọi `Directory.GetAccessControl` kiểm tra lại `AreAccessRulesProtected` và mọi rule (`VerifyUserOnlyDirectoryAcl`), **fail-closed** (`ACL_ENFORCEMENT_FAILED`) nếu không bảo đảm được ACL.
  - Thêm ghi file nguyên tử `AtomicWriteProtectedBytes` / `AtomicWritePreEncryptedBytes` (ghi `.tmp.<guid>` với `FileOptions.WriteThrough` + `File.Replace`, xóa mảng byte plaintext trong khối `finally`). Chỉ ghi lại DPAPI khi SHA-256 của token sau khi chạy `agy.exe` thực sự thay đổi (token được làm mới).
  - Xóa file token tạm ngay khi đọc lại sau khi `agy.exe` thoát, đồng thời dùng `KillProcessTreeSafe` (`Kill` + `taskkill /PID /T /F` khi timeout) và chờ tiến trình con thoát trước khi dọn thư mục runtime.
  - Thêm khóa đồng thời theo từng hồ sơ (in-process lock kết hợp cross-process named `Mutex`) và `CleanupOrphanRuntimeDirectories()` khi Companion khởi động hoặc thoát để dọn mọi thư mục `ac-run-*` / `ac-auth-*` bỏ lại sau crash/mất điện dựa trên tệp `.pid`.
  - Truyền `--log-file` vào thư mục runtime cô lập và tự động che token, secret, pairing code, email trong log (`RedactSensitiveText`).
- **Threat model và giới hạn bảo mật thực tế**:
  - Do `agy.exe` chỉ hỗ trợ chạy nhiều tài khoản đồng thời mà không đè Windows Credential Manager thông qua `AGY_CLI_FORCE_FILE_TOKEN_STORAGE=1` + `HOME`/`GEMINI_HOME`, token plaintext vẫn **tạm thời tồn tại trên đĩa** trong thư mục runtime được khóa ACL trong vài giây khi `agy.exe` đang chạy hoặc đang chờ người dùng đăng nhập OAuth. Hệ thống không tuyên bố token không bao giờ xuất hiện dưới dạng plaintext.
  - Việc ghi đè `0` trước khi xóa (`BestEffortDeleteDirectory`) chỉ có tác dụng giảm thiểu trên tầng filesystem và **không bảo đảm xóa vật lý tuyệt đối trên SSD/NVMe** do cơ chế wear-leveling của bộ điều khiển ổ đĩa. Mã hóa toàn ổ đĩa (BitLocker) là lớp bảo vệ vật lý khuyến nghị trên máy Windows cá nhân.
  - Một tiến trình khác chạy dưới cùng Windows user có đặc quyền tương đương (hoặc Administrator/LocalSystem) vẫn có thể đọc bộ nhớ tiến trình hoặc truy cập thư mục thuộc user đó.
- **Bằng chứng**:
  - STATIC VERIFIED: rà soát `Security.cs` và `AgyRunner.cs`.
  - AUTOMATED TEST VERIFIED: `AICockpitCompanion.exe --self-test` mục 1 (strict ACL verify), mục 2 (DPAPI + atomic write/replace), mục 3 (orphan runtime crash recovery với `.pid` giả lập), mục 4 (redaction).

### P0-2: Tính toàn vẹn định danh tài khoản (`DoAddAccount`, `DoReauthSelected`, `QueryProfile`)

- **Nguyên nhân trước khi sửa**: `DoAddAccount` tạo hồ sơ trước khi đăng nhập xong và dựa vào `email=...` phân tích từ log để gán `ExternalIdentityKey = "agy-email:..."`. Khi xác thực lại, nếu chọn nhầm tài khoản Google B, token B có thể ghi đè lên hồ sơ A và đẩy quota B vào lịch sử A.
- **Khắc phục trong v1.0.1**:
  - Luồng `DoAddAccount` và `DoReauthSelected` sử dụng `LaunchInteractiveAuthStaging`: đăng nhập diễn ra trong thư mục tạm cô lập hoàn toàn, **không chạm tới `token.dpapi` cũ** nếu hủy, lỗi hoặc quá thời gian (`5 phút`).
  - Trích xuất định danh phân tầng trong `ExtractIdentityFromTokenAndLog`: ưu tiên `sub` và `email` từ `id_token` JWT (đánh dấu `IsVerified = true`, `Source = "id_token_jwt"`) hoặc `sub`/`account_id` trong JSON token; email từ `cli.log` bị đánh dấu nghiêm ngặt là `IsVerified = false` (`Source = "cli_log_unverified"`).
  - Kiểm tra `CheckIdentityMatch` ở cả lúc `QueryProfile` lẫn trước khi `CommitStagedToken`: nếu `VerifiedSubjectId` khác (hoặc `email` kỳ vọng khác khi chưa có `sub`), hệ thống chặn ghi đè (`IDENTITY_MISMATCH`), phát hiện trùng lặp qua `FindDuplicateProfile`, giữ nguyên credential cũ của A và cho phép chọn tạo hồ sơ mới riêng biệt cho B hoặc hủy. Nếu `sub` trùng nhau nhưng đổi email (Workspace rename), hệ thống nhận diện đúng là cùng một tài khoản.
  - Nếu CLI không trả về `sub` hay `email`, giao diện yêu cầu người dùng xác nhận thủ công trước khi liên kết (ghi rõ giới hạn CLI không cung cấp định danh đã ký ở trường hợp đó).
- **Bằng chứng**:
  - AUTOMATED TEST VERIFIED: `SelfTest.cs` mục 5 kiểm thử `id_token` JWT (`sub=10001` vs `sub=20002`), đổi email cùng `sub=10001`, và phát hiện hồ sơ trùng lặp.

### P0-3: Bảo mật quyền riêng tư địa chỉ email (`ExternalIdentityKey`, cloud sync, log, alert)

- **Nguyên nhân trước khi sửa**: `ExternalIdentityKey` từng gán dạng `agy-email:<email>`, làm email thực tế đi lên `ai_accounts.external_identity_key` và các gói tin đồng bộ ngay cả khi `ShareEmailToCloud = false`.
- **Khắc phục trong v1.0.1**:
  - Mọi hồ sơ mới dùng định danh mờ `acp:<uuid>` (`ConfigStore.GenerateOpaqueExternalKey()`); Zod backend (`OpaqueExternalIdentitySchema`) **từ chối bất kỳ `externalIdentityKey` nào chứa ký tự `@`**.
  - `ConfigStore.Load()` tự động di chuyển an toàn cấu hình cũ: chuyển key cũ sang `LegacyExternalIdentityKey` chỉ dùng 1 lần, cấp `acp:<uuid>` mới, mã hóa `ProtectedBoundEmail` bằng DPAPI và xóa `EmailHint` plaintext trên đĩa khi tắt chia sẻ email.
  - Backend `quotaIngestionService.ts` khớp `previousExternalIdentityKey` đúng 1 lần trên cùng `accountId` (không tạo tài khoản trùng, không mất lịch sử `quota_snapshots`), lập tức xóa `email = NULL` trong SQL khi `share_email_to_cloud = 0`, và chạy `redactSensitiveText(..., true)` trên `errorMessage`, `rawDescription` cũng như chỉ dùng `displayName` trong `alert_events` / webhook LifeHub.
- **Bằng chứng**:
  - AUTOMATED TEST VERIFIED: `SelfTest.cs` mục 6, `validationAndSecurity.test.ts` (từ chối key chứa `@`), `worker.test.ts` (test 4: di chuyển `agy-email:` sang `acp:`, kiểm tra D1 `email = NULL`, không rò rỉ email trong log/mô tả).

### P1-1: Bảo mật tầng truyền tải (`SyncClient.cs`, `ManagerForm.cs`)

- **Nguyên nhân trước khi sửa**: Chưa kiểm tra scheme, userinfo, query/fragment hoặc redirect trong `SyncClient.cs`, cho phép ghép nối tới URL tùy ý mà không xác nhận.
- **Khắc phục trong v1.0.1**:
  - Thêm `SyncClient.ValidateApiBaseUrl`: mặc định điền sẵn `https://ai-cockpit.hanpath.workers.dev`, bắt buộc HTTPS cho mọi host ngoài localhost, chặn `userinfo`, query, fragment, path không hợp lệ; HTTP chỉ được bật cho `localhost`/`127.0.0.1` khi khởi chạy với cờ `--allow-local-http`.
  - Tắt tự động theo dõi redirect (`AllowAutoRedirect = false`), chỉ bật TLS 1.2+ (và TLS 1.3 nếu hệ điều hành hỗ trợ, loại bỏ TLS 1.0/1.1), không bao giờ bỏ qua xác minh chứng chỉ TLS.
  - Nếu người dùng nhập host khác mặc định, `DoPair` hiển thị hộp thoại xác nhận rõ ràng trước khi gửi mã ghép nối hoặc lưu URL.
- **Bằng chứng**:
  - AUTOMATED TEST VERIFIED: `SelfTest.cs` mục 7 kiểm thử URL production, HTTP ngoài localhost bị chặn, userinfo bị chặn và localhost dev flag.

### P1-2: Xác thực API, chữ ký yêu cầu ECDSA P-256 và cập nhật báo cáo bảo mật

- **Nguyên nhân trước khi sửa**: Companion v1.0.0 dùng Bearer device token + `X-Sync-Timestamp` + `X-Sync-Nonce` chống phát lại (chưa ký toàn vẹn body/method/path), trong khi webhook LifeHub dùng HMAC-SHA256; báo cáo cần phân tách rõ hai cơ chế. Đã đánh giá threat model và bổ sung request signing bằng chuẩn mật mã công nghiệp (không tự chế).
- **Khắc phục trong v1.0.1**:
  - Khi ghép nối (`POST /api/v1/devices/pair`), Companion sinh cặp khóa bất đối xứng chuẩn **ECDSA P-256** (`ECDsaCng` trong Windows CNG), giữ khóa bí mật cục bộ trong DPAPI và gửi `publicKeyJwk` hợp lệ lên Worker.
  - Mọi request đồng bộ (`/api/v1/sync/ingest`, `/sync/heartbeat`, `/sync/disconnect`, `/devices/self/rotate-token`, `/devices/self/revoke`) ký chuỗi chuẩn `v1\nMETHOD\nPATH\nTIMESTAMP\nNONCE\nSHA256_HEX(BODY)` tạo chữ ký IEEE P1363 64 byte (`X-Sync-Signature`) và được Worker xác thực bằng WebCrypto `crypto.subtle.verify`.
  - Bổ sung xoay vòng token thiết bị (`POST /api/v1/devices/self/rotate-token`) và giới hạn scope service token LifeHub (`isLifehubServicePathAllowed`, trả `403 FORBIDDEN_SCOPE` cho endpoint quản trị session riêng của AI Cockpit).
- **Bằng chứng**:
  - AUTOMATED TEST VERIFIED: kiểm thử chéo thực tế `AICockpitCompanion.exe` (`ECDsaCng`) với Node WebCrypto (`ok=true tampered=false`), `SelfTest.cs` mục 8, `worker.test.ts` (tampering `401`, replay `409`, timestamp skew `401`, device revoke `401`, token rotation `401`/`200`, concurrent heartbeats, pairing code reuse `401`, service token scope `403`, device token bị chặn sửa `/api/v1/accounts` `401`, LifeHub SSO `200`/`401`).
  - LifeHub integration (`aiCockpit.test.ts`): kiểm thử `401` chưa đăng nhập và `403 FORBIDDEN_OWNER` với người dùng không phải chủ sở hữu.

### P1-3: Tính chính xác của quota, gói tài khoản và cơ chế an toàn CLI

- **Nguyên nhân trước khi sửa**: `agy usage --json` chỉ phân biệt được gói miễn phí và gói trả phí (không phân biệt Pro và Ultra), nhưng code cũ suy luận mặc định là `pro`; văn bản đếm ngược khi quá hạn hiển thị `"Đã đến hạn reset"` dễ gây hiểu nhầm quota đã reset; cần thêm guard an toàn cho `-p /credits`.
- **Khắc phục trong v1.0.1**:
  - Đổi giá trị suy luận từ CLI thành `paid` (`Trả phí`, với `planSource = 'inferred'`), giữ `user_declared` làm nguồn ưu tiên khi người dùng tự chọn `pro` hoặc `ultra`, không cho sync đè lại khai báo của người dùng.
  - Đổi thông báo khi đồng hồ qua mốc reset thành `"Đã qua mốc reset (chờ đồng bộ mới)"`. Chỉ ghi nhận `resetObserved = true` khi nhận được dữ liệu mới phục hồi thực tế từ CLI.
  - Kiểm tra rõ trong `ParseUsageAndCredits` và `parseAgyCreditsPayload`: nếu `/credits` trả `num_turns > 0` hoặc `usage.total_tokens > 0`, ngắt mạch an toàn (`CreditsCircuitBreakerTripped`) và tắt truy vấn `/credits` để tránh tiêu tốn token/credits ngoài ý muốn.
  - Xử lý đầy đủ `0%` (`exhausted`), `100%`, `unknown`, `disabled` (`Tạm vô hiệu hóa`), bucket 5h chưa kích hoạt (`1970-01-01` -> `null`), `weekly`, JSON lỗi, schema thay đổi (`AGY_SCHEMA_CHANGED`), mất mạng (`NETWORK_ERROR`), hết phiên (`AUTH_REQUIRED`) mà vẫn bảo toàn dữ liệu cache cũ.
  - `agy usage --json` và `agy -p /credits --output-format json` đã được chạy trực tiếp trên `agy.exe v1.5.25`, xác nhận `num_turns: 0` và `total_tokens: 0`.
  - Về cơ chế `AGY_CLI_FORCE_FILE_TOKEN_STORAGE=1` + `HOME`/`USERPROFILE`/`GEMINI_HOME`: ghi nhận minh bạch đây là hành vi nội bộ quan sát được ở `agy.exe >= 1.5.22`, không phải cam kết API công khai ổn định vĩnh viễn của Google, nên AI Cockpit cô lập logic này trong `AgyRunner.cs` và luôn xử lý lỗi schema/tắt ghép nối an toàn nếu CLI thay đổi.
- **Bằng chứng**:
  - REAL ACCOUNT VERIFIED: chạy trực tiếp `agy usage --json` và `agy -p /credits --output-format json` trên `agy.exe v1.5.25`.
  - AUTOMATED TEST VERIFIED: `quotaNormalization.test.ts`, `resetAndStale.test.ts`, `SelfTest.cs` mục 9.

### P1-4: Đồng bộ trạng thái xóa, ngắt kết nối, thứ tự gói tin và concurrency

- **Khắc phục trong v1.0.1**:
  - Bổ sung soft-delete (`deleted_at`), permanent purge kèm `deleted_account_tombstones` và API khôi phục (`POST /api/v1/accounts/:id/restore`). Companion sync sẽ bỏ qua các tài khoản đã xóa hoặc có tombstone và nhận danh sách `deletedIdentityKeys` từ `/sync/ingest` và `/sync/heartbeat` để không bao giờ tự phục hồi tài khoản đã xóa trên web.
  - Khi xóa hồ sơ cục bộ trên Companion, Companion gọi `POST /api/v1/sync/disconnect` để chuyển trạng thái trên web thành `disconnected` nhưng giữ nguyên toàn bộ lịch sử `quota_snapshots`.
  - Đồng bộ metadata từ Web (`accountMetadata`: `displayName`, `shareEmailToCloud`) về Companion để đổi tên trên web/điện thoại không bị đồng bộ từ máy Windows ghi đè ngược.
  - Bảo vệ chống gói tin đến muộn/lệch thứ tự bằng so sánh đơn điệu `last_synced_at` và `fetched_at` của từng bucket, đồng thời dọn các bucket `antigravity_quota` cũ không còn xuất hiện trong phản hồi trực tiếp mới.
  - Chống race condition trong `TrayAppContext` (khóa `_configLock`, sao chép snapshot danh sách tài khoản trước khi lặp truy vấn, gộp thao tác bấm refresh liên tiếp với debounce 5 giây + cờ `_resyncPending`) và `ConfigStore` (named cross-process `Mutex`).
- **Bằng chứng**:
  - AUTOMATED TEST VERIFIED: `worker.test.ts` (test 4 & 5), `cockpit.spec.ts` (kiểm thử UI xóa tạm thời + khôi phục).

### P1-5 & Visual Verification: Onboarding và kiểm thử giao diện đa kích thước

- Thống nhất định dạng mã ghép nối `WIN-XXXXX-XXXXX` kèm nút sao chép một chạm trong cả `ConnectionsPage.tsx` (AI Cockpit), `AiCockpitPage.tsx` (LifeHub), `ManagerForm.cs` và tài liệu hướng dẫn.
- Kiểm thử Playwright E2E trên 5 kích thước `375x812`, `390x844`, `768x1024`, `1366x768`, `1920x1080` ở cả **light mode** và **dark mode**, với `0`, `1`, `5`, `10` và `20` tài khoản fixture trên cả AI Cockpit và LifeHub: 0 tràn ngang, 0 lỗi console.

## 3. Khắc phục kiểm toán độc lập lần 2 (v1.0.2)

Cuộc kiểm toán độc lập lần hai chỉ ra ba điểm cần xử lý triệt để:

1. **Giải mã JWT payload chưa xác minh chữ ký (`ExtractIdentityFromTokenAndLog`)**:
   - **Vấn đề cũ**: Giải mã payload Base64Url của `id_token` và gắn `IsVerified = true` khi thấy trường `sub`, dù chưa xác minh chữ ký JWKS, `iss`, `aud` hay `exp`.
   - **Khắc phục v1.0.2**: Tách rõ cấp độ xác minh (`IdentityVerificationLevel`: `None`, `Unverified`, `CliProvided`, `UserConfirmed`, `CryptographicallyVerified`). Giải mã payload JWT khi chưa có xác minh chữ ký JWKS/iss/aud luôn gắn `VerificationLevel = IdentityVerificationLevel.Unverified` và `Source = "id_token_jwt_unverified"` (`"token_json_unverified"` hoặc `"cli_log_unverified"` cho các nguồn chưa xác minh khác), tuyệt đối không tuyên bố JWT đã xác minh bằng mật mã.
2. **Đối chiếu danh tính mặc định `true` khi thiếu dữ liệu (`CheckIdentityMatch`)**:
   - **Vấn đề cũ**: Trả về `true` ngay cả khi thiếu dữ liệu để đối chiếu.
   - **Khắc phục v1.0.2**: Chuyển sang enum 3 trạng thái `IdentityMatchResult` (`Match`, `Mismatch`, `Unknown`). Khi thiếu `BoundSubjectId`, thiếu danh tính quan sát được hoặc có `BoundSubjectId` mà lần đọc mới thiếu `SubjectId`, hàm trả `Unknown`. Khi sai `sub`, sai email hoặc email chưa xác minh bị đổi, trả `Mismatch`. `EvaluateReauthCommitPolicy` và `QueryProfile` chặn ghi đè credential và chặn nạp lịch sử quota (`IDENTITY_MISMATCH`, `IDENTITY_UNKNOWN`) nếu chưa được người dùng xác nhận tường minh (`user_confirmed`).
3. **Chế độ an toàn mặc định và rà soát điều khoản Antigravity mới nhất (`https://antigravity.google/terms`, `https://antigravity.google/docs/faq`)**:
   - Tài liệu chính thức của Antigravity xác nhận việc dùng CLI nguyên bản ở chế độ headless/ACP và đọc quota (`usage`), đồng thời nghiêm cấm trích xuất hoặc sử dụng token/credential OAuth trong phần mềm bên thứ ba ngoài runtime chính thức hoặc biến runtime thành proxy/chia sẻ suất dùng.
   - Tài liệu công khai chính thức (`install.md`, `headless.md`, `reference.md`, `usage.md`, `credits.md`, `faq`) **không xác nhận hỗ trợ chính thức** cho `AGY_CLI_FORCE_FILE_TOKEN_STORAGE` hay việc đọc và lưu lại file token OAuth nhiều hồ sơ. Việc đăng nhập thành công không được coi là bằng chứng tuân thủ điều khoản.
   - **Mặc định an toàn v1.0.2**: Tắt mặc định chế độ đa hồ sơ file (`ExperimentalMultiProfileEnabled = false`) và tắt mặc định truy vấn `/credits` (`EnableCreditsQuery = false`). Companion mặc định chỉ chạy lệnh chính thức `agy.exe usage --json` sử dụng kho credential OS Keyring của Google, không đọc hay trích xuất file token OAuth. Nhiều tài khoản Google được theo dõi qua nhập snapshot thủ công trên dashboard hoặc quy trình CLI chính thức. Cờ `--enable-experimental-file-profiles` chỉ tồn tại dưới dạng opt-in tường minh ngoài cấu hình mặc định.
- **Bằng chứng v1.0.2**:
  - `SelfTest.cs` (`11/11` kiểm tra đạt): bổ sung `identity_3state` (JWT chưa xác minh không được gắn `CryptographicallyVerified`, thiếu `sub`/`email` trả `Unknown`, lệch `sub`/`email` trả `Mismatch`, chặn commit tự động) và `safe_defaults` (`ExperimentalMultiProfileEnabled == false`, `EnableCreditsQuery == false`, `QueryProfile` chặn hồ sơ file khi ở chế độ an toàn).

## 4. Các vấn đề chưa thể tự động xác minh trước khi người dùng thao tác

- **REAL ACCOUNT MULTI-ACCOUNT VERIFIED**: Trợ lý không tự ý đăng nhập các tài khoản Google cá nhân của bạn, không yêu cầu mật khẩu và không vượt qua MFA. Việc chạy đồng bộ tài khoản thật trên OS Keyring (và/hoặc nhập snapshot thủ công cho 5 đến 10 tài khoản) đang ở trạng thái **USER ACTION REQUIRED**.
- **Hỗ trợ chính thức từ Google cho đa hồ sơ file token**: Hiện chưa được Google xác nhận hỗ trợ chính thức trong điều khoản hoặc tài liệu công khai, vì vậy không bật mặc định trong `v1.0.2`.

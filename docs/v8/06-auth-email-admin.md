# 06 — Auth, email, invites, admin & rate limiting

Ngày cập nhật: 2026-12-19.

## 1. Chính sách giữ nguyên

- `DISABLE_SIGNUPS=true` trong production; không mở đăng ký công khai.
- Không cấu hình SMTP/OAuth/IdP giả; không tạo email/SSO giả. Code giữ các đường `OAUTH_*`/`SMTP_*` cho chủ hệ thống cấu hình sau.

## 2. Honest UI khi chưa có SMTP

- `packages/shared/types/config.ts`: `clientConfig.auth.emailConfigured: boolean`.
- `packages/shared/config.ts`: `clientConfig.auth.emailConfigured = !!serverConfig.email.smtp`; `packages/shared-react/providers/client-config-provider.tsx` default `false`.
- `apps/web/components/signin/CredentialsForm.tsx`: ẩn link "Quên mật khẩu" nếu chưa có SMTP, thay bằng thông báo `auth.signin.forgot_unavailable`.
- `apps/web/components/signin/ForgotPasswordForm.tsx`: nếu chưa có SMTP hiển thị card giải thích (`auth.forgot.unavailable_title/desc/alert`) + nút quay lại đăng nhập; không gọi API gửi email.
- `apps/web/app/verify-email/page.tsx`: hiển thị `auth.verify.email_not_configured`, ẩn nút gửi lại khi chưa có SMTP.
- `apps/web/app/check-email/page.tsx`: khi chưa có SMTP hiển thị Alert `auth.check_email.email_not_configured`, ẩn nút gửi lại; khi có SMTP giữ luồng cũ.
- Chuỗi vi/en thêm vào `apps/web/lib/i18n/locales/{vi,en}/translation.json`.

## 3. Invite flow (không SMTP vẫn dùng được)

- `packages/trpc/routers/invites.ts`:
  - `buildInviteUrl(token)` = `${serverConfig.publicUrl}/invite/${token}`.
  - `create`/`resend`: chỉ gọi `sendInviteEmail` khi `serverConfig.email.smtp`; bắt lỗi gửi email và log, không làm mất invite; trả `{ id, email, inviteUrl, emailSent }`.
  - `list`: trả thêm `inviteUrl` cho từng invite.
- UI admin:
  - `CreateInviteDialog.tsx`: mô tả `description_no_email` khi thiếu SMTP; khi tạo thành công `emailSent=false` → tự copy link vào clipboard, toast `invite_created_copied`/`invite_created_manual` (10s).
  - `InvitesList.tsx`: nút sao chép liên kết, nút "gia hạn/tạo liên kết mới" (`rotate_link` khi không SMTP), resend trả link mới + copy/toast.
- Test: `packages/trpc/routers/invites.test.ts` thêm test "without SMTP, invite flows return copyable link and do not pretend to send email" (mock bỏ `serverConfig.email.smtp`, assert `emailSent=false`, URL `/invite/<token>`, resend xoay token, `sendInviteEmail` không được gọi); 23/23 tests file pass.
- Luồng chấp nhận invite `/invite/[token]`, admin reset mật khẩu (Better Auth admin/credential) giữ nguyên code V7; đã xác nhận production E2E bước 6 (tạo invite, hiện `description_no_email`, copy link `/invite/<token>`, thu hồi sạch, không giả gửi email).

## 4. Forgot/reset/verify/admin reset/OAuth blockers

- Forgot/reset qua email: **BLOCKED** cho tới khi chủ hệ thống cung cấp SMTP thật (không tạo SMTP giả). UI trung thực như mục 2.
- Email verification: cùng blocker; tài khoản hiện hữu đã `emailVerified`; admin tạo user/invite trực tiếp không cần email.
- OAuth/SSO (`genericOAuth`, `OAUTH_*`): code có, env chưa cấu hình, không có IdP credentials → **BLOCKED/owner-input**. Ghi hướng dẫn cấu hình ở cuối mục này, không bật thử với IdP giả.
- Admin reset/invite/reset password: hoạt động không cần SMTP; admin dùng UI/API.

## 5. Rate limiting & trusted proxy (G-12)

Đánh giá:

- `RATE_LIMITING_ENABLED` mặc định `false`. Khi bật `true`:
  - Better Auth pre-hook (`apps/web/server/auth.ts`) giới hạn login 10/15 phút/IP, signup 3/phút, verify/reset 3–10/5–15 phút, change-password 5/15 phút, kèm per-email (login 50/15 phút, request password reset 5/15 phút) — đã có test `apps/web/server/auth.test.ts` (spoof X-Forwarded-For không reset limit; per-email; per-IP).
  - REST `assets.upload` 30/phút; tRPC `bookmarks.createBookmark` 30/phút; `createRateLimitMiddleware` và `rateLimitedEvent` dùng plugin.
  - Plugin `ratelimit-memory` luôn đăng ký; `ratelimit-redis` chỉ đăng ký khi có `REDIS_URL`. Production current không có Redis → in-memory limiter (single web instance) đủ dùng; khởi động lại reset bộ đếm (chấp nhận được).
  - TopicScanner vẫn dùng limiter riêng trong DB (`ts_rate_limits`) cho create/preview/scan/format/copy/AI; bật generic limiter không thay thế limiter này.
- `TRUSTED_PROXIES`: mặc định `none`. `apps/web/server/clientIp.ts` đọc rightmost X-Forwarded-For; với một Traefik đứng trước, rightmost là IP client thật, không cần tin proxy; đặt `TRUSTED_PROXIES` khi có chuỗi proxy. Không đặt `private` để tránh client nội bộ tự chọn IP.
- Rủi ro: rate limit login theo IP+email có thể chặn người dùng nếu NAT nhiều người — ngưỡng 10/15 phút/IP + 50/15 phút/email khá rộng; có thể tăng qua code nếu cần.
- Quyết định deploy: đặt `RATE_LIMITING_ENABLED=true`, giữ `TRUSTED_PROXIES=none` (hoặc không đặt). Đã kiểm chứng production: gọi `backups.triggerBackup` 6 lần liên tiếp bằng QA admin → 5 lần HTTP 200, lần 6 HTTP 429 `TOO_MANY_REQUESTS` "Rate limit exceeded. Try again in 3600 seconds." (`prod-backup-ratelimit.log`); login QA nhiều lần qua Playwright không bị chặn nhầm; signup disabled (prod E2E bước 1).

## 6. G-21 — biến/cờ khác

- `PUBLIC_HOST=hub.aisaoviet.com`: chỉ dùng trong compose label Traefik của V6 cũ (`deploy/docker-compose.v6.yml`); không dùng trong code runtime. `NEXTAUTH_URL=https://topic.aisaoviet.com` là canonical; không đổi DNS/Traefik. Ghi chú vận hành: nếu compose V8 còn label dùng `PUBLIC_HOST`, router hub là alias lịch sử; canonical vẫn là `topic.aisaoviet.com`. Không sửa file compose production ngoài phạm vi cho phép.
- `PROBLEM_REPORTS_EMAIL`: chưa đặt → `problemReports.enabled=false`, UI ẩn; config validate bắt buộc SMTP nếu bật → không bật khi chưa có SMTP. Honest.
- `LEGAL_*` URLs: chưa đặt → link ToS/privacy ẩn trong signup; signup đóng nên không ảnh hưởng. Chủ hệ thống có thể đặt URL khi có tài liệu pháp lý.
- `CHAT_ENABLED`: flag chết; chỉ có config + bảng `chatSessions/chatMessages`, không router/UI/worker → không hiển thị, không tuyên bố tính năng chat.
- Admin settings: `topicAdmin` có budget, model prices, source prices, quotas, roles, blocklist, channels, audit, health, analytics, source health; `setLlmModel` từ chối model chưa có giá (test trong `topicRouter.test.ts`).

## 7. Hướng dẫn cấu hình SMTP/OAuth (khi chủ hệ thống cung cấp)

- SMTP: đặt các biến `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASSWORD`, `SMTP_FROM` (đúng tên trong `config.ts` mục `email.smtp`), rồi `emailConfigured` tự true → UI forgot/verify/resend gửi email thật.
- OAuth: đặt `OAUTH_CLIENT_ID`, `OAUTH_CLIENT_SECRET`, `OAUTH_ISSUER` (đúng tên code) từ IdP thật; không bật khi chưa có credentials.
- Trạng thái cuối V8: SMTP/OAuth vẫn **BLOCKED owner-input**, không có email/SSO giả; mọi đường không cần email (invite copy link, admin reset) hoạt động và đã E2E production.

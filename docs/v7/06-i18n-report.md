# 06 — Vietnamese-first i18n

## 1. Mặc định

- Web guest/user chưa chọn: `defaultLng = "vi"` (`apps/web/lib/i18n/settings.ts`), `fallbackLng = "en"`. `<html lang="vi">`.
- User đã chọn ngôn ngữ: lưu trong `userLocalSettings` (cookie/DB); switcher có mặt cả khi chưa đăng nhập (header/signin). Đổi ngôn ngữ persist qua reload; E2E step `guest sees Vietnamese by default and can switch/persist language` xác nhận.
- Mobile: `DEFAULT_LANGUAGE = "vi"` (`apps/mobile/lib/i18n/index.ts`), `settings.language` mặc định `"vi"` (`apps/mobile/lib/settings.ts`). Người dùng vẫn có thể chọn `"system"` để theo OS hoặc ngôn ngữ khác; fallback en.
- Browser extension: chuỗi UI, manifest, command, context-menu đã Việt hoá; không có switcher runtime (extension không có framework i18n upstream) — ghi chú là hạn chế đã biết.
- Email/metadata/OG/Twitter/PWA: tên + mô tả tiếng Việt qua `packages/shared/brand.ts`.

## 2. Key parity (đo 2026-12-19)

| File | Keys | Missing so với en |
|---|---|---|
| `locales/vi/translation.json` | 2150 | 0 |
| `locales/en/translation.json` | 2150 | 0 |
| 32 locale còn lại | 1442–1574 | 684–708 (fallback en) |

- 33 chuỗi vi giống hệt en là tên riêng/đơn vị/từ mượn (ví dụ `Sao Việt Bookmark`, `PDF`, `URL`).
- Các locale khác vẫn hoạt động, fallback `en` (không fallback `vi`). Test `apps/web/lib/i18n/i18n-config.test.ts` pin `defaultLng = "vi"`, `fallbackLng = "en"`.
- Key mới V7 (community, related, admin quotas/LLM/source health, rate limit, onboarding, quick switcher, visibility) có đủ vi + en.

## 3. Ngày giờ

- Web `apps/web/lib/date-format.ts`: dd/mm/yyyy, locale vi, timezone `Asia/Ho_Chi_Minh` (GMT+7); test `apps/web/lib/date-format.test.ts`.
- Export Markdown/JSON dùng dd/mm + GMT+7; topic scanner dùng `startOfVietnamDay` cho quota ngày.

## 4. Kiểm tra chuỗi cứng

- Đã dịch nốt context-menu extension (`Xoá bộ nhớ đệm trang hiện tại`, `Xoá toàn bộ bộ nhớ đệm`).
- `oxlint` toàn repo 0 warning/0 error; `pnpm typecheck` 23/23 package pass.
- Hạn chế còn lại: một số chuỗi lỗi kỹ thuật từ upstream (third-party, log) giữ tiếng Anh; nội dung do người dùng tạo/seed không dịch.

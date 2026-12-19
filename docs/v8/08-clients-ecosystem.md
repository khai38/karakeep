# 08 — Clients & ecosystem: extension, mobile, CLI, MCP, SDK, Help/Downloads

Ngày cập nhật: 2026-12-19.

## 1. Browser extension (Chrome + Firefox)

- `apps/browser-extension/src/utils/settings.ts`: thêm `autoSavePrivate: boolean = false`, `lang: "vi"|"en" = "vi"`.
- `apps/browser-extension/src/utils/i18n.ts` (mới): dictionary vi/en; hook `useExtI18n()` lấy `lang` từ settings; áp dụng cho `SavePage`, `Layout`, `PopupHeader`, `BookmarkSavedPage`, `BookmarkDeletedPage`, `SignInPage`, `ServerAddressPage`, `OptionsPage`.
- `SavePage.tsx`: visibility:
  - autoSave bật → `autoSavePrivate ? "private" : "community"`;
  - lưu thủ công → checkbox `savePrivate ? "private" : "community"`.
- `OptionsPage.tsx`: thêm toggle `autoSavePrivate` khi bật auto-save; thêm chọn ngôn ngữ vi/en (mặc định vi), lưu bền vào settings.
- Sign-in: thông báo signup đóng (admin tạo invite); nút đổi API key/password.
- Build:
  - `VITE_BUILD_FIREFOX=1 ... pnpm --filter @karakeep/browser-extension build` → dist Firefox; manifest background `service-worker-loader.js`, gecko id `addon@karakeep.app` (internal allowlist D-29, giữ để tương thích cập nhật; UI hiển thị tên Sao Việt Bookmark).
  - Build Chrome → `singlefile-content-script.js` standalone (~800KB) có trong dist; manifest content script + inject theo yêu cầu qua `chrome.scripting` (kiểm tra file build).
  - Artifact: `apps/web/public/downloads/saoviet-bookmark-extension-chrome.zip` (583,581 B), `saoviet-bookmark-extension-firefox.zip` (583,568 B); unzip listing xác nhận manifest + script.
- Tests/verification: typecheck extension pass; build Chrome + Firefox pass; prod `/downloads` tải HTTP 200 size khớp. **Chưa chạy load-unpacked thật trong Chrome/Firefox** — ghi nhận là kiểm thử bổ sung, không tuyên bố đã chạy.

## 2. Mobile

- `apps/mobile/lib/settings.ts`: thêm `shareSheetSavePrivate: z.boolean().optional().default(false)`.
- `apps/mobile/app/sharing.tsx`: lấy `visibility = settings.shareSheetSavePrivate ? "private" : "community"`; truyền vào mutation và error-cache queue (`visibility`).
- `apps/mobile/lib/upload.ts`: createBookmark kèm visibility theo setting.
- `apps/mobile/app/dashboard/settings/share-sheet.tsx`: thêm toggle "Lưu riêng tư khi chia sẻ" + footer; `lib/i18n/locales/{vi,en}.json` thêm `share_sheet.save_private`, `save_private_footer`.
- `apps/mobile/lib/pendingBookmarks.test.ts`: thêm test private được giữ qua queue/flush (10 tests pass file này).
- Toolchain kiểm tra: không có `java`, `adb`, `sdkmanager`, `gradle`; `ANDROID_HOME`/`ANDROID_SDK_ROOT` trống; không có `apps/mobile/android` → **không build được APK** trong môi trường này. Blocker thật; `/downloads` hiển thị "Chưa có bản APK" (`mobileApk:false`), không để link chết. Hướng dẫn build APK bằng EAS/Android SDK ghi ở Downloads/README mobile.

## 3. CLI, MCP, SDK

- CLI (`apps/cli`):
  - default server `https://topic.aisaoviet.com` (đã có sẵn `apps/cli/src/lib/config.ts`).
  - `bookmark add` thêm `--private` (truyền `visibility:"private"` cho link/text/asset); `migrate` mặc định private (Phase 4).
  - Build Vite bundle tự chứa: `apps/cli/dist/index.mjs` (~663KB, executable).
  - `apps/cli/README.md` (mới): hướng dẫn nhanh CLI/MCP/SDK + AGPL.
- MCP (`apps/mcp`):
  - `src/shared.ts`: `KARAKEEP_API_ADDR` mặc định `https://topic.aisaoviet.com`.
  - `src/bookmarks.ts`: `create-bookmark` thêm input `visibility` (private/community) truyền vào body; `update-bookmark` thêm `visibility`.
  - Built self-contained `apps/mcp/dist/index.js` (~1.44MB, executable); tests 60 pass (trước thay đổi nhỏ; chạy lại Phase 7).
  - `apps/mcp/README.md`: cập nhật dùng bundle local + default addr + visibility; bỏ hướng dẫn Docker ghcr upstream.
- SDK (`packages/sdk`):
  - `dist/index.js` (0.28KB, external `openapi-fetch`), `dist/karakeep-api.d.ts`, `dist/karakeep-api.d.ts` (105KB).
  - README bỏ link `docs.karakeep.com`, trỏ OpenAPI `https://topic.aisaoviet.com/api/openapi.json`; đổi tiêu đề Appendix; default server topic.
- Bundle artifact: `apps/web/public/downloads/saoviet-bookmark-cli.tar.gz` (**482,495 B** bản serve prod, HTTP 200) gồm `cli/index.mjs`, `mcp/index.js` + README, `sdk/dist` + package.json/README, `LICENSE`, README tiếng Việt.
- Smoke: `node /tmp/svb-cli-bundle/saoviet-bookmark-cli/cli/index.mjs --help` in mô tả "Sao Việt Bookmark API"; `bookmark add --help` có `--private` (xác nhận sau rebuild bundle).

## 4. Help / Downloads thay link Karakeep

- `apps/web/components/support/HelpContent.tsx` + `apps/web/app/help/page.tsx`: trang trợ giúp tiếng Việt (lưu trữ, tổ chức, AI, chia sẻ, backup, tài khoản), link nội bộ `/settings/import`, `/settings/ai`, `/downloads`, `/source`, `/`; ghi chú AGPL.
- `apps/web/components/support/DownloadsContent.tsx` + `apps/web/app/downloads/page.tsx` (dynamic): kiểm tra file tồn tại trong `apps/web/public/downloads` → hiển thị tải Chrome/Firefox zip, CLI/MCP/SDK tar.gz, APK mobile (disabled nếu chưa có), API key, OpenAPI; link Help/Source.
- `ProfileOptions.tsx`: thêm mục Help `/help`, Downloads `/downloads`; `settingsNav.tsx`: group "Hỗ trợ" (vi/en) gồm Help/Downloads; API Keys giữ trong automation.
- Chuỗi i18n vi/en `support.*`, `settings.groups.support`.
- Không còn link `karakeep.com` trong UI người dùng; internal identifiers `@karakeep/*`, gecko id giữ theo D-29.

## 5. Điểm cần xác nhận Phase 7/8

- Load extension thật trong browser (Chrome/Playwright) + lưu bookmark private/community: **chưa chạy**; mới build/typecheck/zip listing/serve.
- Downloads page render + tải file thật trên production: **đã chạy** (prod E2E bước 2: zip Chrome/Firefox, CLI tar.gz HTTP 200, APK 404; size khớp; `13-deploy.md`).
- CLI/MCP chạy thật với API key QA trên production: **chưa chạy** (mới bundle/serve/typecheck/unit tests 60 MCP); ghi rõ không tuyên bố quá.
- Mobile: typecheck/tests 497 pass; APK blocker ghi rõ (không có toolchain), `/downloads` ghi "Chưa có bản APK", HTTP 404.

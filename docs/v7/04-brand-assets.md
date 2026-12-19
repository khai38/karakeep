# 04 — Brand assets (Sao Việt Bookmark)

Nguồn: tinhocsaoviet.com, fetch ngày 2026-12-19 UTC. Ảnh gốc lưu ngoài repo (chỉ file đã xử lý nằm trong `apps/web/public/icons/`, `apps/browser-extension/public/`, `apps/mobile/assets/`). Không hotlink.

## 1. Nguồn tải

| URL yêu cầu | Kết quả | File gốc dùng | SHA-256 gốc |
|---|---|---|---|
| `https://tinhocsaoviet.com/wp-content/themes/saoviet-learnhub-original/assets/images/saoviet-logo-optimized.webp` | HTTP 200, WEBP 256×118 RGBA, 8,022 B | `saoviet-logo-optimized.webp` | `280b75fe…fad56` |
| `https://tinhocsaoviet.com/favicon.ico` | HTTP 200, ICO 16/32/48, 15,086 B | `favicon.ico` | `7b0478bf0a40c95b38391ca8c5c71524fe707c0c4941be06b837f2edcf220800` |
| `https://tinhocsaoviet.com/favicon-32.png` | **HTTP 404** — body là trang HTML lỗi 80,901 B | Không dùng. Dùng asset site tự khai báo: `…/assets/images/favicon-32.png` HTTP 200, PNG 32×32, 2,116 B | `5b5a18949464fa4e7293a5f7af409840494cbf747b51c14f762ea5bb46415ede` |
| `https://tinhocsaoviet.com/favicon-180.png` | **HTTP 404** — body là trang HTML lỗi 80,901 B | Không dùng. Dùng asset site tự khai báo: `…/assets/images/favicon-180.png` HTTP 200, PNG 180×180, 26,939 B | `3977ca3a3d381d03f454249e00a455fda45973ec7f99306573aa8e11c8a68bc3` |

Các body HTML 404 đã bị loại bỏ, không bao giờ dùng làm ảnh.

## 2. Asset local

| File | Kích thước | Nguồn / xử lý | SHA-256 |
|---|---|---|---|
| `apps/web/public/favicon.ico` | ICO 16/32/48 | Copy nguyên từ `https://tinhocsaoviet.com/favicon.ico` | `7b0478bf0a40c95b38391ca8c5c71524fe707c0c4941be06b837f2edcf220800` |
| `apps/web/public/favicon.svg` | SVG | Icon sao cách điệu dựng lại từ favicon gốc | `9b23a255cbae5e3382ffd4f7b82c3761c2e6a358f1ce408eb8c78e2ecf74aaa6` |
| `apps/web/public/icons/favicon-32.png` | PNG 32×32 RGB | Copy từ site-declared `favicon-32.png` | `5b5a18949464fa4e7293a5f7af409840494cbf747b51c14f762ea5bb46415ede` |
| `apps/web/app/apple-icon.png` | PNG 180×180 RGB | Copy từ site-declared `favicon-180.png` | `3977ca3a3d381d03f454249e00a455fda45973ec7f99306573aa8e11c8a68bc3` |
| `apps/web/public/icons/logo-16.png` | PNG 16×16 RGB | Render từ icon gốc | `55f650c84bc58ef7ad4d56cd22ca2350c1633a5d82ddd9e84974726b8f7bd40a` |
| `apps/web/public/icons/logo-32.png` | PNG 32×32 RGB | Render từ icon gốc | `a66b39474c96c48938c65db1cfda60e13f5f5995732e4804fbb573173a201733` |
| `apps/web/public/icons/logo-48.png` | PNG 48×48 RGB | Render từ icon gốc | `c4b2e0d398ddaa344f68aeaefa786f12ffa5b4660a438da5b5f3297d8283d1ab` |
| `apps/web/public/icons/logo-128.png` | PNG 128×128 RGB | Render từ icon gốc | `43f9e976ab354197edde584ac17425a5a3342ec0b7fc1deb638c2f285737531d` |
| `apps/web/public/icons/logo-192.png` | PNG 192×192 RGB | PWA icon | `73616be5ad20de2c8d26e465d5dd27055cf279f31f29d791898eee86db9c5be4` |
| `apps/web/public/icons/logo-512.png` | PNG 512×512 RGB | PWA icon | `f746c3625889d123a6360f4b4fead0dbf92a0153351ae78336b9b5f5798e9c93` |
| `apps/web/public/icons/logo-maskable-512.png` | PNG 512×512 RGBA | Nền đặc + icon trong safe zone, dùng cho manifest `maskable` | `342f771d7b6f6d2a522ee37727bf390cb8b1561ba9f3ffbad243394aed5d79b4` |
| `apps/web/public/icons/saoviet-logo-light.png` | PNG 256×118 RGBA | Từ `saoviet-logo-optimized.webp`; chữ đổi sang `#111827` cho nền sáng | `c2338414b699e11a47434eab8e38effef859c753c96da09720ce9955172fbc7c` |
| `apps/web/public/icons/saoviet-logo-dark.png` | PNG 256×118 RGBA | Từ `saoviet-logo-optimized.webp`; giữ chữ trắng cho nền tối | `2febf98b75b837d9a9c2560a149af08f17d4af06d60e67e1a352327eda9ea73f` |
| `apps/browser-extension/public/logo-{16,48,128}.png` | PNG | Cùng icon | trùng hash `logo-{16,48,128}.png` ở trên |
| `apps/browser-extension/public/logo-{16,48,128}-darkmode.png` | PNG | Cùng icon (hash giống bản thường) | trùng hash tương ứng |
| `apps/browser-extension/public/logo-full.png` | PNG | Wordmark light cho extension | `137c2c9a5a30bd77cfbc1704f62ea3b136e24dcd6678f8afa1a286992d5a55f1` |
| `apps/browser-extension/public/logo-full-white.png` | PNG | Wordmark dark cho extension | `d3e0feca04316b94153591ecca7d770f655773626544a16bf529f044b428c425` |
| `apps/mobile/assets/icon.png` | PNG | App icon | `3d903c903c7ce1ccdf4e326b559200f52a241801a3298ebdbac3585b4ebb4a66` |
| `apps/mobile/assets/icon-tinted.png` | PNG | Tinted icon | `77b5e03564796b7d2339edcd7aea380386fd9b46f7f8c2578807beef4bb39ff5` |
| `apps/mobile/assets/adaptive-icon.png` | PNG | Android adaptive foreground | `50b9376ff5e59d47ed36f0406fe6793de972884002fc4b67cd2e51edfebf16b8` |

## 3. Quy trình tạo lại

1. Tải `saoviet-logo-optimized.webp` và `favicon.ico` từ URL nguồn ở mục 1.
2. Favicon/Apple/PWA 32: dùng trực tiếp `favicon-32.png` và `favicon-180.png` site khai báo (2 URL prompt bị 404).
3. Icon PNG các kích thước: render lại từ `favicon.ico` (khung 256) bằng Pillow LANCZOS; bản `maskable` thêm viền nền đặc 20% mỗi cạnh.
4. Wordmark: decode WebP → RGBA PNG 256×118; bản `light` thay pixel trắng (alpha > 0) thành `#111827`.
5. Extension/mobile: copy cùng bộ icon và wordmark.
6. Kiểm tra: `file` đúng kích thước; `sha256sum` khớp bảng trên; header/light/dark render đúng qua E2E screenshot (`docs/v7/screenshots/01,10,13,14`).

## 4. Nơi dùng

- Metadata/OG/Twitter/PWA: `apps/web/app/layout.tsx`, `apps/web/app/manifest.ts`.
- Header + sidebar + signin + public list + errors: `SaovietLogo` (`apps/web/components/SaovietLogo.tsx`) light/dark, favicon files ở `apps/web/public/` + `apps/web/app/apple-icon.png`.
- Extension: `apps/browser-extension/manifest.json` icons + `theme_icons` + `logo-full*`.
- Mobile: `apps/mobile/app.config.js` + `apps/mobile/assets/`.
- Email: dùng tên qua `appName`/brand constants; không có ảnh nhúng.

Ghi chú: ảnh logo gốc hiển thị chữ stylized "AO VIỆT" (chữ S cách điệu ở sao) — giữ nguyên bản gốc, không tự vẽ lại.

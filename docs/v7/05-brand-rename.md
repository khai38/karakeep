# 05 — Brand rename & AGPL allowlist

Sản phẩm: `Sao Việt Bookmark` (short `Sao Việt`). Attribution bắt buộc: `Sao Việt Bookmark — dựa trên Karakeep (AGPL-3.0)` — định nghĩa tại `packages/shared/brand.ts` (`BRAND_NAME`, `BRAND_SHORT_NAME`, `BRAND_ATTRIBUTION`, `UPSTREAM_PROJECT_NAME`, `UPSTREAM_PROJECT_URL`).

## 1. Đã đổi (user-facing / protocol-visible)

| Surface | File chính | Kết quả |
|---|---|---|
| Web metadata/OG/Twitter/PWA | `apps/web/app/layout.tsx`, `apps/web/app/manifest.ts` | `Sao Việt Bookmark`, short `Sao Việt`, icon mới |
| Web header/sidebar/signin/public list | `apps/web/components/SaovietLogo.tsx` + các page | Logo light/dark mới |
| i18n web (mọi locale) | `apps/web/lib/i18n/locales/*/translation.json` | Tên sản phẩm thay bằng Sao Việt Bookmark |
| `/source` + `/agpl/*` | `apps/web/app/source/page.tsx` | Văn bản AGPL §5 nêu rõ bản sửa đổi, ngày, archive V6 + V7 |
| Email/appName | `apps/web/server/auth.ts` (`appName`) | `Sao Việt Bookmark` |
| API/OpenAPI | `packages/open-api/index.ts`, `karakeep-openapi-spec.json`, `apps/web/public/openapi.json` | Title `Sao Việt Bookmark API`, server default `https://topic.aisaoviet.com`, mô tả tiếng Việt |
| API catalog | `apps/web/app/.well-known/api-catalog/route.ts` | `service-desc` trỏ `${publicUrl}/openapi.json` (self-host) |
| User-Agent | `packages/shared-server/src/topics/net.ts`, `sources.ts`, `googleNews.ts`; `apps/workers/.../localFeedFetcher.ts` | `SaoVietBookmark/7.0`, `SaoVietBookmark-RSS/1.0` |
| Read-only error | `packages/shared/readOnlyMode.ts`, `packages/api/middlewares/readOnlyMode.test.ts` | `Sao Việt Bookmark is degraded and in read-only mode` |
| Extension | `apps/browser-extension/manifest.json`, `src/**` | Name/description/command/context-menu tiếng Việt, default address `https://topic.aisaoviet.com`, icons mới |
| Mobile | `apps/mobile/app.config.js`, `apps/mobile/**` | display name `Sao Việt Bookmark`, icon mới |
| Export/download filenames | `apps/web/app/api/bookmarks/export/route.tsx`, `apps/web/components/settings/ImportExport.tsx`, `apps/web/components/wrapped/WrappedStory.tsx` | `saoviet-bookmark-export-*`, `saoviet-bookmark-${year}-wrapped-*` |
| Upstream release check | `packages/shared/config.ts` | `DISABLE_NEW_RELEASE_CHECK` mặc định `true` (không gọi GitHub/Karakeep releases) |
| Brand constants | `packages/shared/brand.ts` | Tên, mô tả, attribution, upstream URL |

## 2. Allowlist — “Karakeep”/“Hoarder” còn lại hợp lệ

Không bao giờ xóa các mục sau:

1. **License/copyright/attribution**: `LICENSE`, `LICENSE.*`, header copyright, `NOTICE`, `third-party` notices, `BRAND_ATTRIBUTION`, `UPSTREAM_PROJECT_NAME/URL`, `README`/`AGENTS` provenance, `docs/v6-port/*`, `docs/v7/*` lịch sử.
2. **AGPL source offer**: `/source`, `apps/web/public/agpl/karakeep-v6-source.tar.gz`, archive V7, link tải, text pháp lý.
3. **Internal package/identifier**: workspace scope `@karakeep/*`, `KARAKEEP_*` env/settings keys, SQLite table/column/migration names, `karakeep` import source id (format tương thích export cũ), storage keys (`karakeep-open-lists`, `karakeep.preview.attachmentsOpen`, `karakeep:whats-new:last-seen-version`, `hoarder-user-local-settings`), context-menu/command IDs, `__karakeepSingleFileLoaded__`, gecko addon id `addon@karakeep.app`, content-script placeholder `https://karakeep.invalid/*`, CSS animation name `karakeep-highlight-flash`, mobile slug/bundle IDs `hoarder`, CLI package keyword `hoarder`, OpenAPI filename `karakeep-openapi-spec.json`.
4. **Upstream docs/marketing site** `apps/landing/**` (không deploy trên `topic.aisaoviet.com`; giữ nguyên cho provenance/AGPL) và `docs/**` upstream.
5. **Code comments** giải thích lịch sử upstream trong source server/trpc.
6. **Test fixtures** dùng chuỗi upstream (ví dụ seed note do người dùng tạo trong local dev DB).

## 3. Grep proof (2026-12-19, sau rename)

```bash
cd /home/khai/dev/karakeep
# Web UI ngoài import @karakeep
git grep -I -n -i karakeep -- apps/web/app apps/web/components | grep -v "@karakeep"
```

Còn 19 dòng, toàn bộ thuộc allowlist: `/source` + attribution signin (AGPL), `karakeep-app/karakeep` URL trong `/source` và admin/sidebar (upstream provenance, release check đã tắt), storage keys/CSS keyframe, import source id, export filename đã đổi, GitHub release URL chỉ dùng khi `DISABLE_NEW_RELEASE_CHECK=false`.

```bash
# i18n: chỉ còn key name, value đã đổi
git grep -I -n -i karakeep -- 'apps/web/lib/i18n/locales/*' | grep -v "import_bookmarks_from_karakeep_export"
# -> 0 dòng
```

```bash
# Hoarder ngoài internal ids
git grep -I -n -i hoarder -- apps/web apps/browser-extension apps/mobile apps/cli packages/shared packages/shared-server packages/trpc
```

Chỉ còn: `apps/web/lib/userLocalSettings/types.ts` (storage key), `apps/mobile/app.config.js` (slug/bundle id), `apps/cli/package.json` (keyword), test/docs fixtures.

## 4. AGPL §5 checklist

- [x] `LICENSE` giữ nguyên (AGPL-3.0).
- [x] Copyright headers + third-party notices giữ nguyên.
- [x] Attribution `dựa trên Karakeep (AGPL-3.0)` hiển thị trên signin.
- [x] `/source` công khai, mô tả modifications + ngày, tải archive corresponding source.
- [x] Archive V7 (`/agpl/saoviet-v7.0.0-source.tar.gz`) chứa toàn bộ source đã sửa đổi, không secrets/env/DB; archive V6 giữ nguyên.
- [x] Không chặn/hạn chế quyền tải source.

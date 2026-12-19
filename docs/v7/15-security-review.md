# 15 — Independent review & security notes

## 1. Những gì đã chạy

- **Workflow review đa chiều** (6 finder: community ACL, SSRF/authz, related/budget, pricing/migrations, brand/AGPL/i18n, React/UI/a11y; mỗi finding dự kiến adversarial verify). Workflow được launch/resume nhưng các agent Opus tiêu tốn transcript rất lớn và chưa hoàn tất trong phiên (đã dừng bằng `TaskStop`); **không coi workflow này là bằng chứng pass**. Không có finding nào được ghi nhận từ nó.
- **2 review subagent độc lập (model Sonnet, read-only, time-boxed)**:
  1. Community ACL/security (`community.ts`, routers, API assets, `net.ts`): **NO FINDINGS**. Đã kiểm tra visibility + hidden filter, non-owner mutation, email leakage, signed-url recheck, DNS pin all IP mỗi hop.
  2. Brand/AGPL/i18n: tìm 1 issue thật — `/source` link tới `/agpl/saoviet-v7.0.0-source.tar.gz` chưa tồn tại. Đã fix bằng archive từ HEAD + đóng gói image + verify hash/size.
- **Main agent (Opus 4.7)** tự review targeted các vùng: community feed/search pagination, migration/schema, pricing/rate-limit wiring, REST singlefile visibility, mobile locale default, release check, export filename, api-catalog.

## 2. Findings và fix

| Finding | Mức | Fix | Bằng chứng |
|---|---|---|---|
| `/source` link V7 archive 404 | High (AGPL) | Tạo archive `saoviet-v7.0.0-source.tar.gz` từ commit sạch, đóng gói image, upload backup, verify sha256 tải về | `13-deploy.md` §3 |
| Community feed `q` gây `no such column: bookmarkLinks.title` | High | `communityBookmarkTextCondition` dùng `EXISTS` subqueries; thêm regression test feed `q` | `packages/trpc/lib/community.ts`, `community.test.ts` |
| Community feed `kind=all` + `tag` trả rỗng | Medium | Bookmark query luôn áp dụng `tag` filter cho mọi kind; topics/sources không có tag nên bỏ qua khi lọc tag | `routers/community.ts` |
| Search gộp community pagination/nextCursor sai | Medium | Tách page own + community offset, nextCursor theo page offset | `routers/bookmarks.ts` |
| REST `/bookmarks/singlefile` không nhận `visibility` | Medium | Thêm field optional `visibility` (default community) | `packages/api/routes/bookmarks.ts` |
| Mobile mặc định theo OS thay vì `vi` | Medium | `DEFAULT_LANGUAGE=vi`, settings default vi, test | `apps/mobile/lib/i18n/index.ts`, `settings.ts` |
| Extension context-menu tiếng Anh | Low | Việt hoá | `background.ts` |
| Export/wrapped filename còn `karakeep` | Low | `saoviet-bookmark-*` | export route / ImportExport / WrappedStory |
| API catalog trỏ GitHub upstream | Low | Self-host `/openapi.json` | `api-catalog/route.ts`, `public/openapi.json` |
| Upstream release check gọi GitHub | Low | `DISABLE_NEW_RELEASE_CHECK` default `true` | `packages/shared/config.ts` |
| Sidebar `vv7.0.0` | Low | Tránh nhân đôi `v` | `SidebarVersion.tsx`, rebuild/deploy |
| OpenAPI spec stale sau DTO changes | Medium | Regenerate `karakeep-openapi-spec.json` + copy `public/openapi.json`; pre-commit `open-api check` pass | commit `f51c493` |

## 3. Kiểm tra bảo mật cụ thể

- **SSRF/DNS rebinding**: `resolvePublicUrl` resolve 1 lần, reject mọi IP private/loopback/link-local/metadata/CGNAT/IPv6 mapped/ULA/NAT64, pin lookup per redirect hop qua undici `Agent`; tests.
- **Community ACL**: visible = `visibility='community' AND hidden_at IS NULL`; private/hidden → NOT_FOUND; owner-only mutation; admin moderation `createAdminScopedProcedure("system")` + audit; DTO author `{id,name,image}` không email; note/annotations/raw_input của người khác không trả; asset signed URL kiểm tra lại visibility mỗi request; feed/search/API/REST/export/notification/Meili enforce.
- **Rate limit**: bảng `ts_rate_limits` theo user/action/bucket; preview 5/phút, scan 10/phút; tRPC + REST trả 429 với message tiếng Việt; transaction SQLite sync tuần tự.
- **Prompt injection**: nội dung ngoài bọc `<<<UNTRUSTED_START_ID>>>…<<<UNTRUSTED_END_ID>>>`, system instruction cấm làm theo chỉ thị trong dữ liệu; output validate schema + evidence quote grounded; không cấp tool/secret cho LLM.
- **Pricing/budget**: model lạ bị `assertKnownModelPriceSync` reject trước call; admin `setLlmModel` reject unpriced; cached token tách giá; usage/budget ghi DB; Apify gate price>0 + actor.
- **AGPL**: LICENSE/copyright/notices còn nguyên; attribution trên signin; `/source` + archive V6/V7 200; internal identifiers có allowlist trong `05-brand-rename.md`.

## 4. Residual risk (chấp nhận / theo dõi)

- `DISABLE_NEW_RELEASE_CHECK` chỉ tắt mặc định; nếu env bật lại, sidebar/admin có thể gọi GitHub upstream (không gửi dữ liệu người dùng, chỉ GET releases).
- Extension chưa có language switcher runtime (UI cố định vi).
- Mobile share-sheet auto-save mặc định community, không có checkbox trước khi lưu (màn hình Thêm bookmark có checkbox).
- Một số luồng social/Reddit/Medium/YouTube dựa SearXNG/RSS và trả `partial` trung thực; không bịa kết quả.
- Next `Server Reference ID` log-only upstream (không thấy trong log sau deploy, nhưng có thể xuất hiện lại khi prefetch admin pages).
- E2E prod không chạy lại lần 2 sau fix nhãn `vv7.0.0` (tránh tạo lại QA data); fix được kiểm tra qua typecheck/lint/build/deploy.

# 16 — Bug tracker (V7.0.0)

| ID | Severity | Source | Mô tả | Trạng thái / fix | Bằng chứng |
|---|---|---|---|---|---|
| V6-OPEN-01 | High | V6 | DNS rebinding TOCTOU khi fetch nguồn | FIXED: resolve 1 lần + pinned undici lookup mỗi hop | `net.ts`, `security.test.ts` |
| V6-OPEN-02 | High | V6 | Model lạ bill 0 USD | FIXED: reject trước call + fallback giá thận trọng, admin UI | `budget.ts`, `llm.ts`, `topicAdmin.ts`, tests |
| V6-OPEN-03 | Medium | V6 | Cached input token tính giá đầy đủ | FIXED: cột `cached_input_usd_per_1m` + billing tách cached | `0100`, `budget.ts`, tests |
| V6-OPEN-04 | Medium | V6 | Prompt injection | FIXED hardening: đánh dấu untrusted + schema/evidence | `prompts.ts`, `security.test.ts` |
| V6-OPEN-05 | Medium | V6 | Không giới hạn tần suất scan/preview theo user | FIXED: `ts_rate_limits`, 429 tiếng Việt, tRPC + REST | `0101`, `rateLimit.ts`, `topics.ts`, api test |
| V6-OPEN-06 | Medium | V6 | Social/Apify/Reddit báo sai trạng thái | FIXED: source-health card + gate Apify price>0 + probe thật | `topicAdmin.ts`, `10-bugfix-report.md` |
| V6-OPEN-07 | Low | V6 | Lint warnings | FIXED: 0 error/0 warning toàn repo | `pnpm lint` |
| V6-OPEN-08 | Low | V6 | 27 row `archive_images` | DECIDED (D-23): không migrate, giữ V5 backup | `17-DECISIONS.md` |
| V6-OPEN-09 | Low | V6 | Prod env chưa verify | VERIFIED: đủ keys, mode 600, không in giá trị | `10-bugfix-report.md` |
| V6-OPEN-10 | Low | V6 | Reddit local sandbox | VERIFIED PROD: direct 403, báo partial trung thực | `10-bugfix-report.md` |
| V6-OPEN-11 | Low | V6 | Next `Server Reference ID` log | DOCUMENTED: log-only upstream Next, không tái hiện 3h gần nhất | `10-bugfix-report.md` |
| PROD-01 | High | Prod | Inference 400 + Meili not-found | FIXED (V6): tắt inference env, graceful missing doc | V6 deploy record |
| OPS-01 | Medium | V7 | Scheduler/backup chưa có bằng chứng chạy | VERIFIED: scans 83–87, notifications, backup cron, restore drill | `14-backup-restore.md` |
| V7-BUG-01 | High | Review | Community feed `q` lọc bookmark gây `no such column: bookmarkLinks.title` | FIXED: EXISTS subqueries + regression test | `community.ts`, `community.test.ts` |
| V7-BUG-02 | Medium | Review | Search gộp community pagination/nextCursor sai | FIXED: tách page own + community offset | `bookmarks.ts`, `bookmarks.search.test.ts` |
| V7-BUG-03 | Medium | Review | Community feed `kind=all` + `tag` trả rỗng | FIXED: bookmark query áp dụng tag cho mọi kind | `community.ts` |
| V7-BUG-04 | Medium | Review | REST `/bookmarks/singlefile` không nhận `visibility` | FIXED: thêm field optional `visibility` | `packages/api/routes/bookmarks.ts` |
| V7-BUG-05 | Medium | Review | Mobile mặc định theo OS thay vì `vi` | FIXED: `DEFAULT_LANGUAGE=vi`, settings default vi, test cập nhật | `apps/mobile/lib/i18n/index.ts`, `settings.ts` |
| V7-BUG-06 | Low | Review | Extension context-menu còn tiếng Anh | FIXED: Việt hoá | `background.ts` |
| V7-BUG-07 | Low | Review | Export/wrapped filename còn `karakeep` | FIXED: `saoviet-bookmark-*` | export route, ImportExport, WrappedStory |
| V7-BUG-08 | Low | Review | API catalog trỏ OpenAPI upstream GitHub | FIXED: self-host `/openapi.json` | `api-catalog/route.ts`, `public/openapi.json` |
| V7-BUG-09 | Low | Review | Upstream release check gọi GitHub Karakeep | FIXED: `DISABLE_NEW_RELEASE_CHECK=true` mặc định | `packages/shared/config.ts` |
| V7-BUG-10 | Low | Review | V6/V7 docs chưa có brand assets/rename report | FIXED: docs `04`, `05`, `06` | `docs/v7/` |
| V7-E2E-01 | Low | E2E | Selector tab admin sai (`/Giá/` vs "Bảng giá") | FIXED: script dùng `/Bảng giá/` | `v7-e2e.mjs` |
| V7-E2E-02 | Low | E2E | E2E script lint errors (unused vars/empty function) | FIXED: lint 0 error | `v7-e2e.mjs` |

## Việc còn mở (không chặn V7.0.0)

- Revalidation etag/last-modified và FTS snapshot text/rank: PARTIAL theo D-27.
- Per-platform social adapters (Facebook/TikTok/Threads/Apify actors), YouTube transcript, Reddit/Medium fallback: PARTIAL theo D-28.
- Async archive job queue/retry endpoint: descoped D-23.
- Mobile share-sheet không có checkbox trước khi auto-save (mặc định community; người dùng dùng màn hình Thêm bookmark để chọn riêng tư).
- Extension chưa có language switcher runtime (UI cố định tiếng Việt).

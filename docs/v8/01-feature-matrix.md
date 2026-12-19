# 01 — Upstream feature matrix (initial, Phase 0)

Nguồn upstream: `README.md` Features, `docs/help/*.md`, `docs/docs/03-configuration/01-environment-variables.md`, `docs/docs/06-administration/01-security-considerations.md`, release notes 0.30–0.36, source `2da7353^`.
Trạng thái: `WORKING` (có bằng chứng production/code+tests), `DISABLED_CONFIG` (code có, prod tắt), `STUCK_JOBS`, `BROKEN`, `REGRESSED`, `PARTIAL`, `NOT_DEPLOYED`, `NOT_FEASIBLE`/`BLOCKED`, `DEAD_FLAG`.
Cập nhật lần cuối: Phase 8 (2026-12-19). Cột “Status Phase 0” giữ lịch sử audit; trạng thái cuối V8 ở mục 2 cuối file.

| ID | Feature (upstream ref) | V7/prod evidence | Status Phase 0 | Severity | V8 action |
|---|---|---|---|---|---|
| F-01 | Link bookmarks: fetch title/description/banner/screenshot (README, `docs/help/bookmarking.md`) | 4 link rows prod, `crawlStatus=success`, assets screenshots/banner; crawler worker runs | WORKING | P0 | Regression test after V8 |
| F-02 | Text notes bookmarks | `createBookmark` TEXT path, tests `bookmarks.test.ts` | WORKING | P0 | Regression + visibility |
| F-03 | Image/PDF asset bookmarks + text extraction (`bookmarking.md`) | `assetPreprocessing` worker running; `localAssetProcessor` PDF text/screenshot; prod asset code | WORKING (text/pdf) / DISABLED_CONFIG (vie OCR) | P1 | OCR vie (F-15) |
| F-04 | Manual/smart lists + public list + RSS (`lists.md`) | `lists.ts`; V7 changed public list/RSS to `communityOnly` → upstream explicit public sharing mất | **REGRESSED** | P0 | Restore explicit public list/RSS, warn UI, tests |
| F-05 | List collaboration/invitations/viewer/editor (`lists.md`) | `listCollaborators`, `listInvitations`, `sharedLists.test.ts` | WORKING | P1 | Regression tests |
| F-06 | Full-text search Meili + query language + smart lists (`search-query-language.md`) | `searchWorker` running, Meili index; community merged search tests V7 | WORKING (FTS) | P0 | Regression + semantic integration |
| F-07 | Semantic/hybrid search + vector store (`README`, `SEMANTIC_SEARCH_ENABLED`, `EMBEDDING_*`) | `clientConfig.search.semanticSearchEnabled=false`; provider `/embeddings` 404; provider only chat models | **DISABLED_CONFIG/BLOCKED provider**; local eval running | P1 | Local no-cost embedding nếu khả thi; nếu không blocker trong `04-semantic-search-embeddings.md` |
| F-08 | LLM auto tagging text (`INFERENCE_*`, `inferenceWorker`) | `WORKERS_DISABLED_WORKERS=inference`, `INFERENCE_ENABLE_AUTO_TAGGING=false`; 4 pending `openai_queue` tasks; bookmark `taggingStatus=pending`/failure | **DISABLED_CONFIG/STUCK_JOBS** | P0 | Enable worker + config, drain queue, budget/usage |
| F-09 | LLM auto summarization (`INFERENCE_ENABLE_AUTO_SUMMARIZATION`) | env false; `summarize.ts` skip; 2 pending summarize tasks | **DISABLED_CONFIG/STUCK_JOBS** | P0 | Enable + budget/usage |
| F-10 | Per-user AI toggles (`settings/ai`, `users.autoTaggingEnabled/autoSummarizationEnabled`, `inferredTagLang`) | code checks user settings; UI `AISettings.tsx`, mobile `settings/ai.tsx` | WORKING code / DISABLED_CONFIG global | P1 | Verify after enable + E2E |
| F-11 | Custom prompts, curated tags, tag style, tagging rules | `customPrompts`, `tagging.ts`, `AISettings.tsx`, mobile `ai-rules.tsx` | WORKING code / DISABLED_CONFIG global | P1 | Verify tests/UI |
| F-12 | Image tagging (vision model) | `INFERENCE_IMAGE_MODEL` default `gpt-4o-mini` not in provider models; probe deepseek vision endpoint 200 | **BROKEN config** | P1 | Set image model to working model/fallback; test real image |
| F-13 | Relevant tag similarity via vectors | `getPotentiallyRelevantTags` requires vector store + embeddings | DISABLED (no embeddings) | P2 | After embeddings decision |
| F-14 | Manual summarize/retag + admin re-run (`bookmarks.summarizeBookmark`, `admin.reRunInferenceOnAllBookmarks`, `adminRetag/Resummarize`) | routes exist; manual calls LLM direct without budget/usage; worker disabled | **BROKEN (budget bypass) + DISABLED** | P0 | Budget guard + usage + rate limit + tests |
| F-15 | OCR images/PDF (tesseract.js) (`OCR_LANGS`, `OCR_USE_LLM`) | `OCR_LANGS` default `eng`; prod no `OCR_*`; image OCR works eng only; no vie traineddata | **DISABLED_CONFIG vie** | P1 | `OCR_LANGS=eng,vie`, persistent cache/bundle traineddata, real test |
| F-16 | Full-page archive monolith + store PDF + full-page screenshot (`CRAWLER_FULL_PAGE_ARCHIVE`, `CRAWLER_STORE_PDF`, `CRAWLER_FULL_PAGE_SCREENSHOT`) | flags default false; monolith/pdftoppm present; on-demand route `archivePage` exists | **DISABLED_CONFIG** | P1 | Decision + enable safe defaults/limits, test real |
| F-17 | Video archive yt-dlp (`CRAWLER_VIDEO_DOWNLOAD`, `_ON_DEMAND`) | env unset → false; `clientConfig.crawler.videoDownloadOnDemand=false` → UI ẩn; yt-dlp/ffmpeg present | **DISABLED_CONFIG** | P1 | Enable on-demand, limits, test bounded; automatic decision |
| F-18 | Rule engine (if-this-then-that) (`advanced-workflows.md`) | `ruleEngineWorker` running, tests | WORKING | P1 | Regression + visibility |
| F-19 | RSS auto hoarding (`feeds`) | `feedWorker` running; `source:"rss"` → community default | WORKING | P1 | Regression/visibility test |
| F-20 | Webhooks retry/timeout (`webhooks`) | worker running, env defaults; tests | WORKING | P2 | Regression |
| F-21 | REST API + OpenAPI + API keys/scopes | `packages/api`, `/openapi.json` 200, V7 E2E; `singlefile` visibility fixed | WORKING | P0 | Regression + visibility matrix |
| F-22 | CLI + agent skills (`apps/cli`, `skills/`) | CLI source exists, default server `https://topic.aisaoviet.com` (`apps/cli/src/lib/config.ts:11`); not packaged/served | **NOT_DEPLOYED** | P2 | Build/test; package/serve or install docs |
| F-23 | MCP server + SDK (`apps/mcp`, `packages/sdk`) | source exists; not built/served; internal `@karakeep/*` allowed D-29 | **NOT_DEPLOYED** | P2 | Build/test; downloads/docs |
| F-24 | Browser extension Chrome/Firefox/Safari (`apps/browser-extension`) | source build script; manifest name Sao Việt, vi labels, default server; V7 not built; no language switcher; gecko id karakeep; content script match `karakeep.invalid` (expected upstream singlefile trigger?) | **NOT_DEPLOYED/PARTIAL** | P1 | Build Chrome zip, test load; language switcher if feasible; serve via `/downloads`; Firefox build |
| F-25 | Mobile iOS/Android apps + offline reading/queues + AI settings (`apps/mobile`) | 496 tests pass V7; default vi; `new.tsx` has private checkbox; share-sheet `sharing.tsx` auto-save no private; offline pending queue tests; no Android SDK check | **PARTIAL/NOT_DEPLOYED** | P1 | Share-sheet private checkbox; build/test; APK blocker nếu no toolchain |
| F-26 | Importers: HTML, Karakeep/Sao Việt JSON, Instapaper, Linkwarden, Matter, Omnivore, Pocket, Readwise, Tab Session Manager, mymind, OneTab | `packages/shared/import-export/parsers.ts`, Import UI; tests parsers/importer; import source private | WORKING | P1 | Regression + visibility restore round-trip |
| F-27 | Export bookmarks JSON/Netscape + topic/library MD/JSON | V7 export routes; bookmark export lacks `visibility`; backup lacks ts_* | **PARTIAL** | P0 | Add visibility + ts backup/restore |
| F-28 | Holds user data backup/restore (`backupWorker`, Settings backups) | worker running; per-user backup only bookmarks+lists, no `ts_*`, no visibility; DB cron backup works | **PARTIAL** | P0 | Extend backup format + import restore + tests |
| F-29 | Auth password + invite + admin reset + email verify + forgot reset | password/invite/admin reset tests; no SMTP prod; forgot UI always promises email | **PARTIAL/MISLEADING** | P0 | honest UI/flag when SMTP absent; test mock SMTP/invite |
| F-30 | Signup control (`DISABLE_SIGNUPS`) | prod true; code path exists; local signup tested upstream | DISABLED_CONFIG intentional | P1 | Keep closed; test local code path |
| F-31 | SSO/OAuth (`genericOAuth`, `OAUTH_*`) | code in `auth.ts:419+`; env unset; no IdP credentials | DISABLED_CONFIG (owner/blocker) | P2 | Document config/blocker; mock tests if feasible |
| F-32 | Rate limiting (`RATE_LIMITING_ENABLED`, `TRUSTED_PROXIES`) | default false prod; auth limits only if enabled; clientIp handles X-Forwarded-For | **DISABLED_CONFIG** | P1 | Evaluate enable true + trusted proxy; tests real IP |
| F-33 | Highlights + reader | `highlights`, reader routes, tests | WORKING | P2 | Regression |
| F-34 | Reader/offline mobile | mobile tests, offline articles/lists settings | WORKING/PARTIAL | P2 | Test |
| F-35 | Bulk actions | bookmark bulk routes/UI, tests | WORKING | P2 | Regression |
| F-36 | Wrapped/stats | `wrapped` route/components, tests? | WORKING | P2 | Regression |
| F-37 | Disabled admin links/help/profile navigation | ProfileOptions currently only settings/admin/cleanups/theme/signout; V7 removed external links; no `/help` or `/downloads` pages | **PARTIAL** | P1 | Add internal `/help`, `/downloads`, link in profile + settings |
| F-38 | Problem reports | `PROBLEM_REPORTS_EMAIL` unset → disabled, UI hidden | DISABLED_CONFIG honest | P3 | Document blocker |
| F-39 | Legal URLs (ToS/privacy) | env unset → links absent | DISABLED_CONFIG | P3 | Document/owner |
| F-40 | Chat (`CHAT_ENABLED`) | flag + tables only; no router/UI/worker | **DEAD_FLAG** | P3 | Document as no upstream feature |
| F-41 | Billing Stripe/RevenueCat | env unset → `isConfigured=false`, settings hidden | DISABLED_CONFIG | P3 | Out of scope/self-host |
| F-42 | V7: Vietnamese default + rebrand + AGPL + community sharing + related news + topics | V7 E2E prod 9/9, tests 1628, archive 200 | WORKING (must preserve) | P0 | Regression E2E |
| F-43 | V5 parity: revalidation etag/last-modified + snapshot FTS (D-27) | `changeKind` only new/earlier; FTS current text | **PARTIAL** | P2 | Implement revalidation + snapshot FTS if feasible; else decision |
| F-44 | V5 parity: social adapters/YouTube transcript/Reddit/Medium fallbacks (D-28) | SearXNG lanes + Reddit direct JSON + Medium RSS; no platform adapters/transcript | **PARTIAL** | P2 | Implement feasible YouTube transcript/Reddit/Medium; document paid blockers |
| F-45 | V5 archive_images 27 rows + async archive queue (D-23) | not migrated; V5 untouched; input archives sync | **PARTIAL/DECIDED** | P2 | Evaluate V5 backup read-only; migrate if safe or final decision |
| F-46 | V5 onboarding wizard (D-22) | 4-step empty state only | **PARTIAL/DECIDED** | P3 | Keep with evidence or add wizard |
| F-47 | V5 topic input archives export/UI | text archives, MD/JSON export, copy; async queue missing | PARTIAL | P2 | See F-45 |
| F-48 | V5 Android/iOS etc. not relevant | n/a | — | — | — |
| F-49 | `PUBLIC_HOST=hub.aisaoviet.com` vs `NEXTAUTH_URL=topic.aisaoviet.com` | env mismatch; check usage | **UNKNOWN/check** | P2 | Verify unused/align without DNS change |
| F-50 | Backup cron/system backup/restore drill | V7 `backup-v6.sh` cron, restore drill OK | WORKING | P0 | Re-run drill after V8 |

## 2. Trạng thái cuối V8 (Phase 8, bằng chứng ở `10-tests.md`, `12-e2e.md`, `13-deploy.md`)

| ID | Cuối V8 | Bằng chứng chính |
|---|---|---|
| F-01 | WORKING | prod smoke link crawl `example.com`: screenshot 63,593 B + PDF 90,484 B + archive 38,818 B |
| F-02 | WORKING (RESTORED AI) | prod smoke text bookmark + 6 bookmark thật tag/summary/embedding success |
| F-03 | WORKING (OCR vie RESTORED) | prod OCR ảnh tiếng Việt Tesseract `eng,vie` |
| F-04 | RESTORED | explicit public list/RSS owner; tests + prod E2E bước 7/9/10 |
| F-05 | WORKING | shared list/collaborator tests; prod list E2E |
| F-06 | WORKING | Meili 6 docs; FTS prod counts; search regression tests |
| F-07 | RESTORED (local embeddings) | semantic smoke 1 hit; `clientConfig` bật; 6 embedding success |
| F-08 | RESTORED | 6 bookmark thật tags success; OCR image vision tagging sau fix B28 |
| F-09 | RESTORED | 6 bookmark thật summary success (295–660 chars) |
| F-10 | WORKING | settings/UI giữ; env global bật; user admin default |
| F-11 | WORKING | tests + code giữ; default prompts tiếng Việt |
| F-12 | FIXED + RESTORED | prod phát hiện provider từ chối `detail`; fix `f744cf4`, smoke ảnh yêu cầu vision tags |
| F-13 | RESTORED | vector store bật; embeddings local; relevant tags dùng vector khi có |
| F-14 | FIXED | budget/usage/rate limit manual + admin; 6 bookmark requeue thành công |
| F-15 | RESTORED | OCR `eng,vie`, cache `/data/ocr-cache`; prod OCR text |
| F-16 | RESTORED | PDF + screenshot + full-page archive bật, cap 25 MB; prod smoke |
| F-17 | RESTORED | on-demand video bật; prod tải YouTube 629,172 B; auto tắt |
| F-18 | WORKING | rule engine worker start; tests giữ |
| F-19 | WORKING | feed worker start; visibility policy tests |
| F-20 | WORKING | webhook worker start; tests giữ |
| F-21 | WORKING | REST/OpenAPI prod E2E bước 3; API tests |
| F-22 | FIXED (artifact served) | CLI bundle 482,495 B HTTP 200; `--private`; chưa chạy live API key prod |
| F-23 | FIXED (artifact served) | MCP `visibility`; 60 tests; bundle trong CLI tar.gz |
| F-24 | FIXED (build/serve; load browser chưa chạy) | Chrome/Firefox zip 583,581 / 583,568 B HTTP 200; i18n vi/en + autoSavePrivate |
| F-25 | FIXED (APK BLOCKED) | 497 mobile tests; share-sheet private; APK 404 do thiếu toolchain |
| F-26 | WORKING | importer tests + visibility staging 0104 |
| F-27 | FIXED | export JSON v2 visibility + ts; prod E2E bước 5 |
| F-28 | FIXED | backup worker v2 + restore ts; prod backup tải zip hợp lệ; restore tests |
| F-29 | FIXED (email BLOCKED) | honest UI no-SMTP; invite copy/rotate/revoke prod E2E bước 1/6 |
| F-30 | WORKING (signup closed) | prod E2E signup disabled |
| F-31 | BLOCKED owner-input | OAuth code sẵn; chưa có IdP credentials, không bịa |
| F-32 | FIXED | `RATE_LIMITING_ENABLED=true`; prod backup probe 6th 429; auth 25 tests |
| F-33 | WORKING | tests giữ |
| F-34 | WORKING | mobile tests giữ |
| F-35 | WORKING | tests giữ |
| F-36 | WORKING | tests giữ |
| F-37 | FIXED | `/help`, `/downloads` nội bộ; prod E2E bước 2/4/11/12 |
| F-38 | BLOCKED config | ẩn khi chưa đặt email |
| F-39 | BLOCKED owner-input | ẩn khi chưa có URL pháp lý |
| F-40 | DEAD_FLAG | không có router/UI/worker chat; không tuyên bố |
| F-41 | DISABLED_CONFIG | self-host ngoài phạm vi |
| F-42 | WORKING | V7 E2E giữ + prod E2E V8 12/12; vi default, brand, AGPL, community |
| F-43 | FIXED (tests) | revalidation + snapshot FTS migration 0105 prod |
| F-44 | FIXED (tests; không scan thật) | YouTube/Reddit/Medium fallback tests; yt-dlp 2026.12.12 prod |
| F-45 | DECIDED | không migrate `archive_images`; V5 giữ nguyên |
| F-46 | DECIDED | giữ empty-state 4 bước |
| F-47 | PARTIAL/FIXED queue | async archive queue + retry ported; archive_images theo D-23-v8 |
| F-48 | n/a | — |
| F-49 | DOCUMENTED | `PUBLIC_HOST` chỉ compose label alias; canonical `topic.aisaoviet.com` |
| F-50 | WORKING | cron giữ; prod pre/post-deploy drill `integrity_check=ok`, migrations 106 |

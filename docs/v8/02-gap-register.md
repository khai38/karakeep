# 02 — Gap register (Phase 0 → V8 closing status)

Format: ID | gap | severity | phase | plan/evidence | status.
Status cuối: `FIXED` (code + test + deploy/verify nếu áp dụng), `BLOCKED` (môi trường/owner input, ghi rõ), `DECIDED` (quyết định có bằng chứng).

| ID | Gap | Severity | Phase | Kết quả / bằng chứng | Status |
|---|---|---|---|---|---|
| G-01 | Inference worker tắt; pending openai tasks; bookmark pending/failure | P0 | 1 | Bỏ `WORKERS_DISABLED_WORKERS`; worker `inference` chạy; 6 bookmark thật requeue xong `taggingStatus/summarizationStatus/embeddingStatus=success` (`13-deploy.md`) | FIXED |
| G-02 | Auto-tag/summary tắt; lang english; image model/schema/token config | P0 | 1 | Env prod: auto true, `INFERENCE_LANG=vietnamese`, `structured`, max 6000, model flash-1214, reasoning none; smoke + real bookmarks tiếng Việt OK. Vision `detail` bug phát hiện prod → fix `f744cf4` (V8-B28) | FIXED |
| G-03 | Manual summarize/worker/admin bypass budget/usage | P0 | 1 | `assertAiBudgetSync` + `recordAiUsageSync` mọi đường; rate limit AI; fail closed model lạ; tests `bookmarks.test.ts`, `admin.test.ts`, `aiBudget`; usage prod `ts_usage` 1257 rows / 0.607379 USD | FIXED |
| G-04 | Embeddings/semantic tắt; provider không có `/embeddings` | P1 | 1 | Local ONNX `Xenova/paraphrase-multilingual-MiniLM-L12-v2` 384d q8 cache `/data/models`; 6 bookmark embedding success; Meili 6 docs; semantic smoke hit; cost 0; `clientConfig` bật | FIXED |
| G-05 | OCR `vie` tắt, traineddata không cache | P1 | 2 | `OCR_LANGS=eng,vie`, `/data/ocr-cache` eng+vie; prod OCR ảnh Việt ra text (`prod-smoke-video.log`) | FIXED |
| G-06 | Video on-demand tắt | P1 | 2 | `CRAWLER_VIDEO_DOWNLOAD=false`, `_ON_DEMAND=true`, cap 50MB/600s; yt-dlp 2026.12.12 (V8-B27); prod tải YouTube 629,172 B | FIXED |
| G-07 | Archive/PDF/screenshot auto tắt; monolith risk | P1 | 2 | `STORE_PDF/FULL_PAGE_SCREENSHOT/FULL_PAGE_ARCHIVE=true`, cap 25MB; prod link crawl ra screenshot 63,593 B + PDF 90,484 B + archive 38,818 B; SSRF caveat ghi security | FIXED |
| G-08 | Public list/RSS regression community-only | P0 | 4 | Restore explicit sharing owner (owner private included, collaborator private/hidden excluded); warning UI; tests + prod E2E bước 7/9/10 | FIXED |
| G-09 | Backup/export thiếu visibility + `ts_*`; import mất visibility | P0 | 4 | Export v2 (`visibility`, `ts`), backup worker/export route/parser/importer + migration 0104; restore per-user transaction/idempotent; prod E2E export v2; backup worker 5 bản 315 B tải zip hợp lệ, bản 6 HTTP 429 | FIXED |
| G-10 | CLI migrate default community | P0 | 4 | CLI migrate truyền `visibility ?? "private"`; test code | FIXED |
| G-11 | Forgot-password UI misleading no SMTP; invite/reset | P0 | 3 | `emailConfigured` clientConfig; UI honest VN; invite trả `inviteUrl`, copy/rotate/revoke; prod E2E bước 1/6; SMTP/OAuth thật vẫn BLOCKED owner-input | FIXED (SMTP/OAuth BLOCKED) |
| G-12 | Rate limiting off | P1 | 3 | `RATE_LIMITING_ENABLED=true`, `TRUSTED_PROXIES` none; auth 25 tests; prod backup rate-limit probe 6th call HTTP 429 `TOO_MANY_REQUESTS` | FIXED |
| G-13 | Profile thiếu Help/Downloads; client artifacts chưa serve | P1 | 5/4 | `/help`, `/downloads` VN; profile/settings nav; zip Chrome/Firefox, CLI tar.gz, APK 404 honest; prod E2E bước 2; `/source` V8 archive 200 | FIXED |
| G-14 | Extension thiếu lang switcher/Firefox build | P2 | 5 | `lang` vi/en + `autoSavePrivate`; build Chrome+Firefox zip; typecheck pass; chưa load-unpacked thật trong browser (ghi rõ) | FIXED (load browser chưa chạy) |
| G-15 | Mobile share-sheet auto-save no private; không APK toolchain | P1/P2 | 5 | `shareSheetSavePrivate` + queue visibility; 497 mobile tests; APK **BLOCKED** thiếu Java/Android SDK (`ANDROID_HOME` trống, không có android project); `/downloads` ghi chưa có APK | FIXED (APK BLOCKED) |
| G-16 | V5 revalidation etag/last-modified/changeKind updated | P2 | 6 | Conditional fetch + etag/lastModified + reject degrade + bounded 10/scan; pipeline test; chưa chạy scan thật prod trong V8 | FIXED (test/integration) |
| G-17 | V5 snapshot FTS | P2 | 6 | Migration 0105 FTS5 snapshot + trigger rebuild; search join snapshot/bm25/title fallback; parity test; prod FTS counts 649 snapshots / 706 docs | FIXED |
| G-18 | V5 YouTube transcript/Reddit/Medium fallback | P2 | 6 | yt-dlp metadata+sub VTT vi/en; Reddit OAuth/public/SearXNG/Arctic; Medium RSS/SearXNG; sources 5 tests + pipeline; prod yt-dlp 2026.12.12 verified qua video; scan thật Reddit/Medium không chạy V8 | FIXED (test/integration) |
| G-19 | V5 archive_images 27 rows + async archive queue | P2 | 6 | Async queue+retry owner-only ported + tests; archive_images **DECIDED không migrate** (schema khác, giữ backup V5, không chạm V5 trước 2026-12-26) | DECIDED |
| G-20 | V5 onboarding wizard | P3 | 6 | Giữ empty-state 4 bước hiện có, không thêm wizard trùng | DECIDED |
| G-21 | PUBLIC_HOST mismatch, dead flags/legal/problem reports | P3 | 3/4 | Document `PUBLIC_HOST` compose-label alias; `CHAT_ENABLED` dead flag; legal/problem reports ẩn khi thiếu config | DECIDED |
| G-22 | V7 regression sweep/ACL/tests | P0 | 4/7 | Full suites isolated pass; visibility/search/lists/import/backup tests; dev E2E 10/10, prod E2E 12/12 | FIXED |
| G-23 | Tests/E2E/review/deploy/docs/archive/tag | P0 | 7/8 | Gates pass; independent review 7 findings fixed; image V8 deploy; backups/drill; QA cleanup sạch; docs 13/18; archive V8 + tag `v8.0.0`; đã push branch+tag lên fork `khai38/karakeep` sau khi được phép | FIXED |

## Blocker/decision thật còn lại

- SMTP/OAuth/IdP: thiếu credentials/owner input → không bịa; UI honest, invite copy link hoạt động.
- Mobile APK: thiếu Java/Android SDK trong môi trường → không có artifact; `/downloads` hiện "Chưa có bản APK".
- Upstream docker E2E/plugins tests: không chạy do giới hạn disk/build cache môi trường; thay bằng browser E2E thật dev/prod + unit/integration.
- `archive_images` V5 (27 rows) không migrate; V5 giữ nguyên đến sau 2026-12-26.
- Extension load-unpacked thật trong Chrome/Firefox và CLI/MCP real prod API key chưa chạy trong V8 (đã build/test/serve/typecheck); ghi rõ là việc kiểm thử bổ sung, không tuyên bố đã chạy.
- Scan thật TopicScanner (revalidation/YouTube/Reddit/Medium) ở prod không chạy trong V8 để tránh phát sinh chi phí/ghi dữ liệu thật; đã unit/integration test và migrate 0105 chạy thật.

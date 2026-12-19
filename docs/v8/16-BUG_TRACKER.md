# 16 — Bug tracker (V8)

Format: ID | severity | area | bug | fix | verification | status.

| ID | Sev | Area | Bug | Fix | Verify | Status |
|---|---|---|---|---|---|---|
| V8-B01 | P0 | Cost | `bookmarks.summarizeBookmark` gọi LLM không check budget/usage/rate limit | `assertAiBudgetSync` + `recordAiUsageSync` + rate limit `ai_summarize`; lỗi tiếng Việt | `bookmarks.test.ts`; trpc 590 pass | FIXED |
| V8-B02 | P0 | Cost | Worker tag/summary/image/embedding/OCR-LLM không guard budget/ghi usage | Guard + `recordAiUsageSync` mọi worker path; route constants `karakeep_*` | workers 162 pass, shared-server 72 pass | FIXED |
| V8-B03 | P0 | Cost | Model không có giá âm thầm tính 0 | `assertKnownModelPriceSync` fail closed trước call; admin UI yêu cầu giá | `bookmarks.test.ts` fails closed test | FIXED |
| V8-B04 | P1 | Cost | Một số đường bỏ qua giá cached input | `modelCostSync` nhận `cachedTokens` ≤ input, dùng `cached_input_usd_per_1m` | budget tests | FIXED |
| V8-B05 | P1 | OCR | `vie` tắt; cache traineddata không persistent | `OCR_CACHE_DIR=/data/ocr-cache`; copy eng/vie traineddata prod volume; `OCR_LANGS=eng,vie` | smoke conf 95 + prod file sizes; prod OCR test | FIXED |
| V8-B06 | P1 | Video | Downloader không enforce post-stat size cap | `yt-dlp -f best[filesize<N M]` + `--max-filesize`; worker stat lại, xoá nếu vượt + warning | unit tests; prod cấu hình on-demand 50MB | FIXED |
| V8-B07 | P0 | Auth UX | Forgot/verify/check-email UI misleading khi chưa SMTP | `emailConfigured` clientConfig; UI thông báo chưa cấu hình, ẩn gửi lại | dev E2E bước 1; auth 25 pass | FIXED |
| V8-B08 | P0 | Invites | Invite/resend báo gửi email dù không SMTP, không có link để gửi tay | Trả `{inviteUrl, emailSent}`; list có `inviteUrl`; dialog/row copy link, rotate link, toast rõ; bỏ toast `duration` lỗi type | trpc invites 23 pass; dev E2E bước 6 | FIXED |
| V8-B09 | P0 | Privacy | Public list/RSS chỉ trả bookmark community (regression V7) | `publicListCond = isNull(communityHiddenAt)`; warning UI public/RSS; community feed/search độc lập | sharedLists + community tests; dev E2E bước 7 | FIXED |
| V8-B10 | P0 | Backup | Export/backup thiếu visibility & toàn bộ `ts_*`; import mất visibility | Export schema v2 (`visibility` + `ts`); exporter/parser/importer/staging cột visibility (0104); backup worker/export route/CLI; `backup.ts` export/restore per-user | shared import-export tests; backup.test.ts; dev E2E bước 5 | FIXED |
| V8-B11 | P0 | Privacy | Import/RSS/CLI migrate mặc định community (trái policy legacy private) | Import/rss/CLI default `private`; legacy export thiếu field → private | trpc bookmarks tests; CLI code | FIXED |
| V8-B12 | P1 | Security | `RATE_LIMITING_ENABLED=false` production | Bật `true` prod; giữ trusted proxy none; in-memory limiter + limiter DB TopicScanner | auth 25 tests; prod probe Phase 8 | FIXED (deploy pending) |
| V8-B13 | P1 | UX/AGPL | Profile thiếu Help/Downloads; link/download client chết; link karakeep docs | `/help`, `/downloads` tiếng Việt; profile + settings nav; downloads zip/tar; SDK README trỏ OpenAPI nội bộ | dev E2E bước 2,4; no karakeep.com assertion | FIXED |
| V8-B14 | P2 | Extension | Thiếu chuyển ngôn ngữ runtime; Firefox build; auto-save không chọn private | `lang` vi/en + `autoSavePrivate`; i18n toàn popup/options; build Chrome+Firefox zip | zip listing; typecheck extension pass | FIXED |
| V8-B15 | P1 | Mobile | Share-sheet luôn community, không private; không APK | `shareSheetSavePrivate` setting + queue visibility; APK blocker toolchain (không giả) | mobile 497 pass, pendingBookmarks 10 pass | FIXED (APK BLOCKED) |
| V8-B16 | P1 | CLI/MCP | CLI/MCP thiếu chọn private; MCP default addr sai; docs ngoài | CLI `--private`; MCP visibility input; default `topic.aisaoviet.com`; bundle tar.gz + README | build + smoke --help; bundle grep | FIXED |
| V8-B17 | P2 | Parity | Revalidation etag/last-modified/304 + changeKind updated thiếu; `safeFetchText` coi 304 là redirect | Conditional fetch + lưu etag/lastModified + revalidate recent docs bounded + reject degrade; net xử lý 304 | pipeline test | FIXED |
| V8-B18 | P2 | Search | Search không index/rank snapshot, có thể lộ bản rewrite hiện tại | Migration 0105 FTS5 snapshot + trigger/rebuild; search join snapshot, bm25, title LIKE fallback, không fallback snapshot→current | parity test; migrate prod | FIXED |
| V8-B19 | P2 | Parity | YouTube không transcript; Reddit/Medium không fallback | yt-dlp metadata+phụ đề VTT vi/en; Reddit OAuth/public/SearXNG + Arctic hydrate; Medium SearXNG fallback | sources 5 tests + pipeline YouTube test | FIXED |
| V8-B20 | P2 | Topics | Archive fetch đồng bộ khi tạo topic, không retry | Queue `topic_archive_queue` + worker + `processTopicArchive` + `retryArchive` owner-only + UI pending/retry | archive.test.ts 2 pass; workers log prod | FIXED |
| V8-B21 | P3 | Infra | `PUBLIC_HOST` mismatch; dead flags | Tài liệu hóa `PUBLIC_HOST` chỉ là Traefik label hub; `PROBLEM_REPORTS_EMAIL` off; `CHAT_ENABLED` dead flag không UI | docs 06; config check | DOCUMENTED |
| V8-B22 | P1 | Gates | Lint/typecheck lỗi do code mới (unused var, unsafe optional chain, toast duration, 304 type) | Sửa + format; test cũ public list cập nhật theo hành vi explicit sharing | 23/23 typecheck, 21/21 lint/format; tests isolated pass | FIXED |
| V8-B23 | P1 | Tests env | `pnpm test` song song làm 2 signup test timeout; docker e2e/plugins fail do build image lớn/disk | Chạy isolated 25/25 web; ghi blocker docker env | `10-tests.md`, `12-e2e.md` | DOCUMENTED |

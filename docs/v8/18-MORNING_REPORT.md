# 18 — Báo cáo buổi sáng V8 (2026-12-19)

## 1. Tóm tắt điều hành

Đã khôi phục và deploy V8 **Sao Việt Bookmark** lên production `https://topic.aisaoviet.com` (project `karakeep-v6`, chỉ recreate `karakeep-v6-web-1`; V5 và container khác không bị chạm). Kiến trúc Karakeep native giữ nguyên (TS/Next.js/SQLite/Drizzle/Better Auth/tRPC/Liteque/Meilisearch, một `/data/db.db` + `/data/queue.db`); V7 Vietnamese-first, brand Sao Việt, nguồn AGPL, lưu cộng đồng mặc định + checkbox riêng tư, dữ liệu cũ private, giới hạn ngân sách đều được giữ.

- Ảnh production cuối: `karakeep-v6:local` = `sha256:5bc3d4a93fbf86a7bb1afda307d9588d979e1f36997f0963a17536647f5489af`, `SERVER_VERSION=v8.0.0`, health `healthy`, `/api/version` = `v8.0.0`.
- Code commit deploy/archive: `10e27a7`; docs commit `8b1f0f7`; tag annotated `v8.0.0` trỏ `8b1f0f7`; đã push branch `feat/topicscanner-v6` + tag `v8.0.0` lên fork `khai38/karakeep` sau khi chủ dự án lệnh “Push ngay” (origin là upstream `karakeep-app/karakeep`, không có quyền push).
- Source archive V8: `apps/web/public/agpl/saoviet-v8.0.0-source.tar.gz` 96,609,536 B sha256 `04095df734e3476f66c510541525d7fdffbc8851010587961a5754320cb8b418`, served `/agpl/...` HTTP 200; `/source` liệt kê; archive V6/V7 giữ.
- Dữ liệu thật cuối: 6 bookmarks (3 private, 3 community) đều tag/summary/embedding **success**; 16 topics; 12 assets của admin; 15 tag admin; 0 QA leftovers; queue 0; Meili 6 docs; disk còn 21G/150G (87%).
- Chi phí thật: `ts_usage` 1338 rows, tổng `0.619756` USD (gồm lịch sử TopicScanner + QA tests); các call V8 tốn ~0.005 USD; local embedding 0; không thêm provider/credit/API key.

## 2. Đã khôi phục/fix gì

- **AI**: bật inference worker; auto-tag + auto-summary tiếng Việt; model `deepseek-ai/deepseek-v4.1-flash-1214`; structured output; guard budget + ghi `ts_usage` + rate limit cho manual/worker/admin; fail-closed model lạ; sửa header `X-Title` ASCII (ByteString) và bỏ `image_url.detail` do provider trả 400 malformed JSON; 6 bookmark thật và ảnh OCR có vision tags + summary thật.
- **Semantic/embedding**: local ONNX `Xenova/paraphrase-multilingual-MiniLM-L12-v2` 384d q8 cache `/data/models`; sửa image copy `libonnxruntime.so.1` và externalize `onnxruntime-node` trong tsdown; 6 embedding success, semantic smoke hit 1, Meili `bookmarks`/`bookmarks_vectors` 6 docs.
- **OCR/archive/video**: OCR `eng,vie` cache `/data/ocr-cache`, prod OCR tiếng Việt; PDF + screenshot + full-page archive bật (cap 25 MB); video on-demand bật (auto tắt, cap 50 MB/600s), nâng yt-dlp 2026.12.12 + format `filesize_approx`; prod tải video 629,172 B; link crawl ra screenshot 63,593 B + PDF 90,484 B + archive 38,818 B.
- **Auth/email/admin/rate limit**: UI honest khi thiếu SMTP (forgot/verify/check-email), invite trả link copy được/rotate/revoke không giả gửi mail; `RATE_LIMITING_ENABLED=true` (probe lần 6 HTTP 429); signup vẫn đóng (`DISABLE_SIGNUPS=true`); SMTP/OAuth giữ **BLOCKED** đúng sự thật.
- **Public list/RSS + visibility + backup/restore**: explicit sharing owner (kể cả private của chủ list, loại private collaborator + hidden), cảnh báo UI; export/backup JSON v2 có `visibility` + `ts`; import/RSS/CLI default private; restore `ts` per-user transaction/idempotent; migration 0104/0105 (FO snapshot FTS) chạy thật prod.
- **Clients/Help/Downloads**: extension Chrome+Firefox i18n vi/en + autoSavePrivate; mobile share-sheet private; CLI `--private`, MCP `visibility`; `/help` + `/downloads` nội bộ thay link Karakeep; artifacts served (Chrome/Firefox zip, CLI tar.gz 482,495 B); APK **BLOCKED** do thiếu toolchain, UI ghi rõ + HTTP 404.
- **V5 parity**: revalidation etag/last-modified + `changeKind=updated`, snapshot FTS rank + pinned saved, YouTube transcript/Reddit/Medium fallback, async topic archive queue/retry; tests pass; không migrate `archive_images` (quyết định, V5 giữ nguyên đến sau 2026-12-26).
- **Bug prod đã fix trong đêm**: V8-B24 `X-Title` ByteString; V8-B25 thiếu `libonnxruntime.so.1`; V8-B26 tsdown bundle onnxruntime-node; V8-B27 yt-dlp n-challenge + `filesize_approx`; V8-B28 provider từ chối `image_url.detail` (`f744cf4`). Chi tiết `16-BUG_TRACKER.md`.

## 3. Bằng chứng kiểm thử (image cuối)

- Unit/integration isolated: shared 15 files/**196 tests**, shared-server 72, trpc 590, workers 19 files/**163 tests**, web 111, mcp 60, api 28, mobile 497 — pass; typecheck/lint/format pass toàn repo (65/65 tasks pre-commit hook; logs `*-final.log`).
- Prod functional smoke **4/4** (`logs/prod-smoke-video.log`): text AI tag/summary/embedding/semantic; OCR ảnh Việt + vision tags + summary; link screenshot/PDF/archive; video YouTube 629,172 B. Tất cả bookmark QA xoá sạch.
- Prod browser E2E **12/12** (`logs/e2e-prod.log`), Playwright + Chrome thật, mobile 375×812 + dark mode, ảnh `screenshots/prod-01`…`prod-16`.
- Backup/rate-limit prod (`logs/prod-backup-ratelimit.log`): 5 backup zip hợp lệ, lần 6 HTTP 429, xoá sạch. DB backup post-deploy pre-QA `integrity_check=ok`, migrations 106; backup pre-redeploy 6,568,172 B sha `3e977aa1...`.
- QA cleanup: 0 rows `%qa-v8-%` trên mọi bảng, FK check sạch, queue 0, Meili qaHits 0; 70 `ts_usage` QA preserved với `user_id=NULL`.
- `13-deploy.md` ghi đầy đủ timeline, hash, tag, rollback, log QA artifact.

## 4. Blocker/quyết định còn lại (không giấu)

- **SMTP/OAuth**: thiếu credentials/IdP thật → BLOCKED owner-input; UI honest; invite copy-link hoạt động.
- **Mobile APK**: thiếu Java/Android SDK trong môi trường → không build; `/downloads` ghi "Chưa có bản APK" (404). Cần build trên máy có toolchain/EAS.
- **Extension**: mới build/serve/typecheck, chưa load-unpacked thật trong Chrome/Firefox.
- **CLI/MCP**: build/bundle/serve/test, chưa chạy live API key prod.
- **TopicScanner scan thật**: revalidation/YouTube transcript/Reddit/Medium mới unit/integration test, không chạy scan thật prod trong V8 (tránh phát sinh chi phí/ghi dữ liệu thật); FTS 0105 đã chạy thật prod (649 snapshot rows).
- **Per-user restore `ts_*`**: integration tests + export/backup prod, chưa restore trên dữ liệu thật admin.
- **Upstream docker E2E/plugins tests**: không chạy do giới hạn disk/build cache môi trường; thay bằng E2E browser thật.
- **QA cleanup log**: có 6 dòng error crawler lúc 15:39:17Z do xoá bookmark QA video khi job đang chạy (`FOREIGN KEY constraint failed`/`bookmark doesn't exist`); không liên quan dữ liệu thật, queue rỗng sau đó.
- **Archive/docs**: archive tạo từ code commit `10e27a7`; commit docs cuối (gồm báo cáo này) là docs-only, không nằm trong archive; runtime code trùng tag `v8.0.0`. Commit docs bổ sung ghi trạng thái push nằm sau tag trên branch `feat/topicscanner-v6` (tag không dời).

## 5. Models/agents thực tế đã dùng

- Chính: Claude Opus 4.7 (`claude-opus-4-7`) trong Claude Code (desktop Code tab), điều phối toàn bộ audit/sửa/test/deploy/docs.
- 1 subagent review độc lập (general-purpose, fresh context) đọc diff V8 báo 7 finding — đã triage/sửa (ghi `11-security-review.md`).
- Browser thật: Playwright + Chrome (E2E dev/prod, smoke API qua page context); bash/node/python/sqlite local + VPS; Docker build local → load VPS.
- LLM provider hiện hữu `deepseek-ai/deepseek-v4.1-flash-1214` (OpenAI-compatible) cho tag/summary/vision; embedding local `Xenova/paraphrase-multilingual-MiniLM-L12-v2` (ONNX CPU); OCR Tesseract.js `eng,vie`; yt-dlp 2026.12.12; monolith/Chrome PDF. Không thêm model/provider trả phí mới; không dùng agent/model bịa.

## 6. Bàn giao

- Git: branch `feat/topicscanner-v6`, commit code tới `10e27a7` + commit docs/screenshots/logs `8b1f0f7` + commit docs bổ sung trạng thái push; tag annotated `v8.0.0` @ `8b1f0f7`; đã push lên fork `khai38/karakeep` (https://github.com/khai38/karakeep), không push upstream.
- Docs: `docs/v8/00…18` (trừ file này có 13), screenshots 12 dev + 16 prod, logs đầy đủ.
- Rollback: `karakeep-v6:v7-rollback` (`282f5d466d70...`) + backup pre-v8 + `14-backup-restore.md`.
- Việc chủ sản phẩm quyết định: cung cấp SMTP/IdP nếu muốn email/SSO thật; build APK trên máy có Android SDK/EAS; có muốn chạy scan thật kiểm Reddit/Medium/YouTube trên prod; có muốn push/tag remote.

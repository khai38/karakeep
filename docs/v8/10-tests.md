# 10 — Test & gate evidence

Ngày: 2026-12-19. Logs lưu trong `docs/v8/logs/` (xem cuối file).

## 1. Unit / integration tests chạy đủ (isolated)

| Package | Lệnh | Kết quả |
|---|---|---|
| `@karakeep/shared` | `pnpm --filter @karakeep/shared test` (vitest) | 15 files / **196 tests** pass (`tests-shared-final.log`; thêm test ASCII header + không gửi `image_url.detail`) |
| `@karakeep/shared-server` | vitest | 10 files / 72 tests pass (có pipeline revalidation, snapshot FTS, sources, archive, backup) |
| `@karakeep/trpc` | `pnpm --filter @karakeep/trpc exec vitest run` | 29 files / 590 tests pass (sau khi cập nhật test public list) |
| `@karakeep/workers` | vitest run | 19 files / **163 tests** pass (`tests-workers-final.log`; thêm `video/common.test.ts` format selector `filesize_approx`) |
| `@karakeep/web` | `pnpm --filter @karakeep/web test` | 13 files / 111 tests pass |
| `@karakeep/mcp` | vitest | 7 files / 60 tests pass |
| `@karakeep/api` | vitest | 5 files / 28 tests pass |
| `@karakeep/mobile` | `pnpm --filter @karakeep/mobile test` | 6 files / 497 tests pass |
| `@karakeep/cli` | không có test script; smoke `--help` | pass (manual) |

Ghi chú: lần chạy `pnpm test` song song toàn repo làm 2 test signup `apps/web/server/auth.test.ts` timeout 5s do load nặng khi đồng thời docker build e2e; chạy lại isolated pass 25/25, web suite pass 111/111. Không sửa timeout/không skip test.

## 2. Các suite yêu cầu Docker build image lớn

- `@karakeep/e2e_tests#test` và `@karakeep/plugins#test`: fail trong môi trường này do `docker compose up --build` (build aio image; disk host còn ~21GB, Docker build cache 47.9GB; bị interrupt/không đủ tài nguyên). Không chạy được trong phiên; thay bằng E2E browser thật trên dev/prod ở `12-e2e.md`. Ghi blocker môi trường.
- Lưu ý: không xoá Docker build cache của host (có thể ảnh hưởng build/container khác) khi chưa được phép.

## 3. Typecheck / lint / format

- Cuối cùng sau fix `image_url.detail`: pre-commit hook chạy `turbo run typecheck lint format` **65/65 tasks successful** (26 packages, 0 warning/error); `pnpm typecheck` (23 tasks), `pnpm lint` (21/21), `pnpm format` (21/21) exit 0 — log `typecheck-final.log`, `lint-final.log`, `format-final.log` (một số task turbo cache hit do code không đổi ngoài 2 file đã format/test).
- Logs: `docs/v8/logs/typecheck*.log`, `lint*.log`, `format*.log`, `tests-*.log`.

## 4. Test mới bổ sung V8

- `packages/shared/localEmbeddings.test.ts` (vitest): token estimation/cache/dimension guard (2 tests).
- `packages/shared/inference.test.ts`: token usage fields + local embedding provider selection + ASCII X-Title header + ảnh không gửi `image_url.detail` (196 tests shared cuối).
- `apps/workers/workers/video/common.test.ts`: `buildVideoFormatSelector` có `filesize_approx` fallback (workers 163 tests cuối).
- `packages/shared-server/src/topics/__tests__/pipeline.test.ts`: revalidation 304/updated; YouTube yt-dlp transcript.
- `packages/shared-server/src/topics/__tests__/parity.test.ts`: snapshot FTS rank + pinned saved + title fallback.
- `packages/shared-server/src/topics/__tests__/sources.test.ts`: VTT parse, yt-dlp fake, Reddit OAuth/SearXNG/Arctic, Medium fallback (5).
- `packages/shared-server/src/topics/__tests__/archive.test.ts`: async archive create/process/retry (2).
- `packages/shared-server/src/topics/__tests__/backup.test.ts`: export/restore ts data per user + idempotent.
- `packages/shared/import-export/*.test.ts`: visibility + ts export/import/legacy default private.
- `packages/shared-server/src/topics/aiBudget.test.ts` / budget tests: prices, guard, usage.
- `packages/trpc/routers/bookmarks.test.ts`: manual summarize budget/rate-limit/known price; visibility defaults.
- `packages/trpc/routers/sharedLists.test.ts`: public explicit sharing; `community.test.ts` cập nhật public list explicit sharing + hidden exclude.
- `packages/trpc/routers/invites.test.ts`: no-SMTP link flow (23 tests file).
- `packages/trpc/routers/community.test.ts`, `apps/mobile/lib/pendingBookmarks.test.ts` (private queue 10 tests), `apps/web/server/auth.test.ts` (rate limiter 25 tests).

## 5. Test smoke thủ công đã chạy

- OCR smoke (trước compaction): tesseract.js v7 với `eng`+`vie`, conf 95.0, traineddata eng 5,199,098 B + vie 1,667,949 B.
- Local embedding model thật: tải `Xenova/paraphrase-multilingual-MiniLM-L12-v2` q8 vào `/tmp/v8-model-cache` (130 MB; `onnx/model_quantized.onnx`), `LocalEmbeddingClient.generateEmbeddingFromText` trả 2 vector 384 chiều, 17 token, cosine 0.619 giữa câu tiếng Việt và tiếng Anh, model load 51.6s lần đầu (`/tmp/v8-embed-test.log`). Cache này sẽ copy vào VPS `/data/models` khi deploy.
- Extension build Chrome/Firefox + zip listing.
- CLI bundle `--help`; build SDK/CLI/MCP.

## 6. Production tests (Phase 8)

- Dev E2E 10/10 (`12-e2e.md`), prod E2E browser **12/12** (`logs/e2e-prod.log`, image cuối).
- Prod functional smoke **4/4** (`logs/prod-smoke-video.log`): text AI/embedding/semantic, OCR ảnh Việt + vision tags + summary, link crawl screenshot/PDF/archive, video YouTube 629,172 B.
- Prod backup/rate-limit (`logs/prod-backup-ratelimit.log`): 5 backup zip hợp lệ 315 B, lần 6 HTTP 429, xoá sạch.
- Prod DB backup restore drill (`13-deploy.md`, `14-backup-restore.md`): integrity ok, migrations 106, counts khớp.
- QA cleanup: 0 rows `%qa-v8-%`, queue 0, Meili qaHits 0; 70 usage QA preserved `user_id=NULL`.

## 7. Chưa chạy / giới hạn ghi thật

- Upstream `@karakeep/e2e_tests#test` / `@karakeep/plugins#test` (docker build lớn) vẫn không chạy do môi trường.
- Extension load-unpacked thật; CLI/MCP live API key prod; TopicScanner scan thật (revalidation/YouTube/Reddit/Medium) trên prod; per-user restore trên dữ liệu thật admin: **chưa chạy** (ghi rõ `13-deploy.md` mục 8).
- SMTP/OAuth thật: BLOCKED owner-input; APK: BLOCKED toolchain.

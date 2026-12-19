# 15 — Runbook update (V8)

## 1. Thành phần runtime

- Web: Next.js standalone trong image `karakeep-v6:local` (aio target), compose `karakeep-v6` services `web`, `chrome`, `meilisearch`, `searxng`. Chỉ recreate `web` khi deploy.
- Workers (trong cùng container web, s6): crawler, inference (tag/summarize), embeddings, search indexing, admin maintenance, video, feed, asset preprocessing, webhook, rule engine, backup, import, TopicScanner scan/format/related-news/**topic archive**, scheduler.
- Queue DB `/data/queue.db`; topic archive queue `topic_archive_queue` (retries 2); openai queue `openai_queue`; embedding queue `embedding_queue` (internal tasks embed/index).
- DB `/data/db.db`; migrations tự chạy khi start. V8 thêm `0104_import_staging_visibility` và `0105_snapshot_fts` (FTS5 snapshot).

## 2. Biến môi trường V8 (giá trị thật trong `.env` production, mode 600)

| Biến | Giá trị V8 | Ghi chú |
|---|---|---|
| `INFERENCE_ENABLE_AUTO_TAGGING` | `true` | bật auto-tag |
| `INFERENCE_ENABLE_AUTO_SUMMARIZATION` | `true` | bật auto-summary |
| `INFERENCE_TEXT_MODEL` | `deepseek-ai/deepseek-v4.1-flash-1214` | có giá trong `DEFAULT_MODEL_PRICES` |
| `INFERENCE_IMAGE_MODEL` | `deepseek-ai/deepseek-v4.1-flash-1214` | vision probe HTTP 200 (image_tokens) |
| `INFERENCE_LANG` | `vietnamese` | prompt tag/summary tiếng Việt |
| `INFERENCE_OUTPUT_SCHEMA` | `structured` | `json_schema` probe HTTP 200 |
| `INFERENCE_MAX_OUTPUT_TOKENS` | `6000` | đủ cho reasoning/structured |
| `INFERENCE_CONTEXT_LENGTH` | `16000` | context model |
| `OPENAI_REASONING_EFFORT` / `OPENAI_IMAGE_REASONING_EFFORT` | `none` | khớp cách TopicScanner dùng; tránh content rỗng do reasoning |
| `WORKERS_DISABLED_WORKERS` | (xoá khỏi .env) | bật lại inference worker |
| `OCR_LANGS` | `eng,vie` | traineddata trong `/data/ocr-cache` |
| `OCR_CACHE_DIR` | `/data/ocr-cache` | eng 5,199,098 B + vie 1,667,949 B đã copy |
| `CRAWLER_VIDEO_DOWNLOAD` | `false` | không auto tải video |
| `CRAWLER_VIDEO_DOWNLOAD_ON_DEMAND` | `true` | nút tải video theo yêu cầu |
| `CRAWLER_VIDEO_DOWNLOAD_MAX_SIZE` | `50` | MB |
| `CRAWLER_VIDEO_DOWNLOAD_TIMEOUT_SEC` | `600` | giây |
| `CRAWLER_STORE_PDF` | `true` | lưu PDF |
| `CRAWLER_FULL_PAGE_SCREENSHOT` | `true` | screenshot toàn trang |
| `CRAWLER_FULL_PAGE_ARCHIVE` | `true` | monolith archive |
| `CRAWLER_FULL_PAGE_ARCHIVE_MAX_SIZE_MB` | `25` | cap |
| `EMBEDDING_LOCAL_MODEL` | `Xenova/paraphrase-multilingual-MiniLM-L12-v2` | local ONNX, không gọi API |
| `EMBEDDING_LOCAL_CACHE_DIR` | `/data/models` | cache 130 MB (`/data/models/Xenova/.../onnx/model_quantized.onnx`) |
| `EMBEDDING_LOCAL_DTYPE` | `q8` | |
| `EMBEDDING_DIMENSIONS` | `384` | khớp model |
| `EMBEDDING_ENABLE_AUTO_INDEXING` | `true` | auto embed bookmark mới |
| `SEMANTIC_SEARCH_ENABLED` | `true` (default) | `clientConfig.semanticSearchEnabled` chỉ true khi embedding configured + semantic search bật |
| `RATE_LIMITING_ENABLED` | `true` | limiter chung (memory; single web) |
| `DISABLE_SIGNUPS` | giữ `true` | không mở signup |
| `TRUSTED_PROXIES` | không đặt (`none`) | 1 Traefik; XFF rightmost là client thật |

Không thêm provider/credit mới; không đặt SMTP/OAuth giả. `PROBLEM_REPORTS_EMAIL`/`LEGAL_*` để trống → UI ẩn tính năng tương ứng.

## 3. Caches & data persistent (volume `karakeep-v6_data` → `/data`)

- `/data/db.db`, `/data/queue.db`, `/data/assets`.
- `/data/models/Xenova/paraphrase-multilingual-MiniLM-L12-v2/{config.json,tokenizer.json,tokenizer_config.json,onnx/model_quantized.onnx}` (130 MB, owner node).
- `/data/ocr-cache/{eng,vie}.traineddata` (6.6 MB, owner node).
- Nếu cache model bị mất, `LocalEmbeddingClient` sẽ tải lại từ HuggingFace khi job đầu chạy (cần mạng); pre-seed để tránh chậm/không có mạng.

## 4. Vận hành thường ngày

- Health: `curl -s http://127.0.0.1:8094/api/health`.
- Xem log: `docker logs --tail 200 karakeep-v6-web-1` (tìm `error`, `fatal`, `embeddingsWorker`, `inference`, `topicArchiveWorker`).
- Kiểm tra queue: đọc `/data/queue.db` bảng `tasks` (status pending/running), hoặc Admin → Background jobs.
- AI usage/budget: bảng `ts_usage` (cột `step` = route `karakeep_*`), `ts_model_prices` (rỗng → default prices), `TOPICSCANNER_MONTHLY_BUDGET_USD=100`; admin TopicScanner tab Bảng giá/Hạn mức.
- Retry inference thủ công (admin): trang Admin → Bookmarks/Debugger hoặc mutation admin `retagBookmarks`/`resummarize`/`regenerateAllBookmarkEmbeddings` (đã guard budget + rate limit). V8 dùng cho bookmark pending/failure tồn từ V7; không xoá bookmark.
- Retry archive TopicScanner: owner mở topic → card bản gốc → nút "Lưu lại bản gốc" (rate limit 10/60s); queue worker `topic_archive_queue`.
- Backup: script daily `~/sites/hub.aisaoviet.com/backup-v6.sh` (DB gzip 14 ngày, `~/backups/karakeep-v6/`). Backup per-user app: `/api/bookmarks/export?format=json` (version 2 + `ts`) và backup worker.
- Restore: xem `14-backup-restore.md` (drill + rollback).

## 5. Sự cố thường gặp

| Triệu chứng | Kiểm tra | Xử lý |
|---|---|---|
| Auto-tag/summary không chạy | `WORKERS_DISABLED_WORKERS` còn `inference`? log worker; queue `openai_queue`; budget `ts_usage` | Bỏ cờ disable; requeue admin; kiểm tra model/giá |
| Lỗi "ByteString ... character ... 7879" | Header `X-Title` có ký tự tiếng Việt | Dùng `BRAND_NAME_ASCII` (đã fix `d57b1bb`), restart web |
| Lỗi "Chưa cấu hình giá cho model..." | model không có trong `ts_model_prices`/DEFAULT | Thêm giá trong Admin → Bảng giá AI hoặc dùng model có sẵn |
| Embedding chậm/lỗi model | `/data/models/Xenova/...` tồn tại; log `[embeddings]`; `libonnxruntime.so.1` trong image; `onnxruntime-node` external trong `apps/workers/tsdown.config.ts` | Copy lại cache; kiểm tra quyền node; rebuild image nếu thiếu lib/external; tăng `EMBEDDING_JOB_TIMEOUT_SEC` nếu máy chậm |
| OCR không ra tiếng Việt | `/data/ocr-cache/vie.traineddata`; `OCR_LANGS` | Copy traineddata, restart web |
| Vision tagging lỗi 400 "Received malformed JSON body" | Provider nhận field `detail` trong `image_url` | Client đã bỏ `detail` (`f744cf4`); nếu đổi provider cần smoke lại |
| Semantic search UI tắt | `clientConfig.semanticSearchEnabled`; cần `EMBEDDING_LOCAL_MODEL` + `EMBEDDING_DIMENSIONS=384` + `SEMANTIC_SEARCH_ENABLED=true` | Kiểm tra env, restart |
| Revalidation không cập nhật tin | log `revalidation_*`; nguồn xã hội bị loại; window 48h; tối đa 10/scan | Bình thường với social/feed; chạy scan mới cho tin cũ hơn 48h |
| FTS snapshot lỗi | `select count(*) from ts_document_snapshots_fts`; migration 0105 | Chạy lại migration hoặc `INSERT INTO ts_document_snapshots_fts(ts_document_snapshots_fts) VALUES('rebuild')` |
| Rate limit chặn nhầm | Header X-Forwarded-For; log auth | Login 10/15p/IP + 50/15p/email; chờ/đổi IP hoặc nới code + restart |
| Public list lộ private ngoài ý muốn | Chủ list bật public/RSS | Tắt toggle; cảnh báo UI đã ghi rõ; đây là hành vi explicit |
| Video YouTube lỗi n-challenge / không chọn được format | log `[VideoCrawler]`; `yt-dlp --version` trong container phải `2026.12.12`; format selector có `filesize_approx` | Rebuild image với `YTDLP_VERSION=2026.12.12`; kiểm tra `--max-filesize` |
| Deploy lỗi | `docker compose ... up -d web`; health; log | Rollback theo `14-backup-restore.md` |

## 6. Lệnh kiểm chứng/smoke nhanh

```bash
# Health/version
curl -sS http://127.0.0.1:8094/api/health
curl -sS https://topic.aisaoviet.com/api/version

# Prod functional smoke (cần QA env E2E_ADMIN_EMAIL/E2E_PASSWORD/QA_RUN_ID; xoá bookmark QA trong finally)
set -a; source /tmp/v8-qa.env; set +a
E2E_BASE_URL=https://topic.aisaoviet.com \
SMOKE_VIDEO_URL="https://www.youtube.com/watch?v=jNQXAC9IVRw" \
SMOKE_VIDEO_TIMEOUT_MS=150000 \
node packages/e2e_tests/scripts/v8-prod-smoke.mjs

# Prod browser E2E
E2E_BASE_URL=https://topic.aisaoviet.com \
E2E_SCREENSHOT_DIR=/home/khai/dev/karakeep/docs/v8/screenshots \
node packages/e2e_tests/scripts/v8-prod-e2e.mjs

# Source archive rebuild từ commit sạch (archive current phải khớp commit code chạy)
git archive --prefix=saoviet-v8.0.0/ HEAD | gzip -9 > apps/web/public/agpl/saoviet-v8.0.0-source.tar.gz
```

## 7. AGPL / source

- `/source` liệt kê archive; `/agpl/saoviet-v8.0.0-source.tar.gz` là mã nguồn V8 tương ứng image đang chạy: 96,609,536 B, sha256 `04095df734e3476f66c510541525d7fdffbc8851010587961a5754320cb8b418`, tạo từ code commit `10e27a7` (commit docs cuối là docs-only sau đó). Giữ V6/V7 archive; không xoá LICENSE/attribution.
- QA cleanup production (sau smoke/E2E): xoá user `qa-v8-*@example.invalid` (cascade), xoá `bookmarkTags` QA, xoá `ts_rate_limits` QA, giữ `ts_usage` QA với `user_id=NULL`; verify `leftovers {}`, `foreign_key_check []`, queue 0, Meili qaHits 0.

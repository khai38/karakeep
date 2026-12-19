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
| Lỗi "Chưa cấu hình giá cho model..." | model không có trong `ts_model_prices`/DEFAULT | Thêm giá trong Admin → Bảng giá AI hoặc dùng model có sẵn |
| Embedding chậm/lỗi model | `/data/models/Xenova/...` tồn tại; log `[embeddings]` | Copy lại cache; kiểm tra quyền node; tăng `EMBEDDING_JOB_TIMEOUT_SEC` nếu máy chậm |
| OCR không ra tiếng Việt | `/data/ocr-cache/vie.traineddata`; `OCR_LANGS` | Copy traineddata, restart web |
| Semantic search UI tắt | `clientConfig.semanticSearchEnabled`; cần `EMBEDDING_LOCAL_MODEL` + `EMBEDDING_DIMENSIONS=384` + `SEMANTIC_SEARCH_ENABLED=true` | Kiểm tra env, restart |
| Revalidation không cập nhật tin | log `revalidation_*`; nguồn xã hội bị loại; window 48h; tối đa 10/scan | Bình thường với social/feed; chạy scan mới cho tin cũ hơn 48h |
| FTS snapshot lỗi | `select count(*) from ts_document_snapshots_fts`; migration 0105 | Chạy lại migration hoặc `INSERT INTO ts_document_snapshots_fts(ts_document_snapshots_fts) VALUES('rebuild')` |
| Rate limit chặn nhầm | Header X-Forwarded-For; log auth | Login 10/15p/IP + 50/15p/email; chờ/đổi IP hoặc nới code + restart |
| Public list lộ private ngoài ý muốn | Chủ list bật public/RSS | Tắt toggle; cảnh báo UI đã ghi rõ; đây là hành vi explicit |
| Deploy lỗi | `docker compose ... up -d web`; health; log | Rollback theo `14-backup-restore.md` |

## 6. AGPL / source

- `/source` liệt kê archive; `/agpl/saoviet-v8.0.0-source.tar.gz` là mã nguồn V8 tương ứng image đang chạy (tạo từ git commit sạch). Giữ V6/V7 archive; không xoá LICENSE/attribution.

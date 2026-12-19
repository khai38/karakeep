# 03 — AI inference, auto-tagging, auto-summarization, budget & rate limits

Ngày cập nhật: 2026-12-19 (Phase 1 code + tests; trạng thái production ghi rõ ở mục Deploy).

## 1. Hiện trạng Phase 0 và thay đổi V8

| Hạng mục | V7 / Phase 0 | V8 |
|---|---|---|
| Inference worker | `WORKERS_DISABLED_WORKERS=inference`; 4 task `openai_queue` pending; bookmark pending/failure | Code worker giữ nguyên, bổ sung budget guard + usage; bật worker bằng cách bỏ `inference` khỏi env khi deploy |
| Auto-tagging / auto-summarization | `INFERENCE_ENABLE_AUTO_TAGGING=false`, `INFERENCE_ENABLE_AUTO_SUMMARIZATION=false` | Cấu hình production: bật `true`, `INFERENCE_LANG=vietnamese`, model `deepseek-ai/deepseek-v4.1-flash-1214`, output schema + max output tokens đủ cho reasoning model |
| Manual summarize | `bookmarks.summarizeBookmark` gọi LLM trực tiếp, **không** kiểm tra budget/usage | `assertAiBudgetSync` trước call, `recordAiUsageSync` sau call, giới hạn tần suất `ai_summarize`, lỗi tiếng Việt |
| Worker LLM/embedding | Không guard/ghi usage | `tagging.ts`, `summarize.ts`, `embeddingsWorker.ts`, `assetPreprocessingWorker.ts` (OCR-LLM) đều guard + ghi `ts_usage` |
| Admin re-run/retag/resummarize | Không guard | Budget guard + rate limit `ai_bulk`; trả lỗi 429 tiếng Việt |
| Unknown model | Có thể âm thầm tính 0 | `assertKnownModelPriceSync`: model không có giá bị từ chối trước khi gọi provider; lỗi `UnknownModelPriceError` tiếng Việt |
| Cached input pricing | Một số đường chưa dùng cached rate | `modelCostSync` nhận `cachedTokens` (≤ input tokens); pricing mặc định bổ sung `gpt-4o-mini`, `text-embedding-3-small/large`, model local giá 0 |

## 2. Kiến trúc budget/usage

- File trung tâm: `packages/shared-server/src/topics/aiBudget.ts`:
  - Route hằng số: `karakeep_tag`, `karakeep_image_tag`, `karakeep_summary`, `karakeep_summary_manual`, `karakeep_ocr`, `karakeep_embedding`, `karakeep_search_embedding`.
  - `resolveAiProviderModel`, `resolveEmbeddingProviderModel`: xác định model thực tế sẽ gọi (không đoán mò).
  - `assertAiBudgetSync(db, route, model)` → `requireBudgetSync(db, route)` + `assertKnownModelPriceSync(db, model)`.
  - `recordAiUsageSync({ db, route, model, inputTokens, outputTokens, cachedTokens, ... })`: clamp token, cached ≤ input, `modelCostSync`, ghi `ts_usage` kind `llm`; log cảnh báo nếu token = 0.
- `packages/shared-server/src/topics/budget.ts`:
  - `DEFAULT_MODEL_PRICES` thêm giá các model embedding/vision/local; model local `Xenova/paraphrase-multilingual-MiniLM-L12-v2` giá 0 (chạy CPU nội bộ, không gọi API).
  - `modelCostSync` xử lý cached input tokens ở giá cached; alert route mapping cho `karakeep_*`.
- Budget cap tháng `TOPICSCANNER_MONTHLY_BUDGET_USD` (production `100`), biên tháng theo Asia/Ho_Chi_Minh; hết ngân sách trả 429 tiếng Việt (`BudgetExhaustedError`).
- Rate limit người dùng cho AI (`packages/shared-server/src/topics/rateLimit.ts`, bảng `ts_rate_limits`, cửa sổ cố định theoDB):
  - `ai_summarize`: 20 / 5 phút.
  - `ai_retag`: 20 / 5 phút.
  - `ai_bulk`: 10 / 10 phút.
  - Lỗi `TopicRateLimitError` 429 tiếng Việt; áp dụng cả tRPC và REST (REST đi qua tRPC caller).

## 3. Luồng đã sửa

- `packages/shared/inference.ts`:
  - `InferenceResponse` / `EmbeddingResponse` mở rộng `inputTokens`, `outputTokens`, `cachedTokens`, `model`.
  - OpenAI client đọc `usage.prompt_tokens`, `completion_tokens`, `prompt_tokens_details.cached_tokens`, `model`; Ollama trả model + token ước lượng/0.
  - `EmbeddingClientFactory.build()` ưu tiên `EMBEDDING_LOCAL_MODEL` → `LocalEmbeddingClient`; nếu không có mới dùng provider OpenAI/Ollama như cũ.
- `packages/trpc/routers/bookmarks.ts`: `summarizeBookmark` và `semanticSearch` kiểm tra budget/rate limit, ghi usage; helper `rethrowAiBudgetError`, `enforceAiUserRateLimit`.
- `packages/trpc/routers/admin.ts`: các mutation re-run/retag/resummarize/embedding kiểm tra budget + rate limit.
- `apps/workers/workers/inference/tagging.ts`, `summarize.ts`, `embeddingsWorker.ts`, `assetPreprocessingWorker.ts`: guard trước call, ghi usage sau call.
- Thư viện test liên quan: `packages/trpc/routers/bookmarks.test.ts`, `packages/trpc/routers/admin.test.ts`, `packages/shared-server/src/topics/__tests__/core.test.ts`.

## 4. Cấu hình production đã áp dụng (Phase 8)

Các biến đã đặt trong `.env` production (mode 600; không in giá trị secret):

```
INFERENCE_LANG=vietnamese
INFERENCE_ENABLE_AUTO_TAGGING=true
INFERENCE_ENABLE_AUTO_SUMMARIZATION=true
INFERENCE_TEXT_MODEL=deepseek-ai/deepseek-v4.1-flash-1214
INFERENCE_IMAGE_MODEL=deepseek-ai/deepseek-v4.1-flash-1214
INFERENCE_OUTPUT_SCHEMA=structured
INFERENCE_MAX_OUTPUT_TOKENS=6000
INFERENCE_CONTEXT_LENGTH=16000
OPENAI_REASONING_EFFORT=none
OPENAI_IMAGE_REASONING_EFFORT=none
# WORKERS_DISABLED_WORKERS đã xoá khỏi .env (inference worker chạy)
```

Lưu ý provider: `OPENAI_BASE_URL` hiện có không chấp nhận field optional `detail` trong `image_url` (trả `400 Received malformed JSON body`). V8 phát hiện khi test ảnh production, bỏ `detail` trong `packages/shared/inference.ts` (commit `f744cf4`) và thêm test `inference.test.ts`; vision tagging/summary ảnh hoạt động trở lại (xem `13-deploy.md`).

## 5. Bằng chứng / kiểm thử

- Typecheck/lint/format pass toàn repo (65/65 tasks ở pre-commit hook; logs `typecheck-final.log`, `lint-final.log`, `format-final.log`).
- `@karakeep/shared`: 15 files / **196 tests** pass, gồm budget/usage/token/ASCII header/không gửi `image_url.detail` (`tests-shared-final.log`).
- `@karakeep/trpc`: 590 tests; `@karakeep/workers`: 19 files / **163 tests** pass (gồm video format selector `filesize_approx`).
- Production: env trên đã bật; 4 task pending ban đầu drain xong; 6 bookmark thật requeue đều `taggingStatus=success`, `summarizationStatus=success`, `embeddingStatus=success`; summary 295–660 ký tự; 4/6 bookmark link có AI tags tiếng Việt (2 link là trang lỗi Facebook nên không có tag phù hợp). Chi tiết ở `13-deploy.md`.
- Prod smoke text bookmark: tags `Giá Vàng`, `Lạm Phát`; summary tiếng Việt; embedding success; semantic search hit. Ảnh OCR: vision tags + summary success sau fix `f744cf4` (`prod-smoke-video.log`).
- Chi phí thật cuối: `ts_usage` 1338 rows, tổng `0.619756` USD (gồm lịch sử TopicScanner + QA test cost ~0.005 USD); route `karakeep_*`: summary 31 calls/0.002482 USD, tag 24 calls/0.002266 USD, image_tag 1 call/0.000096 USD, embedding 27 + search embedding 5 local cost 0. Không vượt cap 100 USD/tháng.

## 6. Rủi ro / lưu ý

- Model reasoning cần `max_output_tokens` lớn hơn model thường; nếu quá nhỏ, JSON bị cắt → worker đánh dấu failure. Provider hiện có trả 400 nếu gửi `detail` trong `image_url`; đã bỏ field này trong client.
- Bật `RATE_LIMITING_ENABLED=true` ở production làm limiter chung hoạt động (memory plugin, single web instance) song song với limiter DB của TopicScanner.
- Không có provider trả phí mới; mọi call dùng `OPENAI_BASE_URL`/`OPENAI_API_KEY` hiện hữu hoặc model local.
- QA cleanup: 70 rows `ts_usage` của QA được giữ lại với `user_id=NULL` để không mất số liệu chi phí thật (xem `17-DECISIONS.md`).

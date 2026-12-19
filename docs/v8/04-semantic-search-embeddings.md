# 04 — Semantic search & embeddings

Ngày cập nhật: 2026-12-19.

## 1. Kết quả probe provider (Phase 0/1)

- Provider hiện tại (`OPENAI_BASE_URL`, danh sách model chat-only: `deepseek-ai/deepseek-v4.1-flash-1017`, `deepseek-ai/deepseek-v4.1-flash-1214`, `zai-org/glm-5.3-flash`) trả **404** cho `/embeddings`. Không có provider embedding trả phí mới được tạo.
- Quyết định V8: dùng **model embedding local không tốn phí** `Xenova/paraphrase-multilingual-MiniLM-L12-v2` qua `@huggingface/transformers` (ONNX runtime), 384 chiều, dtype `q8`, mean pooling + normalize; cache mô hình trong thư mục dữ liệu (`EMBEDDING_LOCAL_CACHE_DIR` hoặc `DATA_DIR/models`), tải một lần rồi chạy offline.
- Probe trước compaction: model chạy CPU ~5ms/embedding (warm), 384 chiều; test mock xác nhận normalize/token counting/dimension check. Cần xác nhận lại trên VPS và ghi kích thước cache thực tế khi deploy.

## 2. Thay đổi code

- `packages/shared/localEmbeddings.ts` (mới):
  - `LocalEmbeddingClient`: `generateEmbeddingFromText(texts)` dùng pipeline `feature-extraction`, `pooling: "mean"`, `normalize: true`; trả `embeddings`, `inputTokens` (tokenizer đếm từng input, không bị padding batch làm phồng), `promptTokens`, `model`.
  - Kiểm tra số chiều khớp `EMBEDDING_DIMENSIONS`; lỗi rõ ràng nếu lệch; không cache promise lỗi (lần sau retry được).
  - Cache dir tạo tự động; `allowLocalModels=true`, `allowRemoteModels=true`.
  - Giá model local = 0 trong bảng giá mặc định (không bịa chi phí).
- `packages/shared/config.ts`:
  - Thêm env `EMBEDDING_LOCAL_MODEL`, `EMBEDDING_LOCAL_CACHE_DIR`, `EMBEDDING_LOCAL_DTYPE` (mặc định `q8`).
  - `serverConfig.embedding.isConfigured` tính cả `localModel`; semantic search bật khi đủ điều kiện thử nghiệm + auto-indexing + configured.
- `packages/shared/inference.ts`: `EmbeddingClientFactory.build()` ưu tiên local model trước provider; abstract `generateEmbeddingFromText` có `inputTokens/outputTokens/model`.
- `apps/web/next.config.mjs`: `serverExternalPackages: ["tiktoken", "@huggingface/transformers", "onnxruntime-node"]` để Next không bundle native ONNX.
- `packages/shared/package.json`: thêm `@huggingface/transformers: ^3.8.1` (lockfile cập nhật).
- `packages/shared/localEmbeddings.test.ts` (mới): 2 test (vector normalized + token count; reject lệch dimension).

## 3. Cấu hình production đã áp dụng

```
EMBEDDING_LOCAL_MODEL=Xenova/paraphrase-multilingual-MiniLM-L12-v2
EMBEDDING_DIMENSIONS=384
EMBEDDING_ENABLE_AUTO_INDEXING=true
EMBEDDING_LOCAL_CACHE_DIR=/data/models
EMBEDDING_LOCAL_DTYPE=q8
SEMANTIC_SEARCH_ENABLED=true
```

- Model cache `/data/models/Xenova/paraphrase-multilingual-MiniLM-L12-v2` (~130 MB, q8) đã có trong volume `/data`; worker/Next chạy CPU.
- `clientConfig.search.semanticSearchEnabled=true` sau khi cấu hình đủ điều kiện; UI semantic search hiển thị, không giả.
- Backfill: 6 bookmark thật được requeue để embed; không backfill hàng loạt ngoài phạm vi.

## 4. Bằng chứng / kiểm thử

- Local shared tests: `localEmbeddings.test.ts` (normalize/token/dimension) + `inference.test.ts` pass; tổng shared 15 files / 196 tests (`docs/v8/logs/tests-shared-final.log`).
- KIỂM CHỨNG TRƯỚC COMPACTION: model tải 130 MB, vector 384 chiều, cosine 0.619 cặp vi/en, warm ~5 ms/embedding.
- Production: 6/6 bookmark thật `embeddingStatus=success`; Meilisearch `bookmarks` 6 docs và `bookmarks_vectors` 6 docs (sau cleanup QA, `13-deploy.md`).
- Semantic smoke prod: query diễn đạt lại tiếng Việt `"giá vàng tăng mạnh, nhà đầu tư lo ngại lạm phát"` trả `semanticHits:1`, top là bookmark vừa tạo (không trùng từ khóa chính xác) — `prod-smoke-video.log`.
- Ledger `ts_usage`: `karakeep_embedding` 27 calls, `karakeep_search_embedding` 5 calls, provider `local`, cost 0 USD (thật, không bịa).
- Lỗi packaging đã gặp và sửa trong deploy: thiếu `libonnxruntime.so.1` trong image standalone (V8-B25) và tsdown bundle `onnxruntime-node` làm sai relative binding path (V8-B26).

## 5. Rủi ro

- Nếu cache `/data/models` mất, lần đầu worker sẽ tải lại từ HuggingFace (cần mạng) và chậm ~50s; pre-seed như hiện tại.
- Model chạy CPU; VPS 23 GiB RAM, CPU đủ cho workload nội bộ; batch lớn nên tránh.
- Provider OpenAI-compatible không có `/embeddings`; không thêm provider trả phí ngoài phạm vi.

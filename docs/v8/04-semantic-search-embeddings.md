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

## 3. Cấu hình production dự kiến

```
EMBEDDING_LOCAL_MODEL=Xenova/paraphrase-multilingual-MiniLM-L12-v2
EMBEDDING_DIMENSIONS=384
EMBEDDING_ENABLE_AUTO_INDEXING=true
EMBEDDING_LOCAL_CACHE_DIR=/data/models
EMBEDDING_LOCAL_DTYPE=q8
SEMANTIC_SEARCH_ENABLED=true   # tên biến chính xác theo config.ts (experimental)
```

Trước khi bật: tải model vào volume `/data/models` (hoặc mount cache từ host) để web/worker không cần mạng; kiểm tra `clientConfig.search.semanticSearchEnabled=true`; backfill embedding cho bookmark hiện có qua admin endpoint/worker theo sub-cap, ghi usage kind `llm` với cost 0; không fake UI: nếu model chưa tải/lỗi, semantic search phải trả lỗi rõ ràng và không hiển thị kết quả giả.

## 4. Bằng chứng / kiểm thử

- `pnpm --filter @karakeep/shared exec vitest run localEmbeddings.test.ts`: 2/2 pass (2026-12-19).
- `inference.test.ts` cập nhật expectation token/model cho Ollama: pass trước compaction.
- Chưa có bằng chứng embedding thật trên production trong tài liệu này; ghi ở `13-deploy.md` (dimension thực, thời gian, số bookmark được index, query semantic trả kết quả + chi phí 0).
- Nếu VPS không tải được model từ Hugging Face, blocker trung thực được ghi lại; không thay bằng provider trả phí.

## 5. Rủi ro

- Kích thước model ~50–120MB tùy dtype; cần đủ disk (còn ~28GB Phase 0).
- ONNX runtime native trong image aio cần đúng libc/arch; test build image trước khi deploy.
- Backfill có thể tốn CPU; chạy bounded batch và theo dõi log worker.

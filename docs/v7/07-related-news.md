# 07 — Tin liên quan (Related news)

## 1. Mô hình dữ liệu (migration `0103_related_news.sql`, additive)

- `ts_related_watches`: theo dõi theo subject (`topic` | `saved_source` | `bookmark`), `enabled`, `frequency_hours`, `next_run_at`, `last_run_at`, unique `(owner_id, subject_kind, subject_id)`.
- `ts_related_runs`: mỗi lần chạy (manual/scheduled), status/thời gian; `requested_by` cho manual quota.
- `ts_related_items`: item đã chấm điểm/lưu, `ref_no` (`R…`), `canonical_url`, `content_hash`, `score`, `reason`, `evidence_quote`, snapshot/citation, `status` (`new`/`saved`/`dismissed`); unique `(watch_id, canonical_url)`, `(watch_id, content_hash)`, `(watch_id, ref_no)`.
- `ts_related_seen_urls`: URL/hash đã thấy (dedupe vĩnh viễn theo watch).
- `ts_usage.related_watch_id`: gán chi phí LLM vào budget route `related`.

## 2. Luồng chạy

- Worker `TopicRelatedWorker` (`apps/workers/workers/topicWorker.ts`, `apps/workers/index.ts`) xử lý job `related`; scheduler tạo run đến hạn khi `enabled = 1` và `next_run_at <= now`.
- `runRelatedExpansion(db, runId)` (`packages/shared-server/src/topics/related.ts`):
  1. Seed queries từ subject (entities/keywords/subtopics); cached 30 ngày.
  2. Nguồn: Google News RSS + SearXNG (không thêm nguồn trả phí mới).
  3. Bound: `MAX_SEED_QUERIES = 3`, `MAX_SCORE_CANDIDATES = 12`, `MAX_FETCH = 3`, `MAX_ITEMS = 5` mỗi run.
  4. Dedupe: canonical URL, `content_hash`, `ts_related_seen_urls`, subject trùng.
  5. LLM chấm điểm + grounded evidence: `evidence_quote` phải xuất hiện trong nội dung snapshot đã fetch; không có thì loại.
  6. Lưu snapshot bất biến + citation (`ref_no`), ghi usage/budget.
- Manual: `RELATED_MANUAL_DAILY_LIMIT = 10`/ngày (Vietnam day); `RELATED_MAX_WATCHES = 30`/user. Trả `RATE_LIMIT` tiếng Việt khi vượt.
- "Theo dõi chủ đề này" trên bookmark không có topic: prefill `NewTopicView`, không tự gọi LLM/không tốn tiền khi chưa bấm tạo.

## 3. Thông báo + UI

- Notification kind `new_points`, payload có `related_count`; dedupe theo item đã thông báo; không gửi lại cho item cũ.
- Web: `RelatedNewsSection` trong topic detail + library detail — bật/tắt theo dõi, chọn tần suất, nút "Chạy ngay", danh sách "Mới", nguồn + ngày + lý do ngắn, lưu item thành bookmark/saved source, ẩn item.
- Topic watch: lịch sử scan có prev/next, `changeKind` new/updated/earlier, time window cutoff, dedupe content hash, loại watch hết hạn (`watchUntil`).

## 4. Tests

- `packages/shared-server/src/topics/__tests__/related*.test.ts` + parity tests: dedupe URL/hash/seen, grounded evidence reject, budget/quota, immutable snapshot, notification dedupe, owner access.
- E2E: `topic detail shows watch schedule, scan history and related news` (dev, 13/13 pass) screenshot `06-topic-detail-related.png`.
- Hạn chế: chưa chạy real LLM related expansion trong production E2E để tránh phát sinh chi phí ngoài budget; logic được phủ unit tests với fixture.

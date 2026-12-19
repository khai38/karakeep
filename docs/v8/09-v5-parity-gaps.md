# 09 — V5 parity gaps (D-27, D-28, D-23, D-22, snapshot FTS)

Ngày cập nhật: 2026-12-19. Đây là ghi nhận code + unit/integration tests; xác nhận production ghi ở `13-deploy.md` sau khi deploy.

## D-27a — HTTP revalidation (etag/last-modified/304)

- `packages/shared-server/src/topics/net.ts`: `SafeFetchResult` thêm `etag`, `lastModified`; `safeFetchText` không coi 304 là redirect, trả headers.
- `packages/shared-server/src/topics/documents.ts`:
  - `fetchArticlePage` nhận `conditional?: { etag?: string|null; lastModified?: string|null }`, gửi `If-None-Match`/`If-Modified-Since`.
  - Trả `{ finalUrl, html, fullText, contentType, status, notModified, etag, lastModified }`; 304 → `notModified:true`, html rỗng.
  - `UpsertDocInput` thêm `etag`, `lastModified`; `upsertDocument` lưu cả khi khác null, giữ giá trị cũ nếu input null.
- `packages/shared-server/src/topics/scan.ts`:
  - `REVALIDATE_WITHIN_MS=48h`, `MAX_REVALIDATIONS_PER_SCAN=10`, loại nguồn social/feed (`reddit,youtube,social,apify,facebook,tiktok,threads,medium`).
  - `revalidateRecentDocuments`: chọn docs của topic có `publishedAt >= now - min(48h, window)`, chưa fetch trong scan này, tối đa 10, gọi conditional fetch, 304 → `counts.revalidation_not_modified`, reject giảm chất lượng (text rỗng, mất fullText, text mới < 50% cũ, hash trùng) → `counts.revalidation_rejected`; cập nhật hợp lệ → `upsertDocument` lưu etag/lastModified, scan doc `changeKind:"updated"`, snapshot mới, `counts.revalidated_updated`.
  - Fetch thường cũng lưu etag/lastModified.
  - Scan không có candidate mới vẫn chạy revalidation; kết quả nonempty tiếp tục extraction/summary.
- Test `packages/shared-server/src/topics/__tests__/pipeline.test.ts`: "revalidates recent documents with conditional headers, 304 reuse and updated changeKind" — pass.

## D-27b — Snapshot FTS

- Migration `packages/db/drizzle/0105_snapshot_fts.sql` + journal idx 105:
  - `ts_document_snapshots_fts` virtual table FTS5 (`title,text`, content=`ts_document_snapshots`, rowid=id, `unicode61 remove_diacritics 2`).
  - Trigger insert đồng bộ; lệnh `'rebuild'` backfill dữ liệu hiện có.
- `packages/shared-server/src/topics/search.ts`:
  - Doc hits: join snapshot mới nhất theo topic scan (`ts_scan_documents.snapshot_id` scan gần nhất) hoặc snapshot version cao nhất; lọc `s.id IN (SELECT rowid FROM ts_document_snapshots_fts WHERE MATCH ...)` HOẶC `s.title LIKE` (escape `%_`); sort theo `bm25(...)` thấp trước, tie theo ngày giảm dần; dedupe docId, limit.
  - Saved hits: join snapshot đã pin (`ts_saved_sources.snapshot_id`); bookmark của user; filter FTS/title trên snapshot pin; hit trùng doc có `savedSourceId`.
  - Không fallback tìm `ts_documents.search_norm` cho doc/saved (tránh text hiện tại đã bị rewrite lọt qua snapshot).
  - Topic/summary/annotation vẫn FTS + fallback normalized LIKE.
- Test `parity.test.ts`: "searches snapshots with FTS rank and title fallback, keeping pinned saved snapshots" — doc hiện tại đổi text nhưng snapshot cũ "Cá voi xanh quý hiếm" vẫn tìm thấy, rank bm25 doc ít nhiễu trước, saved pin "Cá heo hồng" tìm thấy và fallback `"eo hồ"` theo title; text hiện tại không tìm thấy. Pass.

## D-28 — YouTube / Reddit / Medium

- `packages/shared-server/src/topics/youtube.ts` (mới):
  - `resolveYtdlpPath(configured?)`: env `YTDLP_PATH` hoặc `/usr/local/bin/yt-dlp`, `/usr/bin/yt-dlp`.
  - `isYoutubeUrl`: kiểm tra host youtube.com/youtu.be.
  - `parseVtt`: bỏ WEBVTT/NOTE/Kind/Language/cue id/timestamp, tag, decode entities (`&nbsp;`, `&#160;`, `&amp;`, `&lt;`, `&gt;`, `&quot;`, `&#39;`), gộp trùng dòng.
  - `fetchYoutubeVideoDetails(url,{ytdlpPath,timeoutMs=20_000})`: `yt-dlp --skip-download --no-warnings --no-playlist --dump-json --write-subs --write-auto-subs --sub-langs vi,vi-orig,en,en-orig --sub-format vtt`, đọc metadata JSON + file phụ đề vi ưu tiên rồi en, fallback `description`, parse upload_date thành UTC, giới hạn text 100k, xoá temp dir.
- `scan.ts`: nhánh video dùng `fetchYoutubeVideoDetails`; text phụ đề → `title/text/author/publishedAt`, `fullText`, `readFull=video.fromSubtitles`, prefix `(Theo video) `; fallback HTML cũ nếu yt-dlp fail.
- `sources.ts`:
  - Reddit: `getRedditOAuthToken` (nếu env `REDDIT_CLIENT_ID`/`REDDIT_CLIENT_SECRET`, OAuth client_credentials), public JSON fallback, nếu rỗng → SearXNG `site:reddit.com`; các post trả về được hydrate qua Arctic Shift `https://arctic-shift.photon-reddit.com/api/posts/ids?ids=...` (tối đa 10 id) để bổ sung title/url/canonical/snippet/publishedAt/author. Không cần paid provider.
  - Medium: RSS theo tag; nếu rỗng → SearXNG `site:medium.com` fallback; ghi errors nếu fail.
- Tests mới `sources.test.ts` (5): parseVtt; yt-dlp fake script + vi subtitle + reject non-YouTube; Reddit OAuth mock; Reddit SearXNG + Arctic hydrate; Medium SearXNG fallback — pass. `pipeline.test.ts` thêm "scans YouTube videos with yt-dlp metadata and Vietnamese subtitles" — pass.
- Productions note: Reddit public JSON thường 403 từ IP datacenter; không có `REDDIT_CLIENT_ID/SECRET` → sẽ trông cậy SearXNG/Arctic; kiểm tra runtime ở Phase 8. Không dùng Apify (trả phí) hay provider mới.

## D-23 — Async archive queue + retry; archive_images

- Queue: `packages/shared-server/src/queues.ts` thêm `TopicArchiveQueue` (`topic_archive_queue`, retries 2, không giữ job fail); schema `{archiveId}`; event `"topicArchiveWorker.run"`.
- `topics.ts`:
  - `createTopic`: **không** fetch đồng bộ; chèn `tsInputArchives` `status:"pending", attempts:0, text:""` với URL người dùng; enqueue sau khi tạo scan bởi router.
  - `listPendingTopicArchives(db, topicId)`.
  - `processTopicArchive(db, archiveId, deps)`: skip done; tăng attempts; `safeFetchText` giới hạn 2MB, chặn host private; `extractReadableHtml`; thành công → `status:"done"`, lưu finalUrl/status/error/title/author/publishedAt/text (≤200k)/archivedAt; lỗi → `status: archive.archivedAt ? "partial" : "failed"`, giữ bản cũ nếu có; trả `"done"|"failed"|"skipped"`.
  - `prepareTopicArchiveRetry(db,user,archiveId)`: kiểm tra quyền topic (404), chỉ owner (forbidden `"Chỉ chủ chủ đề được lưu lại bản gốc"`), đang pending → conflict `"Bản lưu đang được xử lý"`, reset pending/error null.
- `packages/trpc/routers/topics.ts`: `create` enqueue các archive pending với idempotency key `topic-archive-<id>`; lỗi enqueue đánh dấu failed `"Không xếp được hàng đợi lưu bản gốc"` + log; thêm mutation `retryArchive` (rate limit `archive_retry`: 10/60s) enqueue key `topic-archive-retry-<id>-<now>`.
- `rateLimit.ts`: action `archive_retry` (60s, 10, label `lưu lại bản gốc`).
- Worker: `topicWorker.ts` `TopicArchiveWorker` (concurrency 2, timeout 120s, poll 1s); `apps/workers/index.ts` chạy/dừng cùng scan/format/related.
- UI `TopicDetailView.tsx`: archive card hiển thị trạng thái pending; owner-only nút "Lưu lại bản gốc" cho failed/partial (disabled khi pending), toast vi/en.
- Tests `archive.test.ts` (2): create không fetch đồng bộ + pending; process done + skip; retry quyền/conflict/attempts 2 — pass.
- **archive_images V5:** đọc read-only từ backup `/home/khai/backups/topic-scanner/topic-scanner-20261219-053458-pre-cleanup-qa.sql.gz`: 27 rows, `image/webp`, 12 archive_ids, 4 thumbnail + 23 image, tổng `original_bytes` 3,546,727, bytea decode 1,871,824, kích thước mẫu 540×960…1600×1600. **Quyết định D-23-v8:** không migrate vào V7/V8 (schema lưu ảnh bản gốc gốc khác — V7 dùng assets/crawl; backup V5 là bản lưu giữ; V5 không bị chạm/xoá trước 2026-12-26). Ghi trong decisions.

## D-22 — Onboarding

- Kiểm tra `TopicsList.tsx` empty state: đã có 4 bước hướng dẫn (`onboarding_1`…`4`), cảnh báo budget, link community, link source/help AGPL. **Quyết định:** giữ, không thêm wizard riêng (tránh trùng lặp và việc lớn ngoài phạm vi); ghi exception D-22-v8.

## Trạng thái production Phase 8

- Migration `0104_import_staging_visibility` + `0105_snapshot_fts` đã chạy thật trên DB production (106 migrations); `ts_document_snapshots_fts` 649 rows, `ts_documents_fts` 706 rows; `ts_topics` 16, dữ liệu thật không đổi.
- yt-dlp trong image production là **2026.12.12**; video smoke YouTube tải thành công 629,172 B (xác nhận yt-dlp runtime hoạt động). Transcript YouTube/VTT đã unit test; chưa chạy scan topic YouTube thật trên prod.
- Revalidation/Reddit/Medium: unit/integration tests pass; **không chạy scan thật prod trong V8** (tránh phát sinh chi phí/ghi dữ liệu thật vào topic admin); ghi trung thực là chưa xác minh runtime prod, cần chủ sản phẩm đồng ý nếu muốn chạy scan thử.
- Archive queue `topic_archive_queue` worker chạy trong production (log start); chưa có job archive mới nào phát sinh trong V8 vì không tạo topic mới.
- REST retry archive vẫn không có (chỉ tRPC + UI owner); ghi chú nếu client ngoài cần.

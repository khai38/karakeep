# 07 — Integrations, visibility, public lists/RSS, backup/restore

Ngày cập nhật: 2026-12-19.

## 1. Public list / RSS explicit sharing (G-08, F-04)

- V7 đã đổi public list/RSS sang chỉ bookmark `community` (regression so với upstream).
- Sửa `packages/trpc/models/lists.ts` (`getPublicListContents`): điều kiện lọc count và `Bookmark.loadMulti` cho public list/smart list là `isNull(bookmarks.communityHiddenAt)` thay vì `visibility='community'`. Như vậy:
  - Chủ danh sách bật public/RSS = hành động chia sẻ tường minh: bookmark `community` trong danh sách và mọi bookmark của chính chủ danh sách (kể cả `private`) được trả về; bookmark bị ẩn kiểm duyệt (`communityHiddenAt`) và bookmark `private` của collaborator/người khác bị loại.
  - Không đổi visibility của bookmark bên ngoài list; `community.feed`/tìm kiếm cộng đồng vẫn chỉ trả `visibility='community' AND communityHiddenAt IS NULL`.
- `packages/trpc/models/bookmarks.ts`: `loadMulti` thêm option `publicList?: boolean`; filter `publicListFilter = input.publicList ? isNull(communityHiddenAt) : undefined`.
- Test `packages/trpc/routers/sharedLists.test.ts` (Public Shared Lists): tạo list có 1 private + 1 community + 1 hidden; list public trả 2 (private+community), loại hidden; viewer `community.feed` chỉ thấy community, không thấy private/hidden. 2 tests pass.
- UI: cập nhật mô tả `lists.public_list.description` và `lists.rss.description` (vi/en) cảnh báo rằng bật sẽ hiển thị/chia sẻ cả bookmark riêng tư trong danh sách và không đăng lên Cộng đồng/tìm kiếm cộng đồng.

## 2. Visibility matrix (kiểm tra các đường tạo bookmark)

| Đường tạo | Mặc định | Chọn private | Ghi chú |
|---|---|---|---|
| Web `EditorCard` (thêm link/text) | community | checkbox "Lưu riêng tư" | V7 + V8 giữ |
| Web `UploadDropzone` (asset/file) | community | checkbox "Lưu riêng tư" | V7 + V8 giữ |
| Web lưu từ Community source / Related news / Topic | community | checkbox khi lưu | code V7/V8 |
| REST API `POST /bookmarks` | community | body `visibility:"private"` (`zNewBookmarkRequestSchema`) | V7 |
| tRPC `bookmarks.createBookmark` | community | `visibility` | V8: `import`/`rss` mặc định **private** |
| Browser extension | community | `autoSavePrivate` (mới) hoặc checkbox `savePrivate` | V8: build Chrome/Firefox |
| Mobile new bookmark | community | checkbox `savePrivate` | V7 |
| Mobile share-sheet / upload | community | setting `shareSheetSavePrivate` (mới, default false) | V8: queue/offline giữ visibility |
| RSS feed ingestion (`feedWorker`) | **private** | — | V8: source `rss` truyền `visibility:"private"` |
| Import JSON/HTML/CSV (staging/importWorker) | **private** (legacy export thiếu field cũng private) | export có `visibility` thì giữ | V8: cột staging `visibility`, migration `0104` |
| CLI `migrate` | **private** | — | V8: `visibility: b.visibility ?? "private"` |
| CLI `bookmark add` | server default community | `--private` (mới) | V8 |
| MCP `create-bookmark`/`update-bookmark` | server default community | `visibility:"private"` (mới) | V8 |
| Sao lưu/khôi phục `ts_saved_sources` | giữ `visibility` đã xuất | — | V8 backup schema |

## 3. Backup/export/restore (G-09, F-27/F-28)

- `packages/shared/import-export/exporters.ts`:
  - `zExportSchema.version` (default 1), bookmark `visibility` (default `"private"` cho legacy), optional `ts` với schema đầy đủ: documents, snapshots (metadata, không nhúng toàn văn snapshot? xem code), topics + topicDocuments + seenUrls, savedSources, annotations, related watches/items, notifications.
  - `toExportFormat` xuất `visibility: bookmark.visibility ?? "private"`.
- `packages/shared/import-export/parsers.ts`: parse `visibility` bookmark + `ts`; `ParsedImportFile.ts`.
- `packages/shared/import-export/importer.ts`: stage bookmark giữ `visibility` (default private); sau finalize gọi `importTopicScannerData(parsedImport.ts)` nếu có; exporter JSON không có `ts` vẫn hoạt động.
- `packages/db/schema.ts` + migration `0104_import_staging_visibility.sql`: cột `importStagingBookmarks.visibility` text default `'private'`; `importSessions.service.ts` nhận visibility; `importWorker.ts` truyền visibility vào createBookmark.
- `packages/shared-server/src/topics/backup.ts` (mới):
  - `exportTopicScannerData(db, userId)`: chỉ dữ liệu của user; topics, topic documents, seen URLs, saved sources, annotations, related watches (map bookmark URL), related items, notifications, documents/snapshots tham chiếu; trả JSON serializable, giữ visibility, không gồm trường kiểm duyệt cộng đồng (`communityHidden*`).
  - `restoreTopicScannerDataSync(db, userId, data)`: trong transaction; dedupe document theo canonicalUrl, snapshot theo doc+contentHash (version max+1), topic theo owner+title+createdAt, saved source active, annotations; remap topic/saved/bookmark references; watch cho topic đang active được dừng (`status:"stopped", nextScanAt:null`); notification bỏ `budget_alert`, scanId null, onConflictDoNothing; trả counts + `skippedRelatedWatches`; lỗi tiếng Việt `TopicScannerRestoreError`.
  - Test `packages/shared-server/src/topics/__tests__/backup.test.ts`: export chỉ user mình; restore counts/IDs/visibility/notes/annotations/watch remap/items/notifications/dedupe; restore lần 2 idempotent topics/library/annotations. 1 test pass.
- `apps/web/app/api/bookmarks/export/route.tsx`: export JSON thêm `version: 2`, `ts: exportTopicScannerData(db, ctx.user.id)`.
- `apps/workers/workers/backupWorker.ts`: backup file JSON có `version: 2`, `lists`, `bookmarks`, `ts`.
- `packages/trpc/routers/importSessions.ts`: mutation `importTopicScannerData` (zExportTsSchema) gọi restore; `apps/web/lib/hooks/useBookmarkImport.ts` truyền dep.
- Test import-export: `exporters.test.ts`, `parsers.test.ts`, `importer.test.ts` thêm test visibility + ts + legacy default private; package shared 47 tests pass trước compaction (chạy lại Phase 7).

## 4. Rủi ro/lưu ý

- Restore `ts` trong một request tRPC đồng bộ; dữ liệu lớn có thể chạm giới hạn payload/thời gian — nên backup/restore theo user vừa phải; nếu cần production lớn, chuyển sang job nền (ghi trong runbook).
- Ảnh V5 `archive_images` không nằm trong backup V7/V8 (xem `09-v5-parity-gaps.md`).
- Backup chứa PII; file backup per-user lưu trong asset store private; không commit vào repo.

## 5. Bằng chứng Phase 8 (production)

- Prod E2E 12/12 (`e2e-prod.log`): export JSON v2 kiểm tra có `visibility` từng bookmark + section `ts`; list tạo mới + dialog chia sẻ hiện cảnh báo `kể cả dấu trang riêng tư của chủ danh sách`; member/outsider thấy bookmark community của admin nhưng không thấy bookmark private; invite no-SMTP copy/revoke sạch.
- Prod backup/rate-limit (`prod-backup-ratelimit.log`): 5 lần `backups.triggerBackup` HTTP 200 → 5 bản ghi `status=success`, size 315 B, assetId; tải `/api/assets/<id>` 200 315 B magic `PK\x03\x04`; lần 6 HTTP 429 `TOO_MANY_REQUESTS`; xoá 5 bản backup 200. (QA admin khi đó chưa có bookmark nên backup rỗng; định dạng v2 có visibility/ts đã được kiểm bằng test + export prod E2E.)
- Unit/integration: `sharedLists.test.ts`, `community.test.ts`, import/export visibility+ts, backup worker/restore tests pass (chi tiết `10-tests.md`).
- Per-user restore TopicScanner dữ liệu thật admin: **không chạy** trên prod để tránh ghi đè dữ liệu thật; đã kiểm bằng integration test + dev/QA fixtures, ghi rõ là giới hạn kiểm thử.

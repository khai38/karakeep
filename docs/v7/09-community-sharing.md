# 09 — Community bookmark sharing (cộng đồng nội bộ)

## 1. Quyết định D-02-v7

- Visibility: `community` | `private` (DB default `'private'`).
- Save MỚI trên mọi surface mặc định `community` (trừ import/explicit); người dùng tick "Lưu riêng tư" để lưu `private`.
- Dữ liệu V5/V6 cũ giữ `private` vì migration additive dùng default `'private'`, không rewrite row cũ.
- "Cộng đồng" = **chỉ user đã đăng nhập** của instance này. Không public ra internet; route public `/public/*`, RSS, sitemap, OG chỉ trả dữ liệu public/community-safe DTO.

## 2. Schema (migration `0102_community_visibility.sql`, additive)

- `bookmarks`, `ts_saved_sources`, `ts_topics`: thêm `visibility` (NOT NULL DEFAULT `'private'`), `community_hidden_at`, `community_hidden_by` (FK user, set null), `community_hidden_reason`.
- Index: `bookmarks(visibility,lastSavedAt,id)`, `bookmarks(visibility,userId,lastSavedAt,id)`, `ts_saved_sources(visibility,community_hidden_at,created_at)`, `ts_topics(visibility,community_hidden_at,created_at)`.
- Điều kiện visible: `visibility = 'community' AND communityHiddenAt IS NULL`.
- Migration có test chạy trên DB in-memory (`getInMemoryDB(true)`) và verify row cũ private, row mới mặc định app community.

## 3. Surface lưu mới

- Web quick add / bookmark form / link / text / image / PDF / upload dropzone: checkbox "Lưu riêng tư" (mặc định off) + badge "Cộng đồng"/"Riêng tư".
- Extension popup: checkbox "Lưu riêng tư".
- Mobile new bookmark / share sheet: tùy chọn private.
- tRPC `bookmarks.createBookmark` (+ các biến thể) và REST API v1: schema nhận `visibility` mặc định `community`; `private` khi yêu cầu.
- Topic saved source / save source từ community: bản copy mới mặc định community; saved source cũ giữ private.
- Import (JSON/HTML/browser export) mặc định `private` để không tự public dữ liệu import.

## 4. ACL và hành vi

- Owner đổi visibility per-item hoặc bulk (`bookmarks.setVisibility` / `setVisibilityBulk`); xác nhận trước khi đổi community → private; đổi/delete revoke ngay (query đọc DB trực tiếp, không cache stale).
- Non-owner: chỉ đọc community item (read-only); mọi mutation qua bookmarks/tRPC/REST trả `FORBIDDEN`/`NOT_FOUND`. Private item với người khác → `NOT_FOUND` (không lộ tồn tại).
- Author DTO: `{ id, name, image }` — không email/password.
- Admin moderation: ẩn (`adminSetHidden`) / hiện / xóa; ghi `ts_audit_logs` (`community.hide`, `community.unhide`, `community.delete`, `visibility.*`).
- `topic_shares` ACL V6 giữ nguyên, không thay bằng visibility.
- Community feed `/dashboard/community` (bookmark/topic/source): phân trang cursor, filter kind/tag/thời gian/search; tên + avatar tác giả; mở/đọc/lưu; badge.
- Unified search (`bookmarks.search`): gộp bookmark của mình + community bookmark (loại hidden/private); private của người khác không xuất hiện; pagination offset cho community riêng khớp.
- Enforcement: tRPC, REST API, FTS/Meili search, export, notifications, webhooks, RSS, extension, OG, sitemap, asset signed URL (recheck visibility khi cấp URL).
- `raw_input` của community topic không bao giờ trả trong feed/search/DTO; UI có cảnh báo khi chia sẻ topic có raw_input.

## 5. Bug thật đã phát hiện & sửa

- `communityBookmarkTextCondition` (`packages/trpc/lib/community.ts`): điều kiện text từng tham chiếu `bookmarkLinks.title`/`bookmarkTexts.text`/`bookmarkAssets.fileName` trực tiếp trong query feed chỉ `FROM bookmarks`, gây runtime `no such column: bookmarkLinks.title` khi `q` lọc bookmark. Đổi sang `EXISTS` subquery tự chứa. Regression test: `packages/trpc/routers/community.test.ts` (`feed({kind:"bookmark", q:"cộng đồng"})` tìm thấy, `q` không khớp trả rỗng).
- Pagination merged search (`packages/trpc/routers/bookmarks.ts`): tách page own + community offset riêng, nextCursor theo `pageOffset + max(page.length, 1)`.

## 6. Tests

- `packages/trpc/routers/community.test.ts` (4 tests): feed ẩn private/hidden, không leak email/note/raw_input, detail/getSource/saveSource, admin moderation audit, feed q/topic/kind/pagination, visibility toggle revoke.
- `packages/trpc/routers/bookmarks.search.test.ts`: search gộp community + private ẩn.
- `packages/trpc/routers/lists.test.ts`, `sharedLists.test.ts`: bookmark mới private giữ ACL V5.
- `packages/shared-server/src/topics/__tests__/security.test.ts`, `parity.test.ts`: export/topic ACL.
- E2E dev: member thấy community, không thấy private; outsider không thấy private; read-only community detail (screenshots `03`–`05`, `11`–`14`).

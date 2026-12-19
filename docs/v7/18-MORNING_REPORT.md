# 18 — Báo cáo sáng V7.0.0 (Sao Việt Bookmark)

Ngày: 2026-12-19 (UTC). Production: `https://topic.aisaoviet.com` (V6/V7 stack `karakeep-v6`, Traefik hiện có). Repo: `/home/khai/dev/karakeep`, branch `feat/topicscanner-v6`, tag `v7.0.0` (local, chưa push). Repo V5 `/home/khai/dev/topic-scanner` không bị sửa.

## 1. Kết quả theo mục tiêu

### Goal 1 — Vietnamese default
- Web guest/user chưa chọn: `vi` mặc định (`defaultLng = "vi"`), `<html lang="vi">`, fallback `en`; switcher hiển thị cả guest, lựa chọn được nhớ (cookie/settings). Mobile mặc định `vi` (có lựa chọn `system`/ngôn ngữ khác). Extension Việt hoá.
- Key parity: `vi` 2150 = `en` 2150, missing 0; 32 locale khác giữ nguyên fallback `en`.
- Ngày giờ dd/mm/yyyy, `Asia/Ho_Chi_Minh` (GMT+7); export MD/JSON dd/mm + GMT+7; quota ngày theo giờ Việt Nam.
- E2E dev + prod xác nhận guest thấy tiếng Việt mặc định, chuyển en/vi persist, không còn label English trên signin.

### Goal 2 — Rebrand Sao Việt Bookmark + AGPL
- Metadata/OG/Twitter/PWA/manifest, header/sidebar/signin/public list, extension, mobile, OpenAPI (`Sao Việt Bookmark API`, server `https://topic.aisaoviet.com`), API catalog self-host `/openapi.json`, User-Agent `SaoVietBookmark/7.0`, export filename `saoviet-bookmark-*`, release check upstream tắt mặc định.
- Logo/favicon từ tinhocsaoviet.com (4 URL; 2 URL favicon 404 HTML đã bỏ và dùng asset site tự khai báo), asset local không hotlink; hash/nguồn/quy trình ở `04-brand-assets.md`.
- AGPL: `LICENSE`, copyright headers, attribution `Sao Việt Bookmark — dựa trên Karakeep (AGPL-3.0)` trên signin, `/source` + archive V6 và V7 đều HTTP 200. V7 archive sha256 `5316265b13069a961a1b919b404b9defd4562f3deadf76ac99f94ef45e3b6596` (91,821,063 B), tạo từ commit sạch `9ad2468`. Allowlist grep ở `05-brand-rename.md`.

### Goal 3 — Fix V6 open bugs + prod hardening
- V6-OPEN-01 DNS pinning, 02 unknown model reject/fallback, 03 cached token pricing, 04 prompt injection hardening, 05 per-user rate limit (429 tiếng Việt, tRPC + REST), 06 social/Reddit/Apify honesty + source health UI, 07 lint 0/0, 08 archive_images decision, 09 env verify (mode 600, không in giá trị), 10 Reddit prod probe 403, 11 Next Server Reference log-only documented.
- Backup cron chạy (log FAIL đầu đã fix rồi OK), restore drill OK, V5 rollback intact, scheduler scans/notifications chạy thật sau deploy (scan 95/96, notif 33–35).

### Goal 4 — Cơ chế mới + parity V5
- **Tin liên quan**: watches/runs/items/seen_urls, dedupe URL/hash/seen/subject, grounded evidence quote, snapshot/citation bất biến, notification `new_points`, UI bật/tắt/tần suất/"Chạy ngay", budget bound (3 queries/12 scored/3 fetch/5 items, manual 10/ngày, 30 watches/user). Chi tiết `07-related-news.md`.
- **Community sharing**: visibility `community|private`, default community cho save mới trên web/extension/API/mobile (import/explicit private), dữ liệu cũ giữ private; feed `/dashboard/community` + search + filter/tag/pagination; author DTO không email; owner toggle/bulk, delete revoke ngay; admin moderation + audit; raw_input không lộ; asset signed URL recheck; REST/tRPC/search/export/notifications enforce. Chi tiết `09-community-sharing.md`.
- **Parity V5**: audit PASS/FIXED/PARTIAL ở `08-parity.md`; bổ sung quota ngày VN, preview 50/ngày, URL+note split, copy archive, scan/snapshot pin, annotation audit, topic/saved export, YouTube throttle/path, Apify gate, quick switcher Ctrl+K, admin quotas/LLM model/price/source health/audit paging, FTS integrity check. Gap còn lại ghi rõ PARTIAL (revalidation, per-platform social adapters, YouTube transcript, Reddit/Medium fallback, async archive queue).

## 2. Kiểm thử & review

- Typecheck 23/23 package, lint 0 warning/0 error, format pass, 1,628 unit/router tests pass, dev browser E2E 13/13, production browser E2E 9/9 (QA users tạm đã xoá sạch + Meili 0 QA docs).
- Independent review: 2 subagent Sonnet read-only (ACL/security NO FINDINGS; brand/AGPL phát hiện thiếu archive V7 → đã fix). Workflow Opus đa chiều bị dừng do agents chạy quá lâu, không tính là pass — ghi rõ ở `15-security-review.md`.
- Bug thật tự phát hiện/sửa: community feed search `no such column`, feed tag filter kind=all, search pagination, REST singlefile visibility, mobile default locale, export filenames, OpenAPI stale, sidebar `vv7.0.0`.

## 3. Production hiện tại

- Image V7 `sha256:282f5d466d70…`, health 200, migrations 104, integrity ok. Config: `ts_related_*`, `ts_rate_limits`, visibility columns, cached price column.
- Dữ liệu cũ giữ private; user thật đang dùng (tính đến ~12:00 UTC: 16 topic, 4 bookmark — 3 private + 1 community mới, 1 related watch, scans 95/96 partial, notifications 33–35). Không xóa dữ liệu thật.
- Backup trước deploy: DB 11:32Z, assets tar, `.env` mode 600, compose, V6 archive; restore drill OK. V5 containers còn chạy và thư mục V5 nguyên vẹn.
- Logs V7 sau deploy: không error/fatal/Server Reference trong khung kiểm tra; workers scan/format/related chạy.

## 4. Model/agent thực tế đã dùng

- Session chính: **Claude Opus 4.7** (`claude-opus-4-7`) trong Claude Code desktop.
- Review subagents: 2 × general-purpose model **Sonnet** (read-only).
- Workflow: các subagent **Opus 4.7** (cùng session) chạy một phần rồi bị dừng; không có kết quả dùng trong báo cáo.
- LLM ứng dụng (TopicScanner): `deepseek-ai/deepseek-v4.1-flash-1214` qua provider/base URL hiện có trong `.env` (không tạo provider/credit mới), mọi call qua budget cap + ghi usage; E2E dùng `E2E_SKIP_LLM=1` nên không phát sinh call mới từ E2E.

## 5. Quyết định còn chờ chủ sản phẩm

1. Có muốn migrate 27 row `archive_images` của V5 không (hiện quyết định không migrate, giữ V5 đến ít nhất 2026-12-26; D-23).
2. Có muốn bổ sung per-platform social adapters / YouTube transcript / revalidation etag (D-27, D-28) trong V7.x/V8 không.
3. Có muốn giữ default community cho mobile share-sheet auto-save (không có checkbox trước lưu) hay đổi mặc định riêng tư cho share-sheet.
4. Có muốn bật/tắt hiển thị upstream Karakeep release check bằng env (`DISABLE_NEW_RELEASE_CHECK=false`) không (mặc định đang tắt).
5. Chưa push branch/tag lên remote — chờ quyết định.

## 6. Danh sách tài liệu

`00-audit.md`, `01-brand-inventory.md`, `02-i18n-audit.md`, `03-gap-register.md`, `04-brand-assets.md`, `05-brand-rename.md`, `06-i18n-report.md`, `07-related-news.md`, `08-parity.md`, `09-community-sharing.md`, `10-bugfix-report.md`, `11-test-report.md`, `12-e2e-report.md`, `13-deploy.md`, `14-backup-restore.md`, `15-security-review.md`, `16-BUG_TRACKER.md`, `17-DECISIONS.md`, `18-MORNING_REPORT.md`; screenshots `docs/v7/screenshots/` (dev 01–14 + prod-01–11).

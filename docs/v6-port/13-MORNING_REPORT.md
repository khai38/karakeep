# 13 — Morning report (V6 Karakeep native port)

Ngày: 2026-12-19 (UTC). Trạng thái: **V6 đã chạy production tại `https://topic.aisaoviet.com`** (và alias `https://hub.aisaoviet.com`), dữ liệu V5 đã migrate nguyên vẹn, V5 vẫn giữ để rollback ≥7 ngày.

## 1. Đã làm được

- **Native port vào Karakeep, một app / một login / một SQLite DB / một Docker stack / không Python runtime**:
  - 26 bảng `ts_*` (Drizzle migration `0099`) + 21 index + trigger bất biến snapshot / append-only audit + 4 bảng FTS5 tiếng Việt (bỏ dấu).
  - Domain services trong `packages/shared-server/src/topics/*`: sources (Google News RSS native decoder, SearXNG, Reddit, Medium, YouTube/channels, social, Apify), budget cap tháng cho mọi đường tiền (LLM preview/scan/map/reduce/format + retry, Apify per-run), usage ledger, prompts V3 + 4 format tóm tắt tiếng Việt (key_points/timeline/viewpoints/article) + claim verification (quote/number/ref) + quy tắc "Dư luận" trung thực, snapshot bất biến + exact-open + saved source pin + export MD/JSON, watch/scheduler/notifications/read state, library/notes/highlights/FTS, ACL sharee read-only/copy/raw_input warning/404 concealment, admin (users/roles, sources, models/prices, prices, blocklist, channels, budget, usage, health, audit append-only, analytics allowlist no PII).
  - Workers Liteque: `TopicScanWorker` (concurrency 2), `TopicFormatWorker` (concurrency 1), `TopicSchedulerWorker` cron mỗi phút; queues `topic_scan_queue`, `topic_format_queue`.
  - tRPC routers `topics`, `library`, `notifications`, `topicAdmin`; UI Karakeep native cho Topics/Topic detail/New/Library/Notifications/Admin TopicScanner + i18n `en`/`vi` + nâng cấp a11y shared shell.
  - AGPL-3.0: trang `/source` + archive source tương ứng `/agpl/karakeep-v6-source.tar.gz` (không chứa secrets/DB), link ở sign-in và sidebar.
- **Chất lượng / an toàn**: 12 findings security audit (SEC-01..12) đã fix/verify (budget retry, preview 429, Apify Bearer + per-run gate, redirect blocklist/SSRF, saved-source ACL, ẩn email share, safe URL, analytics allowlist, unknown-model price, await setBudget, admin guard, bcrypt migration); Lighthouse Accessibility 100 trên cả 7 trang V6; 28+1 screenshot light/dark 1280/375; benchmark FTS5 thắng Meilisearch (D-19); real LLM run kiểm chứng chất lượng/chi phí.
- **Migration**: tool idempotent dry-run/apply/rerun/checksum/FTS/FK/backup; chạy production: 4571 source → 4420 inserted, 151 analytics skip (allowlist), conflicts 0, checksum/readback/FTS/FK failures 0, warnings chỉ 2 dòng user V5 id 2 đã xoá → null; rerun 0 inserted/0 updated/4420 unchanged; counts khớp V5 tuyệt đối (topics 14, docs 398, snapshots 340, scans 73, summaries 173, usage 642, saved 4, notifications 19, audit 22...). Login admin V5 (`admin@aisaoviet.com`, bcrypt) chạy được trên V6.
- **Deploy production**: build image `karakeep-v6:local` (aio: web+workers, chrome, meilisearch, searxng; không Python runtime), đưa lên VPS và chạy stack `karakeep-v6` tại `/home/khaidinh/sites/hub.aisaoviet.com`. Chỉ thêm 4 container thuộc project, không sửa/restart Traefik, không đổi DNS/Cloudflare/firewall, không reboot VPS, không đụng container khác. `hub.aisaoviet.com` có cert Let's Encrypt hợp lệ; cutover `topic.aisaoviet.com` lúc 08:41:03Z dùng router label priority 1000 (giữ cert cũ), V5 worker dừng để đóng băng dữ liệu/tránh double cost, 4 container V5 còn lại vẫn chạy.
- **Kiểm chứng**: `pnpm typecheck` EXIT=0 toàn workspace; shared-server 37/37, trpc 5/5, safeUrl 2/2; lint 0 errors; full browser E2E local 10/10 (+ preview step đã pass ở lần chạy đầy đủ); smoke production read-only 7/7 trên `hub` trước cutover và 7/7 trên `topic` sau cutover; rollback drill `docker compose down` → V5 `topic` vẫn 200 → `up` → V6 healthy; backup V5 `pg_dump` trước thay đổi + backup DB V6 pre/post migration.

## 2. Chi phí / model đã dùng

- **Model/agent lập trình**: Claude Opus 4.7 (`claude-opus-4-7`) trong Claude Code; không dùng model khác cho mã nguồn.
- **Model AI của app khi kiểm thử thật**: `deepseek-ai/deepseek-v4.1-flash-1214` (provider OpenAI-compatible `deploy`, giá 0.10/0.35 USD per 1M input/output) cho scan/format/preview local: 122 calls, tổng **$0.087709** ghi trong `ts_usage` (bảng chi tiết `04-ai-quality.md`); preview E2E thêm 1 call $0.00014425. Production V6 chưa gọi LLM mới nào trong lúc deploy/smoke (chỉ đọc).
- Không tạo provider/credit mới; dùng lại key/credit V5 (`DEPLOY_API_KEY`/`DEPLOY_BASE_URL`, `APIFY_TOKEN`) trên VPS; không đưa secret vào repo/log/report/screenshot.

## 3. File tài liệu

`docs/v6-port/`: `00-baseline.md`, `01-search-benchmark.md`, `02-domain-map.md`, `03-migrations.md`, `04-ai-quality.md`, `05-migration.md`, `06-security-audit.md`, `07-test-verification.md`, `08-e2e.md`, `09-deploy-record.md`, `10-runbook.md`, `11-BUG_TRACKER.md`, `12-DECISIONS.md`, `13-MORNING_REPORT.md`, `parity-checklist.md`, `lighthouse/`, `logs/`, `screenshots/`, `deploy/`.

## 4. Quyết định cần chủ sản phẩm xem lại

- Ngôn ngữ UI mặc định vẫn `en` (D-24); đổi mặc định sang `vi` là thay đổi nhỏ nếu muốn.
- `APIFY_TOKEN` V5 production đang rỗng → nguồn Apify chưa bật; nếu bật cần nhập token + cấu hình source/prices trong admin (budget đã chặn per-run).
- Per-user rate limit cho routes scan/preview mới chưa thêm (V6-OPEN-05); budget cap là kiểm soát chính.
- DNS rebinding TOCTOU (V6-OPEN-01) và unknown-model price=0 (V6-OPEN-02) là residual đã ghi rõ trong bug tracker/security audit.
- V5 worker đang dừng có chủ đích (freeze dữ liệu, tránh 2 scheduler cùng quét); sau ≥7 ngày (từ 2026-12-19) có thể quyết định giữ/archive V5; muốn rollback chỉ cần bỏ router V6 + `docker start topic-scanner-worker-1`.
- Cron backup daily đã bật lúc 08:46Z (`23 3 * * *` giờ VPS +07, script `backup-v6.sh`, thư mục `~/backups/karakeep-v6/`, giữ 14 ngày, log `backups/v6-backup.log`); chạy thử thành công, file `karakeep-v6-db-20261219T084647Z.db.gz` 3.9M đã verify integrity + counts.

## 5. Việc còn lại / theo dõi sau

- Theo dõi V6 scheduler lần quét đến hạn đầu tiên sau cutover (các topic watch có `next_scan_at` từ ~09:01Z trở đi) trong `/admin/topics` (Health/Budget/Usage) và log `docker logs karakeep-v6-web-1`.
- Giữ V5 sống + volumes đến ít nhất 2026-12-26; sau đó quyết định archive theo yêu cầu.
- Các việc không blocker: rate limit per-user, pin-IP fetch chống DNS rebinding, cài cron backup, dọn V5 dump sau thời gian lưu trữ an toàn.

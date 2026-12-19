# 14 — Backup, restore drill & rollback (V8)

Ngày: 2026-12-19 (trước deploy V8).

## 1. Backup trước deploy

Thực hiện trên VPS `inet-vps-khaidinh`, project `~/sites/hub.aisaoviet.com`:

| Artifact | Vị trí | Kích thước | SHA-256 |
|---|---|---|---|
| DB (VACUUM INTO + integrity ok) | `~/backups/karakeep-v6/karakeep-v6-db-pre-v8-20261219T140824Z.db.gz` | 5,337,008 B | `34b918ec4936052f034548e8d3a5967e8dd46e4d3662b1637368f42ce0a33d56` |
| Assets `/data/assets` | `~/sites/hub.aisaoviet.com/backups/karakeep-v6-assets-pre-v8-20261219T140824Z.tar.gz` | 519,212 B | `500a8a7deeec04e36ac24ec2eb2f638ff5d083950724e725ba35baf015756fbd` |
| Env | `backups/.env.pre-v8-20261219T140824Z` (mode 600) | 1,082 B | `ed25aa0083daba4d7058496281073763390b6a0e823e15e6b374356d190876b3` (giống bản V7 do env chưa đổi) |
| Compose | `backups/docker-compose.v6.pre-v8.yml`, `docker-compose.cutover.pre-v8.yml` | — | (mode 600, copy nguyên) |
| Image rollback | tag `karakeep-v6:v7-rollback` trỏ `sha256:282f5d466d702c01c4347e147a7bc99bc5fee84cc2c8b6683af00afc26c84eb7` | — | image V7 hiện tại |
| Source archives | V6 `karakeep-v6-source.tar.gz` 89,627,603 B; V7 `saoviet-v7.0.0-source.tar.gz` 91,821,063 B (đã có) | — | — |

- Không xoá dữ liệu thật; không đụng volume V5/container khác; backup DB/assets/env đều mode 600.
- `VACUUM INTO` chạy trong container `karakeep-v6-web-1` (không dừng container), verify `PRAGMA integrity_check = ok`.

## 2. Restore drill (đã chạy thật)

Trên VPS, giải nén backup vào temp và kiểm tra bằng Python sqlite3:

- `integrity_check`: `ok`
- migrations: `104`
- topics: `16`; scans: `100`; bookmarks: `6`
- `ts_usage`: `1104` rows, tổng cost `0.588825` USD
- gzip decompress thành công; xoá temp sau khi kiểm tra.

## 3. Backup sau deploy / lịch định kỳ / kiểm chứng Phase 8

- Script daily hiện có: `~/sites/hub.aisaoviet.com/backup-v6.sh` (cron) → DB gzip 14 ngày, mode 600. V8 giữ nguyên script/cron; không sửa.
- Backup V8 bổ sung phía app: `backupWorker.ts` xuất JSON `version: 2` gồm bookmarks visibility + `ts` TopicScanner data per-user (khi user/request backup chạy); export route `/api/bookmarks/export?format=json` trả `version: 2` + `visibility` + `ts`.
- Sau deploy đã tạo 2 backup thủ công:
  - `karakeep-v6-db-postdeploy-pre-qa-20261219T144710Z.db.gz` — 6,457,106 B, sha `7f6415e79a5a524338339f72d62375c8112959e376ba258a616f692ab58784ea` (đã chmod 600). Drill giải nén temp: DB 20,426,752 B sha `a82eecfb742f6bdfaa319b48b0a79b7e22074c053f4ad9ab902500b6126f55ee`; `integrity_check ok`; migrations **106**; users 1; bookmarks 6 (trạng thái trước requeue); topics 16; usage 1144; tags 0; xoá temp sau drill.
  - `karakeep-v6-db-pre-redeploy-20261219T153638Z.db.gz` — 6,568,172 B, sha `3e977aa16ebce44b1a5becd892339906b5a7ce70d5a4f2ce50243185f799ac3a`, mode 600 (trước khi đổi image lần cuối).
- Backup worker/rate-limit prod (`prod-backup-ratelimit.log`): QA admin gọi `backups.triggerBackup` 6 lần → 5 bản `status=success` size 315 B (QA admin lúc đó chưa có bookmark), tải zip qua `/api/assets/<id>` HTTP 200 315 B magic `PK\x03\x04`; lần 6 HTTP 429 `TOO_MANY_REQUESTS`; xoá 5 bản HTTP 200.
- Export JSON v2 prod E2E kiểm `visibility` + section `ts`; restore `ts` per-user đã integration test (transaction, idempotent, chặn snapshot thiếu thay vì tạo giả), **không chạy restore trên dữ liệu thật admin** ở production; `restoreTopicScannerDataSync` per-user không thay thế restore DB toàn cục.
- Limitation: backup app khi user rỗng chỉ 315 B; chưa test backup có dữ liệu lớn thật trên prod để tránh ghi asset mới.

## 4. Rollback plan

Nếu deploy V8 lỗi nghiêm trọng:

1. `cd ~/sites/hub.aisaoviet.com`
2. Restore `docker-compose.v6.yml`/`cutover` từ `backups/*.pre-v8.yml` nếu đã đổi (V8 không dự kiến đổi compose).
3. Tag lại image cũ: `docker tag karakeep-v6:v7-rollback karakeep-v6:local` (hoặc đổi `image:` tạm sang `karakeep-v6:v7-rollback`).
4. `docker compose -f docker-compose.v6.yml -f docker-compose.cutover.yml --env-file .env up -d web` (chỉ web).
5. Khôi phục `.env.pre-v8-*` nếu env gây lỗi; DB khôi phục từ backup pre-v8 nếu migration 0104/0105/schema làm hỏng (migration chỉ thêm cột/bảng mới nên V7 chạy được trên DB đã migrate; rollback code không cần rollback DB, nhưng nếu cần thì restore DB và `integrity_check`).
6. Verify health `http://127.0.0.1:8094/api/health = 200`, V5 containers vẫn Up.

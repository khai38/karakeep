# 14 — Backup & restore drill (production)

## 1. Backup hiện có

- Script: `/home/khaidinh/sites/hub.aisaoviet.com/backup-v6.sh` (chạy như user `khaidinh`, `umask 077`).
  - Dùng `VACUUM INTO` trong container `karakeep-v6-web-1` (online, không dừng container), kiểm `PRAGMA integrity_check`, copy ra host `~/backups/karakeep-v6/karakeep-v6-db-<UTC>.db`, `gzip -9`, `gzip -t`, `chmod 600`.
  - Giữ 14 ngày trên host; dọn file tạm trong container sau 2 ngày.
- Cron: `23 3 * * * /home/khaidinh/sites/hub.aisaoviet.com/backup-v6.sh >> /home/khaidinh/sites/hub.aisaoviet.com/backups/v6-backup.log 2>&1` (04:23 +07).
- Log gần nhất: `2026-12-19T08:46:41Z FAIL exit=1 line=19` (lần chạy đầu lỗi), `2026-12-19T08:46:49Z OK karakeep-v6-db-20261219T084647Z.db.gz 4003196 bytes`.
- File backup: `~/backups/karakeep-v6/karakeep-v6-db-20261219T084647Z.db.gz` (mode 600, 4,003,196 B).
- Backup khác trước cutover: `backups/karakeep-v6-post-migration-20261219T083836Z.db` (14,761,984 B), `backups/topic-scanner-pre-v6-20261219-083218.sql.gz` (V5), `.env.pre-v7*` mode 600.

## 2. Restore drill (2026-12-19, copy read-only, không đụng DB thật)

1. `gzip -t` backup → OK.
2. `zcat` ra `/tmp/restore-drill.db`, copy vào container tạm `/tmp/restore-drill.db`.
3. Mở bằng `better-sqlite3` `{ readonly: true }`:
   - `PRAGMA integrity_check` → `ok`.
   - 81 tables, 46 bảng `ts_*` (V6 schema + `__drizzle_migrations`).
   - Counts: `bookmarks 0`, `user 1`, `ts_topics 14`, `ts_scans 73`, `ts_saved_sources 4`, `ts_notifications 19`, `ts_audit_logs 22`.
   - SHA-256 bản giải nén: `ba1b04b1761ce06cdbf6d9c007609380774c02929f2986b1b76713be6025ac46`.
4. Xóa file tạm trong container và host.

Kết luận: backup V6 phục hồi được, integrity OK, dữ liệu V6 (topics/saved/scans/notifications/audit) còn nguyên.

## 3. Trước khi deploy V7

- Tạo backup DB mới ngay trước deploy (`backup-v6.sh` chạy tay) + backup `DATA_DIR` assets + compose files + `.env` mode 600; ghi hash vào `13-deploy.md`.
- Sau deploy: chạy lại restore drill trên backup trước deploy, xác nhận rollback path còn nguyên.

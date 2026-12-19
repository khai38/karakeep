# 13 — Deploy V7 production

## 1. Trước deploy (backup — 2026-12-19 ~11:32Z)

Tất cả trong `~/sites/hub.aisaoviet.com/backups/` (mode 600) và `~/backups/karakeep-v6/`:

| File | Kích thước / hash |
|---|---|
| `~backups/karakeep-v6/karakeep-v6-db-20261219T113214Z.db.gz` | 4.0 MB, sha256 `1d8449ff8340a742141d1f0834f0d8b194d9e26efc032f2b0a3425a25ffa4b3a` (VACUUM INTO + integrity ok) |
| `backups/karakeep-v6-assets-20261219T113216Z.tar.gz` | 327,223 B, sha256 `b57dcc3ac02a17e34630a1499283614b9f888961d778269f313e7f18c1df21b6` (`/data/assets`) |
| `backups/.env.pre-v7-deploy-20261219T113216Z` | mode 600, sha256 `ed25aa0083daba4d7058496281073763390b6a0e823e15e6b374356d190876b3` |
| `backups/docker-compose.v6.pre-v7.yml`, `docker-compose.cutover.pre-v7.yml` | mode 600 |
| `backups/karakeep-v6-source.tar.gz` | 89,627,603 B (AGPL V6) |
| `backups/.env.pre-v7-20261219T094320Z`, `.env.pre-v7b-20261219T094349Z` | từ trước |
| `backups/topic-scanner-pre-v6-20261219-083218.sql.gz` | backup V5 gốc |

## 2. Build & deploy

- Image local: `sudo -n docker build -f docker/Dockerfile --target aio --build-arg SERVER_VERSION=v7.0.0 -t karakeep-v6:local .`
- Transfer: `docker save karakeep-v6:local | gzip -1 | ssh inet-vps-khaidinh 'gunzip | docker load'`.
- Deploy: `cd ~/sites/hub.aisaoviet.com && docker compose -f docker-compose.v6.yml -f docker-compose.cutover.yml --env-file .env up -d web` (chỉ recreate web; không đụng Traefik/container khác; V5 giữ nguyên).
- Image chạy hiện tại: `sha256:282f5d466d70…` (sau khi rebuild lần cuối với fix nhãn version `v7.0.0` và archive V7).
- Migration tự chạy lúc start (`init-db-migration`): `migrations 104` (V6=100 + 0100..0103), `integrity ok`.
- Schema verify: `bookmarks` có `visibility/communityHiddenAt/communityHiddenBy/communityHiddenReason`; `ts_topics` có visibility/hidden; bảng `ts_related_watches/runs/items/seen_urls`; `ts_rate_limits`; `ts_model_prices.cached_input_usd_per_1m`.
- Legacy data giữ private: trước E2E, `bookmarks` 3/3 private, `ts_topics` 15/15 private, `ts_saved_sources` 4/4 private.

## 3. AGPL archive V7

- Tạo từ `git archive HEAD` (commit `9ad2468`, sạch, không `.env`/DB/node_modules), prefix `saoviet-v7.0.0/`.
- File: `saoviet-v7.0.0-source.tar.gz`, 91,821,063 B, sha256 `5316265b13069a961a1b919b404b9defd4562f3deadf76ac99f94ef45e3b6596`.
- Lưu local `apps/web/public/agpl/` (ignored bởi git, đóng gói trong image), backup `~/sites/hub.aisaoviet.com/backups/saoviet-v7.0.0-source.tar.gz` mode 600.
- URL `https://topic.aisaoviet.com/agpl/saoviet-v7.0.0-source.tar.gz` → HTTP 200, content-length 91,821,063, sha256 tải về khớp.
- Archive V6 `/agpl/karakeep-v6-source.tar.gz` vẫn 200 (89,627,603 B).
- `/source` 200, `/openapi.json` 200 (title `Sao Việt Bookmark API`, server default `https://topic.aisaoviet.com`), `/.well-known/api-catalog` trỏ spec self-host.

## 4. Post-deploy checks

- Health `http://127.0.0.1:8094/api/health` = 200; logs không có `error`/`fatal`/`Server Reference` trong 20 phút sau deploy.
- Workers khởi động: scan, format, related-news.
- Scheduler chạy thật sau deploy: scan id 95/96 (`partial`), notification `scan_partial` id 33–35, audit `scan.finish` (dữ liệu user thật, không xóa).
- Prod E2E 9/9 bước pass (QA users tạm sau đó xoá sạch + Meili 0 QA hits).
- Restore drill trên backup `karakeep-v6-db-20261219T113214Z.db.gz`: gzip ok, `integrity ok`, 100 migrations, 15 topics / 85 scans / 3 bookmarks.
- Rollback: V5 containers vẫn Up (frontend/api/postgres/searxng), thư mục `~/sites/topic.aisaoviet.com` và backup V5 còn nguyên; V6 backup DB/assets/env/compose đầy đủ để `docker compose up -d web` với image cũ `sha256:2ff3091d46bb` nếu cần.
- Không thay đổi firewall/DNS/Cloudflare/Traefik toàn cục; không reboot VPS; không sửa repo V5; không xoá volume V5.

## 5. Env

- `.env` mode 600, giữ nguyên keys hiện có (không in giá trị). `DISABLE_NEW_RELEASE_CHECK` không đặt trong env → default code V7 `true`.
- Prod network probe: Reddit direct JSON `403`; Google News RSS `200`; SearXNG `/healthz` `OK`; `APIFY_TOKEN` rỗng; `ts_source_configs` rỗng → Apify/social trả trạng thái off/partial trung thực.

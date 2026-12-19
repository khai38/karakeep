# 13 — Deploy production V8 (2026-12-19)

Đích: `https://topic.aisaoviet.com` (VPS `inet-vps-khaidinh`, project `~/sites/hub.aisaoviet.com`, stack `karakeep-v6`). Không sửa Traefik/DNS/firewall, không reboot, không đụng V5/container khác; chỉ recreate `karakeep-v6-web-1`.

## 1. Source/image/archive cuối

- Code commit cuối được build/deploy: **`10e27a7`** (trên `feat/topicscanner-v6`), gồm các commit V8: `1d2e1dd`, `266469b`, `ae4ead8`, `d57b1bb`, `0b87472`, `9c02f4a`, `e4bbd6d`, `1f8e96d`, `a38737b`, `f744cf4`, `10e27a7`.
- Ảnh production: `karakeep-v6:local` = **`sha256:5bc3d4a93fbf86a7bb1afda307d9588d979e1f36997f0963a17536647f5489af`** (3.18 GB), build `--target aio --build-arg SERVER_VERSION=v8.0.0`, start `2026-12-19T15:37:47.620637711Z`, health `healthy`.
- Các image trung gian trong quá trình fix prod (lịch sử build): `5b8c96ec02fd` (V8 đầu), `7d39dfde66db` (source page), `8da9eb974250` (ASCII X-Title), `140dbfb555b6` (libonnxruntime), `7097499ed19b` (external onnxruntime-node), `f6406c14b516` (yt-dlp 2026.12.12), `5bc3d4a93fbf` (bỏ `image_url.detail`, smoke vision tags).
- Source archive V8 trong image: `apps/web/public/agpl/saoviet-v8.0.0-source.tar.gz`, size **96,609,536 B**, SHA-256 **`04095df734e3476f66c510541525d7fdffbc8851010587961a5754320cb8b418`**, tạo bằng `git archive --prefix=saoviet-v8.0.0/ HEAD | gzip -9` từ commit code `10e27a7`; copy backup VPS `~/sites/hub.aisaoviet.com/backups/saoviet-v8.0.0-source.tar.gz` mode 600. Archive chỉ chứa file tracked (không `.env`, DB, node_modules, archive khác).
- `/source` liệt kê `saoviet-v8.0.0-source.tar.gz`; HTTP GET archive = 200 `application/gzip` `content-length: 96609536`, tải về sha khớp `04095df7...`. Archive V6/V7 giữ nguyên.
- Commit docs cuối (`8b1f0f7`) là docs-only sau `10e27a7`; runtime code trong image/archive giống hệt tag annotated `v8.0.0` (trỏ `8b1f0f7`). Sau khi chủ dự án ra lệnh “Push ngay”, đã tạo fork `khai38/karakeep` (origin là upstream `karakeep-app/karakeep`, tài khoản chỉ có quyền pull) và push branch `feat/topicscanner-v6` + tag `v8.0.0`; commit docs bổ sung sau đó (ghi trạng thái push) chỉ nằm trên branch, không dời tag. Ghi rõ để đối chiếu AGPL.

## 2. Backup trước/sau deploy & restore drill

| Artifact | Kích thước | SHA-256 |
|---|---|---|
| Pre-V8 DB `~/backups/karakeep-v6/karakeep-v6-db-pre-v8-20261219T140824Z.db.gz` | 5,337,008 B | `34b918ec4936052f034548e8d3a5967e8dd46e4d3662b1637368f42ce0a33d56` |
| Pre-V8 assets `karakeep-v6-assets-pre-v8-20261219T140824Z.tar.gz` | 519,212 B | `500a8a7deeec04e36ac24ec2eb2f638ff5d083950724e725ba35baf015756fbd` |
| Pre-V8 env `backups/.env.pre-v8-20261219T140824Z` (mode 600) | 1,082 B | `ed25aa0083daba4d7058496281073763390b6a0e823e15e6b374356d190876b3` |
| Post-deploy pre-QA DB `karakeep-v6-db-postdeploy-pre-qa-20261219T144710Z.db.gz` | 6,457,106 B | `7f6415e79a5a524338339f72d62375c8112959e376ba258a616f692ab58784ea` |
| Pre-redeploy final image DB `karakeep-v6-db-pre-redeploy-20261219T153638Z.db.gz` (mode 600) | 6,568,172 B | `3e977aa16ebce44b1a5becd892339906b5a7ce70d5a4f2ce50243185f799ac3a` |

- Trước V8: `.env` backup, compose backup `docker-compose.v6.pre-v8.yml`/`docker-compose.cutover.pre-v8.yml`; image rollback tag `karakeep-v6:v7-rollback` = `sha256:282f5d466d702c01c4347e147a7bc99bc5fee84cc2c8b6683af00afc26c84eb7` còn nguyên.
- Trước redeploy image cuối: `VACUUM INTO` trong container, copy ra host, gzip, mode 600, sha như trên.
- Restore drill bản post-deploy pre-QA (giải nén + mở read-only trong temp container, xoá temp sau): gz 6,457,106 B; DB 20,426,752 B sha `a82eecfb742f6bdfaa319b48b0a79b7e22074c053f4ad9ab902500b6126f55ee`; `PRAGMA integrity_check = ok`; migrations **106**; users 1 admin; bookmarks 6 (lúc backup đang pending/failure trước requeue); topics 16; `ts_usage` 1144; tags 0. Không thay thế DB production.
- Restore drill bản pre-V8 trước đó: `integrity_check ok`, migrations 104, topics 16, bookmarks 6, usage 1104 / 0.588825 USD.

## 3. Env, migration, workers

- Env production cập nhật qua script (không in secret): 27 keys cập nhật, xoá `INFERENCE_ENABLE_AUTO_SUMMARIZATION`/`INFERENCE_ENABLE_AUTO_TAGGING`/`WORKERS_DISABLED_WORKERS` cũ và đặt lại giá trị V8; `.env` 1,859 B mode 600. Giá trị non-secret xem `15-runbook-update.md`. Không thêm provider/credit/SMTP/OAuth mới.
- Migrations tự chạy: **106** (`0104_import_staging_visibility`, `0105_snapshot_fts`); `PRAGMA foreign_key_check` sạch; `ts_document_snapshots_fts` 649 rows, `ts_documents_fts` 706 rows.
- Worker start đủ: inference, embeddings, search indexing, admin maintenance, video, feed, asset preprocessing, webhook, rule engine, backup, TopicScanner scan/format/related-news/topic archive, crawler, import polling.
- Health: `GET /api/health` → 200 `{"status":"ok","message":"Web app is working"}`; `GET /api/version` → `{"version":"v8.0.0"}` (cả loopback `127.0.0.1:8094` và public HTTPS).

## 4. Kiểm chứng chức năng production (image cuối `5bc3d4a93fbf`)

### 4.1 Real bookmarks AI/embedding (dữ liệu thật admin)

- Requeue qua admin tRPC cho 6 bookmark thật (không xoá bookmark); tất cả **`taggingStatus=success`, `summarizationStatus=success`, `embeddingStatus=success`**.
- Summary dài 295–660 ký tự; tags tiếng Việt:
  - `gmeqp80jh0uz5yb2j02eg9m1` (private): Marketing, Facebook Ads, Quảng Cáo Facebook, Kinh Doanh Online (summary 660).
  - `jq7u0oj3wmwhgclqya5onb3b` (private): Trí Tuệ Nhân Tạo, Google, Công Nghệ (454).
  - `lnw6wf93iqsjundyp94mzmd4` (private): Microsoft Word, Thủ Thuật Word, Tin Học Văn Phòng, Xoay Trang Ngang (449).
  - `xk6lapppcuy9q8qkc5wncwvk` (community): Nghiên Cứu Thị Trường, Ngành Đồ Uống, Marketing, Thị Trường Tết, FnB (402).
  - `p3lrpx8ioq1aojnjw4gwbouh` (community, 295) và `y1t6wydtj6zk45mqam9pn0rl` (community, 320): không có tag (nội dung là trang lỗi Facebook); summary vẫn thành công.
- `bookmarkTags` thật admin giữ 15 tag; Meilisearch `bookmarks` 6 docs và `bookmarks_vectors` 6 docs.

### 4.2 Functional smoke 4/4 (`docs/v8/logs/prod-smoke-video.log`)

- Text bookmark: AI tags `Lạm Phát`, `Giá Vàng`, `Đầu Tư`; summary tiếng Việt; `embeddingStatus:"success"`; semantic query `"giá vàng tăng mạnh, nhà đầu tư lo ngại lạm phát"` → `semanticHits:1`, top là bookmark vừa tạo.
- Ảnh PNG tiếng Việt upload `/api/assets` → Tesseract `eng,vie` trả `"Gia vang hom nay tang manh\nKiểm thử OCR Sao Việt Bookmark\n"`; vision tagging + summary success: tags `Sao Việt Bookmark`, `Vàng Miếng`, `Kiểm Thử`, `Giá Vàng`, `OCR`, `Tài Chính`, `Tin Tức`, `Thị Trường Vàng`, `Giá Kim Loại`, `Kinh Tế`; summary tiếng Việt. Đây là xác nhận fix V8-B28 (bỏ `image_url.detail`).
- Link `https://example.com/?qa_v8_smoke=...`: `crawlStatus:"success"`; assets screenshot 63,593 B, PDF 90,484 B, full-page archive 38,818 B.
- Video YouTube `jNQXAC9IVRw` qua `bookmarks.preserveVideo`: video asset **629,172 B** (yt-dlp 2026.12.12, format 18); lúc chụp kết quả `crawlStatus:"pending"` nhưng asset video đã lưu; các bookmark QA bị xoá sạch trong `finally`.

### 4.3 Prod E2E browser 12/12 (`docs/v8/logs/e2e-prod.log`, Playwright + Chrome thật)

Chạy trên image cuối, QA_RUN_ID `90212445`; screenshots `docs/v8/screenshots/prod-01-*.png` … `prod-16-help-dark.png`. Steps pass:
1. Guest vi mặc định, forgot no-SMTP honest, switcher en, signup disabled.
2. Help/Downloads VN render, không `karakeep.com`, artifacts tải HTTP 200, APK 404.
3. API metadata/OpenAPI + `/source` + V8 archive served (sha/size khớp).
4. QA admin đăng nhập, dashboard + admin background jobs render.
5. Export JSON v2 có `visibility` và `ts` backup sections.
6. Invite no-SMTP: text honest, tạo link copy được, thu hồi sạch.
7. List + dialog chia sẻ cảnh báo `kể cả dấu trang riêng tư của chủ danh sách`.
8. Admin lưu bookmark community (default) + private qua UI.
9. Member thấy community của admin, không thấy private.
10. Outsider thấy community, không thấy private.
11. Mobile 375×812 Help/Downloads render.
12. Dark mode sign-in + Help render.

Kết quả: `ALL 12 V8 production E2E steps passed`; `created.bookmarkIds=["q1cjsfi59l9r0kvh1qu6dhyj","q75g10snn6810et29xjyhgta"]`, `listId="geciuh9gfchuig9o9tn2eibr"`, `cleanupErrors:[]`.

### 4.4 Backup worker + rate limit (`prod-backup-ratelimit.log`)

- QA admin gọi `backups.triggerBackup` 6 lần: 5 lần HTTP 200 tạo 5 backup `status=success`, size 315 B, `bookmarkCount=0` (QA admin chưa có bookmark lúc đó); tải `/api/assets/<assetId>` HTTP 200 315 B magic `PK\x03\x04`; xoá 5 bản HTTP 200.
- Lần 6 HTTP 429 `TOO_MANY_REQUESTS`: `"Rate limit exceeded. Try again in 3600 seconds."` → xác nhận limiter bật.

### 4.5 Chi phí thật (cuối V8)

`ts_usage`: **1338 rows**, tổng **`0.619756` USD** (gồm lịch sử TopicScanner thật + QA test). Route Karakeep:

| step | calls | cost USD |
|---|---|---|
| `karakeep_summary` | 31 | 0.002482 |
| `karakeep_tag` | 24 | 0.002266 |
| `karakeep_image_tag` | 1 | 0.000096 |
| `karakeep_embedding` (local) | 27 | 0 |
| `karakeep_search_embedding` (local) | 5 | 0 |

70 rows QA có `user_id=NULL` được giữ lại để ledger chi phí đầy đủ; không có call nào ngoài provider hiện hữu/local model; không vượt cap 100 USD/tháng.

## 5. QA cleanup & trạng thái cuối

- Đã xoá toàn bộ QA users `qa-v8-*@example.invalid` (3 user, cascade account/session/rate-limit/tags) sau mỗi đợt E2E/smoke; quét toàn bảng text `%qa-v8-%` → `leftovers {}`; `foreign_key_check []`; queue `tasks` 0.
- QA tags (gồm tag sinh từ ảnh/link/community tests) đã xoá; còn **15** `bookmarkTags` thuộc admin thật.
- Dữ liệu thật cuối: **1 user** `admin@aisaoviet.com` (admin), **6 bookmarks** (3 private + 3 community, tất cả tag/summary/embedding success), **12 assets** (đều thuộc 6 bookmark admin: banner/html/screenshot), **16 topics**, `bookmarkLists 0`, `invites 0`, `listInvitations 0`, `backups 0`, `session 7` (admin), `ts_notifications 52`.
- Meilisearch sau cleanup: `bookmarks` 6 docs, `bookmarks_vectors` 6 docs; tìm `qa-v8-` → 0 hits cả hai index.
- Container VPS: `karakeep-v6-web-1` Up healthy (image `5bc3d4a93fbf...`); `karakeep-v6-meilisearch-1`, `karakeep-v6-chrome-1`, `karakeep-v6-searxng-1` Up; V5 `topic-scanner-frontend-1`, `topic-scanner-api-1 (healthy)`, `topic-scanner-postgres-1 (healthy)`, `topic-scanner-searxng-1` Up (không đụng); các container khác Up 5 days.
- Disk VPS cuối: `/dev/sda2 150G 130G 21G 87%`.
- Downloads: CLI tar.gz HTTP 200 **482,495 B**; APK 404 (không có toolchain); Chrome zip 583,581 B / Firefox zip 583,568 B HTTP 200.

## 6. Log & sự cố QA (ghi trung thực)

- Sau deploy image cuối, log có 6 dòng error lúc `2026-12-19T15:39:17Z` từ `[Crawler][334]`: `SqliteError: FOREIGN KEY constraint failed` / `The bookmark either doesn't exist or is not a link` — do smoke xoá bookmark QA video khi crawler job đang chạy; không phải dữ liệu thật, queue sau đó rỗng. Tương tự ở lần deploy trước lúc 15:23:27Z (job 238/QA bookmark) và log QA inference 400 cũ trước fix `f744cf4`.
- Không còn error/fatal nào khác sau khi QA cleanup xong; health/HEAD health 200 liên tục.

## 7. Rollback

Chi tiết `14-backup-restore.md`: tag `karakeep-v6:v7-rollback` (`282f5d466d70...`) còn; backup pre-v8 DB/assets/env + compose lưu sẵn; rollback chỉ cần tag lại image V7 (hoặc đổi `image:`), restore `.env.pre-v8-*` nếu cần, `docker compose ... up -d web`, kiểm health; DB đã migrate 106 chỉ thêm bảng/cột tương thích V7, nếu cần restore DB từ backup pre-v8 rồi integrity check. Không push.

## 8. Giới hạn kiểm thử còn lại (không tuyên bố quá)

- SMTP/OAuth: **BLOCKED** thiếu credentials/owner input; UI honest, invite copy-link hoạt động.
- Mobile APK: **BLOCKED** thiếu Java/Android SDK; `/downloads` ghi "Chưa có bản APK" (HTTP 404).
- Extension mới build/serve/zip-listing/typecheck, **chưa load-unpacked thật** trong Chrome/Firefox; CLI/MCP chưa chạy live API key prod (đã build/bundle/serve/test).
- TopicScanner revalidation/YouTube/Reddit/Medium mới unit/integration test; **không chạy scan thật prod** trong V8 (tránh chi phí/ghi dữ liệu thật); migration 0105 FTS đã chạy thật prod.
- Per-user restore `ts_*` không chạy trên dữ liệu thật admin (chỉ integration tests + backup/export v2 prod).
- Upstream docker `@karakeep/e2e_tests`/`@karakeep/plugins` tests không chạy do giới hạn disk/build cache môi trường; thay bằng E2E browser thật + tested suites.
- Archive V8 = commit `10e27a7`; các commit docs sau không nằm trong archive (runtime code không đổi). Đã push lên fork `khai38/karakeep` (branch `feat/topicscanner-v6`, tag `v8.0.0` @ `8b1f0f7`) sau khi được phép; không push lên upstream `karakeep-app/karakeep`.

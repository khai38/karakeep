# 11 — Security, privacy & ACL review (V8)

Ngày: 2026-12-19. Đây là review nội bộ + review độc lập (subagent) trên working tree V8 trước khi commit/deploy.

## 1. ACL / privacy

| Bề mặt | Kiểm soát | Bằng chứng |
|---|---|---|
| Cộng đồng feed/search | Chỉ `visibility='community' AND communityHiddenAt IS NULL`; không trả email/author private; ẩn danh hóa phù hợp DTO | `community.test.ts` (unified search/public lists), dev E2E member/outsider |
| Public list/RSS | Chỉ owner bật public/RSS tường minh; trả mọi bookmark trong list trừ `communityHiddenAt`; không đưa private vào community/search; UI cảnh báo | `sharedLists.test.ts`, `community.test.ts` cập nhật, dev E2E bước 7 |
| Saved snapshot search | Join snapshot pin/mới nhất; không fallback text hiện tại của doc; title LIKE escape `%_`; ownerId filter | `parity.test.ts` snapshot test |
| Import/export/backup/restore | Export per-user; restore `ts` chỉ ghi dữ liệu user đó, transaction; backup worker per-user; import/rss/CLI default private; legacy thiếu visibility → private | `backup.test.ts`, import-export tests, CLI code, `07-integrations...` |
| Archive retry | `topicAccess` 404, chỉ owner (`Chỉ chủ chủ đề...`), pending conflict; enqueue sau khi kiểm tra quyền | `archive.test.ts` |
| Admin | `adminProcedure`/`adminBookmarksProcedure` role admin; không mở route mới cho non-admin; dev E2E member không thấy admin | trpc admin tests, dev E2E |
| Invite | Tạo/revoke/rotate link cần admin; token invite dùng một lần logic Better Auth; không lộ email user khác ngoài admin | `invites.test.ts`, dev E2E |
| Signup | `DISABLE_SIGNUPS=true` giữ nguyên; không mở public signup | prod env |
| API keys | Không đổi cơ chế; CLI/MCP/SDK dùng API key/header hiện có; bundle không nhúng key | bundle grep |

## 2. Cost / abuse

- Mọi call LLM/embedding/OCR-LLM qua `assertAiBudgetSync` (budget + known price) và `recordAiUsageSync`; model lạ fail closed (`UnknownModelPriceError`).
- Rate limit DB cho AI: summarize 20/5p, retag 20/5p, bulk 10/10p; limiter chung bật production (`RATE_LIMITING_ENABLED=true`), login 10/15p/IP + 50/15p/email, reset 5/15p.
- Embedding local ONNX không gọi mạng sau khi cache; giá 0 trong ledger. `EMBEDDING_ENABLE_AUTO_INDEXING=true` chỉ tạo job embed cho bookmark mới/được requeue; không backfill toàn bộ trừ khi admin bấm.
- Budget tháng 100 USD, biên theo Asia/Ho_Chi_Minh; cảnh báo 70/90/100%.
- V8 không thêm provider trả phí; Apify vẫn gate bởi `APIFY_ACTOR_ID` + giá `ts_source_prices`.

## 3. SSRF / command / file

- `fetchYoutubeVideoDetails`: chỉ nhận host YouTube (`isYoutubeUrl`), execFile `yt-dlp` với args cố định (không shell), URL là một arg; timeout 20s; `--no-playlist`; output temp dir ripped; maxBuffer 4MB; text cắt 100k.
- Archive `processTopicArchive`: `safeFetchText` với chặn host nội bộ (cùng `net.ts` policy), max 2MB, timeout; text cắt 200k.
- Revalidation dùng `safeFetchText` (chặn SSRF), chỉ nguồn tin hợp lệ (loại social/feed), chỉ doc trong topic của owner scan.
- OCR cache/model cache chỉ đọc/ghi trong `DATA_DIR` paths (`/data/ocr-cache`, `/data/models`), không path từ user input.
- Import/export path không ghi file tùy ý; backup asset cũ; CLI local.
- Public downloads tĩnh phục vụ từ `apps/web/public/downloads`; APK không tồn tại → 404 trung thực.

## 4. Legal / AGPL

- Giữ `LICENSE`, header/copyright/attribution, `/source` và `/agpl/*`; V8 tạo archive `saoviet-v8.0.0-source.tar.gz` từ commit sạch (không `.env`/DB/node_modules) sau commit; archive V6/V7 giữ nguyên trong image; UI ghi "Sao Việt Bookmark — dựa trên Karakeep (AGPL-3.0)".
- Internal identifiers theo D-29 (gecko id, `@karakeep/*`, `KARAKEEP_*`, migration/table names); UI user-facing không còn link `karakeep.com`; SDK/MCP/CLI README trỏ tài nguyên nội bộ.

## 5. Secrets / vận hành

- Không in giá trị secret trong log/docs/chat; `.env` mode 600; backup `.env` mode 600; không commit secret/DB/archive lớn; backup DB/assets/env/compose trước deploy đã checksum.
- Không sửa Traefik toàn cục, firewall, DNS, Cloudflare; không reboot VPS; chỉ recreate `karakeep-v6-web-1`; V5 containers/volumes giữ nguyên đến sau 2026-12-26.

## 6. Rủi ro còn lại / follow-up

- `CRAWLER_FULL_PAGE_ARCHIVE=true` chạy monolith trên URL người dùng (SSRF risk nội bộ; đã có size cap 25 MB). Chấp nhận cho instance nội bộ; nếu mở public internet cần sandbox mạng riêng.
- Rate limiter in-memory reset khi restart; multi-web instance cần Redis (`REDIS_URL`) để chia sẻ bộ đếm.
- Reddit datacenter IP có thể bị chặn; không có OAuth credentials → fallback SearXNG/Arctic, trạng thái có thể partial.
- Restore `ts` đồng bộ trong 1 request; backup rất lớn có thể chạm giới hạn payload/thời gian.
- Mobile APK chưa build được do thiếu toolchain; OAuth/SMTP chưa cấu hình do thiếu credentials/owner input.
- Upstream docker E2E/plugins tests chưa chạy do giới hạn disk/build cache môi trường.

## 7. Review độc lập (subagent)

Một subagent review độc lập (fresh context) đọc diff V8 và báo cáo 7 finding; đã triage và xử lý:

| Finding | Mức | Xử lý |
|---|---|---|
| Public list/RSS lộ bookmark private của collaborator khi owner bật public | High | Sửa `lists.ts`/`bookmarks.ts`: public list chỉ gồm bookmark `community` + bookmark của chính owner (kể cả `private`); loại `communityHiddenAt` và `private` của người khác. Cập nhật warning UI vi/en (“của chủ danh sách; của người khác vẫn kín”); thêm test collaborator private vào `sharedLists.test.ts`. |
| SSRF qua yt-dlp: hostname check và raw URL có thể lệch parse (`youtube.com\@127.0.0.1`) | Medium | `youtube.ts`: reject `\`, control/whitespace; chỉ nhận http/https; truyền URL đã `new URL().toString()` vào `execFile`; test backslash/encoded/%0A reject. |
| Restore tạo snapshot giả từ text hiện tại; backup thiếu snapshot topic docs | Medium | `backup.ts` export latest snapshot cho topic docs + `snapshotContentHash`; restore `ensureSnapshot` bắt buộc snapshot có trong backup (throw `TopicScannerRestoreError` nếu thiếu), không fallback `doc.text`; schema topic docs thêm `snapshotContentHash` optional. |
| Restore bỏ qua moderation hidden; watch tự chạy | Medium | Export/restore `communityHidden` cho topic/saved source; restore watch đặt `enabled:false`, `nextRunAt:null`; test cập nhật. |
| Restore đồng bộ không giới hạn input | Medium | Thêm `.max(...)` cho toàn bộ array trong `zExportTsSchema` (topics 2k, docs 50k, snapshots 100k, …); ghi chú giới hạn payload tRPC. |
| MCP `create-bookmark` thiếu `visibility` dù README nói có | Low (chức năng) | Thêm input `visibility` và truyền vào body link/text; rebuild `apps/mcp/dist/index.js` + tar bundle; test MCP 60 pass. |
| LIKE fallback thiếu ESCAPE cho `%`/`_` | Low | `search.ts`: thay `like()` bằng SQL `LIKE ... ESCAPE '\'` cho topic/summary/annotation (snapshot title đã có ESCAPE). |

Ghi chú: MCP default `KARAKEEP_API_ADDR=https://topic.aisaoviet.com` giữ theo yêu cầu sản phẩm (official instance) và được tài liệu hóa; người dùng trỏ server khác phải đặt env, không dùng default cho server lạ. Không còn finding High/Medium chưa xử lý.

## 8. Phát hiện thêm khi deploy production & kiểm chứng

| Vấn đề | Mức | Xử lý | Bằng chứng |
|---|---|---|---|
| `X-Title` chứa ký tự tiếng Việt (`ệ`) làm OpenAI SDK lỗi ByteString, inference fail toàn bộ | High (chức năng) | `BRAND_NAME_ASCII="Sao Viet Bookmark"` cho header; test ASCII | commit `d57b1bb`; shared tests; 6 bookmark thật success |
| Image aio thiếu `libonnxruntime.so.1` → embedding worker fail | High (chức năng) | Dockerfile copy shared lib từ web_builder | commit `0b87472`; 6 embedding success |
| tsdown bundle `onnxruntime-node` làm relative binding path sai | High (chức năng) | externalize `onnxruntime-node` | commit `9c02f4a`; worker log `Generated embedding ... 384 dimensions` |
| yt-dlp 2026.10.26 lỗi n-challenge YouTube; format chỉ có `filesize_approx` | High (chức năng) | nâng yt-dlp 2026.12.12 SHA256 pin; selector `filesize_approx` + `best`; test | commit `a38737b`; prod video 629,172 B |
| Provider từ chối `image_url.detail` (`400 Received malformed JSON body`) → vision tagging fail | High (chức năng) | bỏ field optional `detail` trong OpenAI client; test request shape | commit `f744cf4`; prod smoke ảnh nhận 10 tags + summary, `karakeep_image_tag` 1 call/0.000096 USD |
| Rate limiting thực tế chưa chứng minh | — | Prod probe `backups.triggerBackup` lần 6 → 429, 5 backup zip tải hợp lệ | `prod-backup-ratelimit.log` |
| QA cleanup để lại log crawler FK khi xoá bookmark QA đang crawl | Low (QA artifact) | Ghi nhận; queue rỗng sau đó; không ảnh hưởng dữ liệu thật | `13-deploy.md` mục 6; final leftovers `{}` |

- ACL/visibility prod đã E2E: member/outsider không thấy bookmark private của admin; public list dialogs cảnh báo rõ; export v2 có `visibility`; invite copy/revoke; signup đóng.
- QA cleanup: quét toàn bảng text `%qa-v8-%` rỗng; `foreign_key_check []`; Meili `bookmarks`/`bookmarks_vectors` 6 docs, `qa-v8-` 0 hits; 70 rows usage QA giữ `user_id=NULL` cho ledger chi phí (không chứa secret/PII ngoài ID QA đã xoá).
- Archive V8 cuối: sha256 `04095df734e3476f66c510541525d7fdffbc8851010587961a5754320cb8b418`, 96,609,536 B, tương ứng code commit `10e27a7` đang chạy.

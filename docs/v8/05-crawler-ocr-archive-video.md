# 05 — Crawler, OCR, archive, PDF, screenshot, video

Ngày cập nhật: 2026-12-19.

## 1. OCR tiếng Việt + tiếng Anh

- `OCR_LANGS=eng,vie` sẽ đặt trong production; cache traineddata đặt `OCR_CACHE_DIR=/data/ocr-cache` (tự tạo).
- Code: `apps/workers/workers/assetPreprocessing/localAssetProcessor.ts` tạo thư mục cache trước khi `createWorker(langs, undefined, { cachePath })` (tesseract.js v7).
- Smoke thật trước compaction: ảnh `/tmp/ocr-probe/vi.png`, kết quả `confidence 95.0`, text nhận được `"Xin chao Viét Nam\nGiá vàng hôm nay tăng mạnh"`; traineddata cache `eng` 5,199,098 bytes + `vie` 1,667,949 bytes sinh bởi test thật.
- `OCR_USE_LLM` (nếu bật) đi qua budget guard + usage `karakeep_ocr`; mặc định không bật để tránh chi phí không cần thiết.

## 2. Full-page archive / PDF / screenshot

Các biến crawler (giá trị dự kiến production):

```
CRAWLER_STORE_PDF=true
CRAWLER_FULL_PAGE_SCREENSHOT=true
CRAWLER_FULL_PAGE_ARCHIVE=true
CRAWLER_FULL_PAGE_ARCHIVE_MAX_SIZE_MB=25
```

- `monolith`, `pdftoppm`, `sharp`, Chrome/Playwright có trong image aio; local không có monolith/yt-dlp (dùng image để test).
- Rủi ro bảo mật: monolith và trình duyệt headless tự truy cập URL ngoài → cần giới hạn kích thước (25MB), timeout, không chạy cho URL nội bộ; SSRF guard hiện có cho fetch của app không bọc toàn bộ subprocess. Ghi rõ caveat trong `11-security-review.md`; chỉ bật cho instance nội bộ/đáng tin cậy, không mở public không kiểm soát.
- Quota/disk: theo dõi dung lượng `/data/assets` sau khi bật; mỗi archive tối đa 25MB; log/alert nếu disk thấp.

## 3. Video tải theo yêu cầu

```
CRAWLER_VIDEO_DOWNLOAD=false
CRAWLER_VIDEO_DOWNLOAD_ON_DEMAND=true
CRAWLER_VIDEO_DOWNLOAD_MAX_SIZE=50
# timeout tải video theo code/config (600s nếu có biến)
```

- Quyết định: **không tự động tải video** (tiết kiệm disk/băng thông); bật nút tải theo yêu cầu cho người dùng.
- Code đã thêm giới hạn kích thước ở cả yt-dlp (`-f best[filesize<${max}M]/best[filesize_approx<${max}M]/best`, `--max-filesize`) và kiểm tra stat sau khi tải (`videoWorker.ts`), xóa file và log cảnh báo nếu vượt; `localVideoDownloader.ts`.
- Production gặp lỗi yt-dlp 2026.10.26 không giải được YouTube n-challenge (`a.addOnDisposeCallback is not a function`) → nâng image lên yt-dlp **2026.12.12** (SHA-256 linux/aarch64 kiểm tra), thêm fallback `filesize_approx` + `best` (V8-B27); test unit `common.test.ts`.
- Caveat: yt-dlp gọi mạng ngoài theo URL; cần validate scheme/host và không chạy cho URL nội bộ; giới hạn thời gian/kích thước; disk check trước/sau.

## 4. YouTube metadata/subtitle (Phase 6, D-28)

- Thêm `packages/shared-server/src/topics/youtube.ts`:
  - `fetchYoutubeVideoDetails`: gọi yt-dlp bounded (`--skip-download --no-warnings --no-playlist --dump-json --write-subs --write-auto-subs --sub-langs vi,vi-orig,en,en-orig --sub-format vtt`, timeout 20s, maxBuffer 4MB, temp dir tự xóa), chỉ chấp nhận host YouTube; ưu tiên phụ đề Việt rồi Anh; parse VTT collapse dòng lặp auto-caption; fallback description.
  - `parseVtt`, `resolveYtdlpPath`, `isYoutubeUrl`.
- `scan.ts` nhánh `c.isVideo` dùng yt-dlp metadata/subtitle trước (text đánh dấu `(Theo video) `, `fullText=true` nếu có phụ đề); fallback generic HTML extraction nếu yt-dlp lỗi/không có.
- `sources.ts` dùng `resolveYtdlpPath` thống nhất.
- Tests: `sources.test.ts` (parse VTT, fake yt-dlp metadata + phụ đề vi, reject URL non-YouTube); `pipeline.test.ts` (scan YouTube dùng yt-dlp thay HTML, lưu text phụ đề + readFull).

## 5. Kết quả kiểm thử

- Unit/integration: OCR smoke thật trước compaction conf 95; `shared-server` pipeline/parity/archive/sources pass; workers 163 tests pass (`tests-workers-final.log`).
- Production smoke 4/4 (`prod-smoke-video.log`, QA cleanup sau đó):
  - Ảnh PNG tiếng Việt upload `/api/assets` → Tesseract `eng,vie` trả text `Gia vang hom nay tang manh\nKiểm thử OCR Sao Việt Bookmark`; vision tagging + summary success sau fix `image_url.detail` (V8-B28).
  - Link `https://example.com/?qa_v8_smoke=...` crawl `crawlStatus=success`: screenshot 63,593 B, PDF 90,484 B, full-page archive 38,818 B.
  - Video YouTube `https://www.youtube.com/watch?v=jNQXAC9IVRw` qua `bookmarks.preserveVideo`: video asset 629,172 B (yt-dlp 2026.12.12, format 18); tại thời điểm smoke `crawlStatus:"pending"` (asset video đã lưu thành công).
- Disk VPS sau các test: 150G dùng 129G còn 22G (86%); asset QA đã xoá/không tính vào dữ liệu thật.

## 6. Lưu ý vận hành

- Không bật auto video; nếu disk < 5GB tắt tạm video/archive hoặc giảm max size.
- OCR cache và model cache phải nằm trong volume `/data` để không mất khi rebuild container.
- Provider OpenAI-compatible hiện tại từ chối `image_url.detail`; client đã bỏ field này. Nếu đổi provider cần chạy lại smoke ảnh.

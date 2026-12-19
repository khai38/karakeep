# 12 — Browser E2E & screenshots

## 1. Dev E2E (`packages/e2e_tests/scripts/v7-e2e.mjs`)

Môi trường: dev stack `pnpm dev:worktree` port 3100, users seed `test1@example.com` (admin), `test2@example.com` (member), `test3@example.com` (outsider), `E2E_SKIP_LLM=1`.

Kết quả: **13/13 bước pass** (`/tmp/v7-e2e.log`):

1. guest sees Vietnamese by default and can switch/persist language
2. admin signs in and sees rebranded dashboard
3. quick add defaults to community and private opt-in works
4. member sees community bookmark in feed, private stays hidden
5. member can open community bookmark detail read-only
6. member cannot open admin TopicScanner
7. topic detail shows watch schedule, scan history and related news
8. library list and detail offer visibility filter and JSON export
9. notifications page renders in Vietnamese
10. admin shows quotas, source health, LLM model and cached price fields
11. mobile viewport renders community feed and sign-in
12. dark mode sign-in and community render with brand logo
13. outsider signs in and does not see private bookmark in community

Screenshots dev (14): `docs/v7/screenshots/01-signin-vi-default.png` … `14-community-dark.png`.

## 2. Production E2E (`packages/e2e_tests/scripts/v7-prod-e2e.mjs`)

Môi trường: `https://topic.aisaoviet.com`, image V7 đã deploy, 3 QA users tạm (`qa-v7-*@example.invalid`) seed qua DB với bcrypt credential (không phải user thật), sau khi chạy đã xoá sạch QA users/bookmarks/accounts/sessions/notifications/audit/rate-limit và xoá document QA khỏi Meili (xác nhận 0 hits).

Kết quả: **9/9 bước pass** (`/tmp/v7-prod-e2e.log`):

1. prod guest sees Vietnamese default and can switch/persist language (kèm kiểm metadata OG, manifest, favicon/logo/icon HTTP 200, `/source` 200 chứa link V7, archive HEAD 200 >80MB, `/openapi.json` title + server)
2. prod QA admin signs in and dashboard is rebranded
3. prod quick add defaults to community and private opt-in works (badge "Cộng đồng"/"Riêng tư")
4. prod admin TopicScanner tabs render (Người dùng/Hạn mức, Nguồn/Tình trạng, Bảng giá/Model AI đang dùng, Kiểm duyệt)
5. prod QA member sees community bookmark in feed and private stays hidden (không lộ email, search community hoạt động)
6. prod QA member opens community bookmark read-only and cannot admin
7. prod QA outsider does not see private bookmark
8. prod mobile viewport renders sign-in and community
9. prod dark mode sign-in and community render with brand

Screenshots prod (11): `docs/v7/screenshots/prod-01-*.png` … `prod-11-*.png` (ảnh `prod-06` chụp trước cleanup nên còn hiển thị QA bookmark làm bằng chứng; DB/index đã cleanup).

## 3. Ghi chú

- Lần chạy prod đầu fail do dashboard admin rỗng không có `<h1>` (script chờ heading) — đã sửa selector chờ "Dấu trang mới"; không phải lỗi app.
- Ảnh prod chụp bằng image trước khi sửa nhãn `vv7.0.0` → `v7.0.0`; fix đã build/deploy lại, kiểm tra code + build; không chạy lại prod E2E lần 2 để tránh tạo thêm dữ liệu QA.
- Không có QA data thật nào bị xóa; 4 bookmark / 16 topic / 35 notification hiện tại thuộc user thật (admin) và được giữ nguyên.

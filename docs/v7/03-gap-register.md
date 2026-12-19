# 03 — V7 gap register

Status final (2026-12-19): tất cả mục dưới đây đã xử lý trừ các mục ghi rõ PARTIAL/DEFERRED kèm lý do. Bằng chứng chi tiết ở `04`–`18`.

| ID | Status | Bằng chứng |
|---|---|---|
| I18N-01 | VERIFIED | Default `vi` web + mobile (`06-i18n-report.md`) |
| I18N-02 | VERIFIED | vi 2150 = en 2150, missing 0 |
| I18N-03 | FIXED | chuỗi cứng web/extension đã dịch; lint/typecheck pass |
| I18N-04 | VERIFIED | date dd/mm GMT+7 (`date-format.test.ts`) |
| BRAND-01..04 | VERIFIED | metadata/logo/extension/mobile/OpenAPI/UA (`04`, `05`) |
| BRAND-05 | DOCUMENTED | internal ids giữ nguyên có allowlist |
| AGPL-01 | VERIFIED | archive V7 + `/source` (`13-deploy.md`, `05-brand-rename.md`) |
| V6-OPEN-01..07 | FIXED | `10-bugfix-report.md` |
| V6-OPEN-08 | DECIDED (D-23) | không migrate `archive_images` |
| V6-OPEN-09..10 | VERIFIED | env keys + prod network probe |
| V6-OPEN-11 | DOCUMENTED | log-only upstream Next; không tái hiện 3h gần nhất |
| PROD-01, OPS-01 | VERIFIED | inference tắt; scheduler/backup chạy |
| NEWS-01 | VERIFIED | `07-related-news.md` + tests + E2E |
| NEWS-02 | VERIFIED | CTA prefill NewTopicView, không auto LLM |
| COMM-01..05 | VERIFIED | `09-community-sharing.md` + tests + E2E |
| PARITY-01 | VERIFIED (PARTIAL documented) | `08-parity.md` |


## A. Goal 1 — Vietnamese default (Phase B)

| ID | Gap | Evidence | Plan |
|---|---|---|---|
| I18N-01 | Default locale `en` | `i18n/settings.ts:3`, `userLocalSettings/types.ts:9` | Default `vi` everywhere; preserve explicit user choice; tests |
| I18N-02 | vi missing 24 keys | key diff script | Add missing keys; parity test |
| I18N-03 | Hardcoded English UI/auth/admin | `SignUpForm.tsx:104`, etc. | Replace with i18n/brand; browser scan |
| I18N-04 | V6 date helpers lack GMT+7; bookmark dates English | `components/topics/utils.ts:7,20`, `BookmarkFormattedCreatedAt.tsx` | `timeZone: Asia/Ho_Chi_Minh`, locale-aware dates |

## B. Goal 2 — Rebrand (Phase C)

| ID | Gap | Evidence | Plan |
|---|---|---|---|
| BRAND-01 | Metadata/manifest/PWA Karakeep | `layout.tsx`, `manifest.ts` | Sao Việt Bookmark + new icons/favicon |
| BRAND-02 | Logos are Karakeep SVG | `KarakeepIcon.tsx`, public/icons | Local Sao Việt assets, light/dark, variants |
| BRAND-03 | Extension/mobile/UI i18n strings | manifest, SavePage, locales | Rebrand; default address topic.aisaoviet.com |
| BRAND-04 | API/OpenAPI/UA/headers/logs | open-api, net.ts, inference.ts | Rebrand + regenerate spec + UA/header |
| BRAND-05 | Cookie/storage `hoarder`/`karakeep` | types.ts, extension | Rename with fallback; document retained internals |
| AGPL-01 | Source archive stale after V7 | `public/agpl` | Regenerate from final HEAD + modification notice; `/source` updated; keep LICENSE/copyright |

## C. Goal 3 — V6 open bugs + new production issues (Phase D)

| ID | Issue | Evidence | Plan |
|---|---|---|---|
| V6-OPEN-01 | DNS rebinding TOCTOU | `topics/net.ts:69-118,147` | Pinned undici Agent lookup per hop + tests |
| V6-OPEN-02 | Unknown model bills 0 | `budget.ts:260-263` | Reject before LLM with Vietnamese error; admin UI warning; tests |
| V6-OPEN-03 | Cached tokens full rate | `budget.ts:265-271` | Optional cached price column + UI; default conservative full rate documented; tests |
| V6-OPEN-04 | Prompt injection residual | prompts/summarize | Delimit/instructions, validation tests; document residual |
| V6-OPEN-05 | No per-user rate limit scan/preview | `routers/topics.ts` | Per-user persisted limiter, 429 Vietnamese; tRPC + API path; tests |
| V6-OPEN-06 | Social/Reddit honesty | `sources.ts`, prod env | Real prod network probe; Apify empty → off + admin hint; document |
| V6-OPEN-07 | Lint warnings | web lint 25 warnings; `LibraryDetailView.tsx:401` | Fix V6 a11y + reduce/zero web warnings |
| V6-OPEN-08 | V5 `archive_images` 27 rows | V5 migration docs | Explicit documented decision (retain V5 backup; not migrated) |
| V6-OPEN-09 | Prod env keys | VPS `.env` mode 600 | Verify presence/format without printing; record |
| V6-OPEN-10 | Reddit local sandbox | V6 docs | Re-test on production network |
| V6-OPEN-11 | Next Server Reference log | prod logs 08:38/08:44 | Reproduce/investigate; fix or documented upstream |
| PROD-01 | Inference 400 + Meili not-found errors | prod logs 08:54; bookmark `lnw6…` | Graceful missing-doc + disable/fix inference model + budget gate |
| OPS-01 | Scheduler/backup auto-run evidence | due 09:18Z / cron 20:23Z | Monitor scheduled scan, manual backup + restore drill, cron evidence |

## D. Goal 4 — Desired mechanisms + parity (Phase E)

| ID | Gap | Evidence | Plan |
|---|---|---|---|
| NEWS-01 | Related news expansion | none | `ts_related_items`, service + queue + tRPC + UI section, budget/dedupe/snapshot/save |
| NEWS-02 | Bookmark → topic CTA | none | "Theo dõi chủ đề này" prefill NewTopicView (no auto LLM cost) |
| COMM-01 | Bookmark visibility model | schema has no visibility | Additive migration: bookmarks/ts_saved_sources/ts_topics visibility; backfill private; app default community for new saves |
| COMM-02 | Private opt-in UI on all save surfaces | EditorCard/UploadDropzone/ext/API/mobile | Checkbox "Lưu riêng tư" default off; schema/API default community; extension checkbox |
| COMM-03 | Community feed + unified search + ACL | search userId-only; no feed | Feed page `/dashboard/community`, author name/avatar, filters/search/pagination, save; search includes community; private concealed |
| COMM-04 | Owner toggle/bulk, delete revoke, admin moderation+audit | none | tRPC setVisibility/bulk, confirm UI, reindex, admin hide/unhide/delete, ts_audit_logs |
| COMM-05 | Raw input safety for community topics | `ts_topics.raw_input` | Never expose raw_input in feed; warning UI; decision doc |
| PARITY-01 | V5↔V6 parity audit | `docs/v6-port/parity-checklist.md` | Independent audit; fix important MISSING/BROKEN |

## E. Verification / deploy (Phase F)

- Full typecheck/lint/tests/build; new unit + router + migration tests; real browser E2E (vi default guest, owner/member/admin community/private, search, toggle, moderation, topics related, library, a11y, responsive, vi).
- Independent security/code reviews; production backup before changes; deploy image; smoke + prod E2E with QA cleanup; rollback drill intact; docs `04`–`18`, screenshots; tag `v7.0.0`; memory updated.

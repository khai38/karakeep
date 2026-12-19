# 00 — V7 Phase A audit (2026-12-19)

Scope: read-only reconnaissance before V7 code changes. Repo `/home/khai/dev/karakeep` at branch `feat/topicscanner-v6`, HEAD `a468ce0`, clean. Production VPS `inet-vps-khaidinh`, stack `karakeep-v6` at `/home/khaidinh/sites/hub.aisaoviet.com`. Legacy V5 repo `/home/khai/dev/topic-scanner` was read only, never modified.

## 1. Verified state at session start (2026-12-19 09:06–09:12 UTC)

| Item | Evidence | Status |
|---|---|---|
| V6 web health | `curl http://127.0.0.1:8094/api/health` → `{"status":"ok","message":"Web app is working"}` | VERIFIED |
| Containers | `karakeep-v6-{web,chrome,meilisearch,searxng}-1` up/healthy; V5 4 containers still up, `topic-scanner-worker-1` stopped by cutover design | VERIFIED |
| V6 production data | `ts_scans` 73 (max id 80), `ts_topics` 14, `ts_notifications` 19, `ts_usage` 642 calls / `$0.46999` total, `ts_saved_sources` 4, `bookmarks` 1 | VERIFIED |
| First V6 scheduled scan | earliest due topic 6 `next_scan_at = 2026-12-19T09:18:07.735Z` (not yet due at audit time) | VERIFIED pending |
| Backup cron | `23 3 * * * /home/khaidinh/sites/hub.aisaoviet.com/backup-v6.sh ...` installed; manual backup `karakeep-v6-db-20261219T084647Z.db.gz` 4,003,196 bytes; first scheduled auto-run at 20:23Z awaits | VERIFIED |
| `.env` | 20 keys, mode `600`, no secret values printed | VERIFIED |
| `/source` + AGPL archive | `/source` page present; archive `apps/web/public/agpl/karakeep-v6-source.tar.gz` (gitignored) from V6 | VERIFIED (will be regenerated for V7) |

## 2. Production findings to fix in V7

1. **Inference job errors (new, 08:54Z)** — `[inference][3] Failed to find potentially relevant tags: MeilisearchApiError: Document \`lnw6wf93iqsjundyp94mzmd4\` not found.` followed by `inference job failed: Error: 400 status code (no body)` ×4.
   - Bookmark `lnw6wf93iqsjundyp94mzmd4` exists in production DB: owner admin, link `https://www.facebook.com/watch/?v=2807192696362831`, created 08:54Z, `taggingStatus='failure'`, `embeddingStatus='pending'`, no content/description.
   - Root cause: (a) `getPotentiallyRelevantTags` falls back to `findSimilar` on a bookmark not yet indexed and logs the 404 as an error; (b) inference worker uses default `INFERENCE_TEXT_MODEL` (`gpt-6-luna`) / `INFERENCE_IMAGE_MODEL` (`gpt-4o-mini`) against the V5-compatible deploy endpoint (`OPENAI_BASE_URL`) where only the configured `TOPICSCANNER_LLM_MODEL` (`deepseek-ai/deepseek-v4.1-flash-1214`) is valid, yielding HTTP 400; auto-tagging is also an LLM cost path outside the TopicScanner budget cap.
   - Fix: treat missing vector doc as expected (`debug`/return null), configure/disable Karakeep auto-inference in production (and gate inference LLM behind budget/usage if enabled), fix prompt skip for no-content links, re-test logs clean.
2. **Next `Server Reference ID did not match the expected format. Received "x"/"y"`** — logged once per admin browser probe after `/admin/topics` render (stack `app-page-turbo.runtime.prod.js` → `failed-to-find-server-action`). No server action (`"use server"`) exists in `apps/web`; pages render and smoke passes. Investigate in Phase D (likely Next 16 prefetch/RSC edge; verify and eliminate log noise).
3. **Lint** — `pnpm --filter @karakeep/web lint` EXIT 0 with 25 warnings; only one V6-specific a11y warning (`components/topics/LibraryDetailView.tsx:401`), plus pre-existing `set-state-in-effect`/purity warnings (including shared shell). V7 asks reduce to 0 warnings on touched/V6 files (and ideally workspace web warnings).
4. **Brand assets** — 4 prompt URLs fetched; `saoviet-logo-optimized.webp` 256×118 RGBA OK, `favicon.ico` OK (16/32/48). `https://tinhocsaoviet.com/favicon-32.png` and `.../favicon-180.png` return HTTP 404 HTML; the site homepage declares the real paths under `/wp-content/themes/saoviet-learnhub-original/assets/images/` and those return valid 32×32 / 180×180 PNGs. Use the real site-declared assets and document the 404 discrepancy.

## 3. Architecture facts relevant to V7

- **i18n**: `apps/web/lib/i18n/settings.ts:3` `fallbackLng = "en"`; `userLocalSettings/types.ts` defaults `lang` to `"en"`; server `getUserLocalSettings()` reads cookie `hoarder-user-local-settings`. Locale dirs include `vi`; en 1749 keys vs vi 1726 (24 missing plural `_one` keys, 1 extra `topics.title_en`). V6 UI components are largely translated; brand strings hardcoded in metadata/manifest/auth pages/components; generic dates use browser locale and `date-fns` English format in bookmarks.
- **Bookmark model**: `bookmarks` table has no visibility column; reads are scoped by `userId` (`Bookmark.loadMulti`) or owner/list access (`BareBookmark.isAllowedToAccessBookmark`). Lists have `public` + `rssToken` (explicit sharing). Search: tRPC `searchBookmarks` → `getSearchClient()` Meilisearch plugin, filter `userId = X`; vector store also filters `userId`. `createBookmark` writes via `packages/trpc/routers/bookmarks.ts`, shared request schema `zNewBookmarkRequestSchema`; save surfaces: web `EditorCard`/`UploadDropzone`, extension `SavePage`/background, mobile, REST `POST /api/v1/bookmarks`, tRPC. `/api/v1` mounts REST routes + `/api/trpc`.
- **TopicScanner**: 26 `ts_*` tables + FTS5; shared-server services under `packages/shared-server/src/topics/`; tRPC routers `topics`, `library`, `notifications`, `topicAdmin`; workers `topicWorker.ts` (`TopicScanWorker`, `TopicFormatWorker`, `TopicSchedulerWorker`) in `apps/workers`. Watch scheduler runs each minute; snapshots immutable; budget helper `requireBudgetSync` and `modelCostSync` in `budget.ts`. `modelCostSync` currently returns `0` for unknown model (V6-OPEN-02) and bills cached tokens at full input rate (V6-OPEN-03). `safeFetchText` validates DNS then calls global fetch (TOCTOU, V6-OPEN-01). Topic preview/scan have no per-user short-window rate limit (V6-OPEN-05); quotas exist per day/watched.
- **V5 parity**: V6 `docs/v6-port/parity-checklist.md` reports most items PASS with documented gaps (archive_images not migrated, KV/sharing decisions). Phase E agent audit validates actual code before claiming parity.

## 4. Classification legend

VERIFIED = observed command/file; INFERRED = reasoned from code; UNKNOWN = needs runtime check; PROPOSED = V7 change.

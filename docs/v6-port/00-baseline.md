# 00 — Baseline (pre-V6 state)

Date: 2026-12-19 (Asia/Ho_Chi_Minh). Base repo: `/home/khai/dev/karakeep`, branch `feat/topicscanner-v6`, based on commit `27bf814` (`fix(workers): render PDF screenshots with pdftoppm and check crawled file types (#3555)`). Legacy V5 repo `/home/khai/dev/topic-scanner` left clean at `v5.0.1-prod` / `a95919f` (read-only reference only).

## 1. Existing Karakeep architecture (VERIFIED from repo)

| Area | Baseline |
|---|---|
| Monorepo | pnpm 11.28.9 workspaces + Turborepo (`apps/*`, `packages/*`, `tools/*`), oxlint/oxfmt, Vitest 4, Node 26 local toolchain |
| Web | Next.js 16.5.1, React 19.3.0, Tailwind/shadcn UI, i18next (`apps/web/lib/i18n/locales/*/translation.json`), better-auth 1.7.30 |
| API | tRPC routers mounted in `packages/trpc/routers/_app.ts`; Karakeep REST API package (`apps/api`) + SDK (`packages/sdk`) exist for bookmark domain |
| DB | SQLite via better-sqlite3 `^13.0.3`, drizzle-orm `^0.45.4`, drizzle-kit `^0.31.10`; migrations `packages/db/drizzle/0000…0098`; schema in `packages/db/schema.ts` |
| Search | Meilisearch `v1.55.0` (`docker/docker-compose.yml`) for Karakeep bookmarks |
| Workers/queues | `apps/workers` (liteque queues in `packages/shared-server/src/queues.ts`), scheduled maintenance, browser crawling via Chrome container (`BROWSER_WEB_URL`) |
| Stack | `docker/docker-compose.yml`: `web` (Karakeep image), `chrome` (`karakeep-chrome`), `meilisearch`; volumes `data`, `meilisearch`. Dev stack script `pnpm dev:worktree` (`scripts/dev-worktree.sh`, port 3100, seed users test1@example.com admin / test2@example.com / test3@example.com, password `test1234`) |
| Auth | better-auth email/password; admin role in `user.role`; signup is closed in deployment config (admin creates members) |
| User settings | Local cookie `hoarder-user-local-settings` (language, layout, etc.); default UI language `en` from Karakeep |

## 2. Existing product capabilities kept intact

Bookmarks/notes/lists/tags/highlights/archive/RSS feeds/import-export/backups/API keys/sharing/admin users & jobs/settings, Meilisearch bookmark search, browser extension, mobile/CLI/SDK packages. V6 adds the TopicScanner domain alongside them in the same app, login, SQLite DB and Docker stack; it does not replace Karakeep bookmark features.

## 3. Legacy V5 TopicScanner baseline (read-only facts)

- Stack: FastAPI/Python backend + web frontend + Postgres + SearXNG; live at `topic.aisaoviet.com` (stack dir on VPS `/home/khaidinh/sites/topic.aisaoviet.com`, container `topic-scanner-postgres-1`).
- Business logic ported natively to TypeScript: topics create/preview/scan; multi-source ingestion (Google News RSS + native batchexecute URL decoder, SearXNG, Reddit, Medium, YouTube/yt-dlp equivalent search+channels, social via SearXNG and paid Apify); blocklist; Vietnamese 4-format summaries (`key_points`, `timeline`, `viewpoints`, `article`) with `[n]` citations, claim verification, "Dư luận" honesty rules; immutable evidence snapshots (`ts_document_snapshots`), saved-source library with notes/highlights, export MD/JSON; watch/scheduler/notifications/read state; Vietnamese FTS5 search with/without diacritics; sharing ACL (sharee read-only, copy topic, raw-input visibility warning, 404 concealment); single monthly USD budget cap with 429 gating on every paid path, 70/90/100% alerts, usage ledger, admin-only raise; admin for users/roles, sources/models/prices, blocklist, channels, budget, usage, health, append-only audit, allowlisted analytics; Vietnamese paper-trail; WCAG 2.2 AA.
- V5 production counts at export `2026-12-19T08:17:05Z` (`tools/v5-migration/export-v5.sh inet-vps-khaidinh`, mode 600, outside repo): users 1, topics 14, topic_shares 0, topic_views 14, documents 398, document_snapshots 340, topic_documents 279, topic_seen_urls 1724, scans 72, scan_documents 279, summaries 172, extractions 388, extraction_attempts 4, usage 641, app_settings 1 (`monthly_budget_usd` 100.0), source_configs 0, domain_blocks 0, youtube_channels 0, user_quotas 0, input_archives 13, saved_sources 4, annotations 0, notifications 18, audit_logs 22, analytics_events 179.
- V5 production facts are live-changing (scheduler still scans watch topics), so migration parity must compare against a point-in-time export taken with writes paused/read-only during cutover window.

## 4. Baseline verification / known failures before V6 changes

- `pnpm --filter @karakeep/plugins test`: requires a Docker compose Restate service not running in this environment (pre-existing).
- `apps/web/lib/date-format.test.ts`: timezone-dependent failure in local environment (pre-existing; not touched by V6).
- `@karakeep/e2e_tests` Vitest suite starts its own Docker compose stack (`packages/e2e_tests/setup/startContainers.ts`, aimock + meili) — not run wholesale in this session; V6 browser E2E is run via `packages/e2e_tests/scripts/v6-topics-e2e.mjs` (see `08-e2e.md`).

## 5. Constraints applied

- One app, one login, one Karakeep UI, one SQLite DB, one Docker stack; no Python runtime in V6.
- Strict safety rules: no mocks in production paths, no skipped/deleted valid tests, no swallowed exceptions, no fake data/metrics/agent models, bounded real LLM calls with cost recorded, no new paid providers, no secrets in repo/UI/logs/docs/screenshots, no public exposure beyond project domain, backups before schema/data changes, no legacy repo edits, never push without user permission.
- Local test LLM provider: OpenAI-compatible endpoint configured in local env, model `deepseek-ai/deepseek-v4.1-flash-1214` (cost per admin price row 0.10/0.35 USD per 1M input/output tokens; reasoning_effort none for local calls).

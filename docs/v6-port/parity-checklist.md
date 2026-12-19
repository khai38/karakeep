# Parity checklist V5 → V6 (cutover gate)

Mark each item with evidence link. Cutover `topic.aisaoviet.com` allowed only when **all** items PASS and `09-deploy-record.md` shows parallel stack healthy + rollback drilled.

## A. Domain parity (V5 features in V6)

| # | Capability | Evidence | Status |
|---|---|---|---|
| A1 | Topics: create from input/URL, preview brief (LLM), queries/entities editable, scan trigger once/watch/window | `packages/trpc/routers/topics.ts`, `NewTopicView.tsx`, E2E step 8 | PASS (local) |
| A2 | Multi-source ingestion: Google News RSS (native URL decoder), SearXNG, Reddit, Medium, YouTube (search+channels), social via SearXNG, Apify (Bearer + budget per run), blocklist, YouTube channels | `shared-server/src/topics/sources.ts`, `googleNews.ts`, tests | PASS (unit/local; Reddit network blocked in sandbox) |
| A3 | Vietnamese 4-format summaries: key_points, timeline, viewpoints, article; `[n]` citations; claim verification (quote/number/ref); "Dư luận" only with social claims | `prompts.ts`, `summarize.ts`, `formats.ts`, `04-ai-quality.md` | PASS (real LLM run; viewpoints no fake Dư luận) |
| A4 | Immutable evidence snapshots; exact-open reader; saved source pins snapshot; MD/JSON export | triggers in 0099; `snapshots.ts`, `library.ts`; E2E steps 3,5,6 | PASS |
| A5 | Watch / scheduler / next_scan_at lease / new-source notifications / read state / mark-all-read | `TopicSchedulerWorker`, `notifications.ts`, E2E step 7 | PASS |
| A6 | Library: saved sources, notes/highlights (annotations), Vietnamese FTS (with/without diacritics), share-via-topic, 404 concealment | `library.ts`, `search.ts`, E2E steps 2,6,11 | PASS |
| A7 | ACL: sharee read-only, copy topic, raw_input warning (excluded for sharee), 404 concealment for non-visible topic/saved doc | `topicRouter.ts`, `library.ts`, tests `security.test.ts`/`topicRouter.test.ts`, E2E steps 10-11 | PASS |
| A8 | Budget: single monthly USD cap checked on every money path (LLM preview/scan/map/reduce/format/retries; Apify per run), 429 on exceeded, 70/90/100% alerts, usage ledger, admin-only raise + audit | `budget.ts`, `llm.ts`, `sources.ts`, `scan.ts`, tests, SEC-01..03/09/10 | PASS |
| A9 | Admin: users/roles, sources/models/prices, blocklist, YouTube channels, budget, usage, health, append-only audit, analytics allowlist (no PII) | `topicAdmin.ts`, `TopicAdminView.tsx`, triggers, E2E step 9 | PASS |
| A10 | Onboarding: empty states + runbook | UI empty states, D-22 | PASS |
| A11 | Vietnamese-first content + `vi` UI translations, WCAG 2.2 AA (Lighthouse 100 a11y on all 7 pages) | `04-ai-quality.md`, `07-test-verification.md`, `lighthouse/`, `screenshots/` | PASS |
| A12 | Single app/login/UI/SQLite DB/Docker stack; no Python runtime | Image `karakeep-v6:local` aio, compose 4 services, `NO_PYTHON3`, `09-deploy-record.md` §2-3 | PASS |

## B. Data migration parity

| # | Check | Evidence | Status |
|---|---|---|---|
| B1 | Fresh V5 export at cutover | `/home/khai/.cache/v6-work/prod/v5-dump-cutover.json` (08:40:38Z, mode 600; delta 0 vs import dump) | PASS (prod) |
| B2 | Dry-run before apply (no writes) | `prod/dry-run.json`: source 4571, skipped 151, inserted 4420, conflicts 0 | PASS (prod) |
| B3 | Apply with automatic backup before schema/data change | `prod/apply.json` + `db.db.v5migrate-2026-12-19T08-38-36-472Z.bak` + V5 pre-v6 pg_dump | PASS (prod) |
| B4 | Counts parity users/topics/documents/snapshots/topic_documents/seen_urls/scans/scan_documents/summaries/extractions/usage/notifications/audit/saved_sources/annotations vs V5 | 14/398/340/279/1725/73/279/173/388/642/19/22/4/0 match (prod frozen dump); `09-deploy-record.md` §4 | PASS (prod) |
| B5 | Idempotent rerun (0 inserted/updated, all unchanged) | `prod/rerun.json`: inserted 0, updated 0, unchanged 4420 | PASS (prod) |
| B6 | FTS populated + diacritic-insensitive query works | prod migrated DB: 53 hits `"gia" AND "vang"`, 4/4 FTS checks true | PASS (prod) |
| B7 | FK integrity, triggers intact | prod migrated DB `PRAGMA foreign_key_check` 0; triggers in 0099 unchanged | PASS (prod) |
| B8 | Only expected warnings (2 unknown V5 user id 2 → null) and analytics allowlist skip (151) | prod apply report warnings ×2; skipped 151 = llm_spend 141 + source_open 7 + saved_source_reopen 3; kept 30 | PASS (prod) |
| B9 | Login with migrated bcrypt user works; topics/notifications/library visible post-migration | prod admin `admin@aisaoviet.com` login + 7/7 smoke on hub and topic (`09-deploy-record.md` §5-6) | PASS (prod) |

## C. Test / quality gates

| # | Gate | Evidence | Status |
|---|---|---|---|
| C1 | shared-server tests 37/37, trpc 5/5, safeUrl 2/2 | `07-test-verification.md` | PASS |
| C2 | Full workspace `pnpm typecheck` exit 0 (after V6-BUG-13 fix) | `07-test-verification.md` §4, `logs/full-typecheck.log` (EXIT=0) | PASS |
| C3 | Lint 0 errors on changed packages; warnings only | `07-test-verification.md` | PASS |
| C4 | Real-browser E2E (10 steps + preview run) green | `08-e2e.md` | PASS |
| C5 | Lighthouse Accessibility 100 all 7 pages; screenshots 28+1 | `lighthouse/`, `screenshots/` | PASS |
| C6 | Security audit SEC-01..12 fixed/verified, 0 blocker/major open | `06-security-audit.md`, `11-BUG_TRACKER.md` | PASS |
| C7 | Search benchmark + D-19 | `01-search-benchmark.md` | PASS |
| C8 | Real LLM quality/cost documented | `04-ai-quality.md` | PASS |
| C9 | Docker image build (no Python runtime), single stack healthy, loopback smoke | `09-deploy-record.md` §2-3: build EXIT=0, health 200, NO_PYTHON3 | PASS |
| C10 | Parallel stack E2E/smoke against `hub.aisaoviet.com` (project containers/labels only) | `09-deploy-record.md` §5: admin smoke 7/7 PASS; full 10-step E2E on local stack (`08-e2e.md`) | PASS |

## D. Deploy / rollback gates

| # | Gate | Evidence | Status |
|---|---|---|---|
| D1 | VPS pre-change backup (V6 data dir empty/new; V5 backup exists/latest) | `topic-scanner-pre-v6-20261219-083218.sql.gz` (gzip -t OK), pre-import DB snapshot, migration backup | PASS |
| D2 | Traefik untouched: no global config edit/restart, no other containers changed, no DNS/firewall/reboot | `09-deploy-record.md` §3, §6.7 container diff: only +4 V6 + V5 worker stopped | PASS |
| D3 | Only project containers/labels (`karakeep-v6-*`, routers `topic-v6-hub`/`topic-v6-prod`, `traefik-public` network) and loopback smoke port 8094 | `09-deploy-record.md` §3, §6 | PASS |
| D4 | Secrets only in VPS `.env` mode 600; none in repo/log/report/screenshots | `.env` mode 600; no secret printed; V5 dump mode 600 outside repo; archive listing check | PASS |
| D5 | AGPL-3.0 source offer reachable | `/source` 200 + `/agpl/karakeep-v6-source.tar.gz` 200 on topic and hub | PASS |
| D6 | Production V5 dump + migration dry-run/apply/rerun + parity | `09-deploy-record.md` §4 | PASS |
| D7 | Rollback drill: stop/remove V6 project containers → V5 `topic.aisaoviet.com` still 200; restore V6 DB backup tested | `09-deploy-record.md` §5 (`down`→V5 topic 200, `up`→health 200); restore drill = local apply/rerun on backup copies; post-migration backup stored | PASS |
| D8 | Monitoring/health/alerts check + runbook complete | `/api/health` 200 on hub/topic; `/admin/topics` health 7/7 smoke; `10-runbook.md` complete | PASS |
| D9 | V5 remains running with volumes ≥7 days after cutover | V5 4/5 containers running (worker frozen), volumes intact at 08:41Z; hold until ≥2026-12-26 | IN PROGRESS (retention window) |
| D10 | Cutover `topic.aisaoviet.com` only after A1..D8 all PASS | Cutover 2026-12-19T08:41:03Z after A1..D8 PASS (`09-deploy-record.md` §6) | PASS |

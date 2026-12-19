# 02 — Domain map (V5 features → V6 native implementation)

All V6 code is TypeScript inside the Karakeep monorepo. Entry points: `packages/shared-server/src/topics/index.ts`, `packages/trpc/routers/{topics,library,notifications,topicAdmin}.ts`, `apps/workers/workers/topicWorker.ts`, UI under `apps/web/components/topics/` and `apps/web/app/{dashboard/topics,dashboard/library,dashboard/notifications,admin/topics}/`.

## 1. Data model (26 `ts_*` tables, migration 0099)

| Table | Purpose |
|---|---|
| `ts_topics` | Topic: owner, title, mode (`once`/`watch`), status, time window, queries, brief JSON, `raw_input`, `search_norm`, `next_scan_at`, watch expiry |
| `ts_topic_shares` | ACL grant topic_id → user_id |
| `ts_topic_views` | Per-user last seen / new count state |
| `ts_documents` | Canonical URL, source, domain, title, extracted text, author, dates, content hash, `search_norm` |
| `ts_document_snapshots` | Immutable evidence snapshot versions (UPDATE/DELETE blocked by SQLite triggers) |
| `ts_topic_documents` | Topic↔document link with `ref_no` (citation number) |
| `ts_topic_seen_urls` | Dedupe memory per topic URL |
| `ts_scans` | Scan runs: trigger (`manual`/`schedule`/`broaden`), status, counts JSON, error |
| `ts_scan_documents` | Documents selected by a scan + snapshot id |
| `ts_summaries` | Format output (`key_points`, `timeline`, `viewpoints`, `article`) + model + search_norm |
| `ts_extractions` | Claim extraction cache per document/content hash |
| `ts_extraction_attempts` | Retry/attempt bookkeeping |
| `ts_usage` | Money ledger (kind `llm`/`source`, provider, model, step, tokens, cached tokens, cost_usd, user/topic/scan) |
| `ts_model_prices` / `ts_source_prices` | Admin price rows (USD / 1M tokens; USD / unit) |
| `ts_app_settings` | Overrides: `monthly_budget_usd`, `llm_model`, `budget_alert_state`, etc. |
| `ts_source_configs` | Per-source enable/disable |
| `ts_domain_blocks` | Blocklist domains (exact + subdomain match) |
| `ts_youtube_channels` | Admin-managed YouTube channels |
| `ts_user_quotas` | Per-user quotas |
| `ts_input_archives` | Archived raw input (URL fetch text/errors) with topic + position |
| `ts_saved_sources` | Library saved source: owner, document/snapshot, note, `visibility` (`private`/`shared_via_topic`), `shared_topic_id`, soft delete |
| `ts_annotations` | Notes/highlights on saved sources (body, quote, char offsets) |
| `ts_notifications` | Per-user notifications with dedupe key/read state |
| `ts_audit_logs` | Append-only admin audit (UPDATE/DELETE blocked by triggers) |
| `ts_analytics_events` | Allowlisted events/props only (no PII) |

FTS5 external-content virtual tables (Vietnamese `search_norm`, `unicode61 remove_diacritics 2`): `ts_documents_fts`, `ts_topics_fts`, `ts_summaries_fts`, `ts_annotations_fts`, maintained by triggers.

## 2. Service modules (`packages/shared-server/src/topics/`)

| Module | Responsibility |
|---|---|
| `text.ts` | Vietnamese normalization (old/new tone placement), `searchNorm` (case/diacritic-insensitive, `đ→d`), canonical URL, HTML extraction, date parsing, number extraction/verification |
| `prompts.ts` | V3 prompt builders ported verbatim: understand/preview, broaden, score, map, reduce, format (timeline/viewpoints/article) |
| `llm.ts` | OpenAI-compatible JSON chat client, retry with doubled max_tokens, budget check before every attempt, usage recording; Ollama via OpenAI-compatible base URL |
| `budget.ts` | Monthly USD cap (Asia/Ho_Chi_Minh month), DB override over env, `requireBudgetSync`, 70/90/100% alert state, default V5 model price fallback, `modelCostSync`, `budgetStatusSync`, `BUDGET_EXHAUSTED` |
| `sources.ts` | Google News RSS (+ `googleNews.ts` native URL decoder), SearXNG, Reddit, Medium, YouTube channels/search, social SearXNG, paid Apify (Bearer header auth, per-run budget gate + usage) |
| `scan.ts` | `runScan`: queries → bulk candidate fetch → score (batched LLM) → optional broaden → blocklist filter → select → fetch article page (SSRF+blocklist) → snapshot → map claims → store refs/claims → reduce → verify bullets → insert summaries → notifications/usage |
| `summarize.ts` | Claim validation, reduce prompt assembly, verification (`missing_ref`, `unknown_ref`, `number_mismatch`, `number_words`), labels (`unverified`, `opinion`, `number_mismatch`), honest "Dư luận" handling |
| `formats.ts` | `generateFormat` for timeline/viewpoints/article with verification and labels; used by format queue |
| `topics.ts` | `previewTopic`, `createTopic`, `listTopics`, `getTopic`, `updateTopic`, `deleteTopic`, `copyTopic`, `exportTopic` (MD/JSON), `listShares`, `setShares`, `visibleTopicIds`, raw-input redaction for sharees |
| `documents.ts` / `snapshots.ts` | Article fetch/extraction and immutable snapshot writes/reads |
| `net.ts` | URL scheme + DNS + private IP checks, per-redirect-hop SSRF/blocklist validation (`safeFetchText`) |
| `quota.ts` | Per-user topic/scan quotas from env/settings |
| `library.ts` | Saved sources (V5 visibility semantics: owner-only list; shared-via-topic visibility requires topic owner match + share + doc linked), annotations (owner only), snapshot read ACL, export data |
| `search.ts` | Vietnamese FTS5 search over topics/documents/summaries/annotations with visibility filtering |
| `notifications.ts` | Create/dedupe/list/unread/mark-read |
| `audit.ts` + `analyticsAllowlist.ts` | Audit log writer, allowlisted analytics sanitizer (14 events, 10 prop keys) |
| `settings.ts` | Typed `ts_app_settings` get/set helpers |

## 3. Queues and workers

- liteque queues: `topic_scan_queue`, `topic_format_queue` (`packages/shared-server/src/queues.ts`, registered in `packages/shared-server/src/eventLogTypes.ts`).
- `TopicScanWorker` (concurrency 2, timeout 900s) runs `runScan(scanId)`.
- `TopicFormatWorker` (concurrency 1, timeout 300s) runs `generateFormat` and skips NOT_FOUND/BAD_STATE with warning.
- `TopicSchedulerWorker` (`node-cron` every minute): picks active topics with `next_scan_at <= now`, inserts scheduled scan atomically, pushes `next_scan_at` +15m as safety lease. Registered in `apps/workers/index.ts` as worker group key `topics`; `start()`/`stop()` lifecycle wired.

## 4. tRPC surface (`packages/trpc/routers/_app.ts`)

- **topics**: `preview`, `list`, `get`, `markSeen`, `create`, `update`, `delete`, `scan`, `format`, `scanSummary`, `shares`, `setShares`, `copy`, `export`, `search`, `shareableUsers`, `snapshot`, `latestSummaries`.
- **library**: `listSaved`, `getSaved`, `createSaved`, `updateSaved`, `deleteSaved`, `createAnnotation`, `updateAnnotation`, `deleteAnnotation`.
- **notifications**: `list`, `unreadCount`, `markRead`, `markAllRead`.
- **topicAdmin** (admin-only `adminSystem`/`adminUsers` procedures): `overview`, `users`, `setUserRole` (last-admin protection), `budget`, `setBudget`, `alertState`, `modelPrices`, `setModelPrice`, `deleteModelPrice`, `sourcePrices`, `setSourcePrice`, `sourceConfigs`, `setSourceConfig`, `blocklist`, `addBlock`, `removeBlock`, `channels`, `addChannel`, `removeChannel`, `usage`, `auditLogs`, `analyticsSummary`, `health`.
- Errors: shared-server domain errors map to `NOT_FOUND` / `FORBIDDEN` / `BAD_REQUEST` / `CONFLICT`; `BudgetExhaustedError` maps to `TOO_MANY_REQUESTS` (HTTP 429). Outsider access to private topics/saved sources returns NOT_FOUND (concealment).

## 5. UI routes/components (`apps/web`)

- `/dashboard/topics` (`TopicsList.tsx`): topic cards, Vietnamese search form, unread notifications button, library/new links, empty-state onboarding checklist.
- `/dashboard/topics/new` (`NewTopicView.tsx`): raw input or URL → real LLM preview → editable brief/entities/queries/exclude terms, mode/watch frequency/watch days/time window → create.
- `/dashboard/topics/[id]` (`TopicDetailView.tsx`): status/scan controls/stop-start/share/copy/export dropdown/delete, key points with clickable `[n]` citations opening source-snapshot reader dialog, formats (timeline/viewpoints/article), documents list with snapshot reader + save-source, queries editor, raw input details, input archives, share dialog (id/name only).
- `/dashboard/library` (`LibraryList.tsx`) and `/dashboard/library/[id]` (`LibraryDetailView.tsx`): saved source list/detail, note edit, snapshot viewer with text selection → highlight, notes/highlights list with edit/delete, Markdown export, read-only banner for shared-via-topic non-owner.
- `/dashboard/notifications` (`NotificationsView.tsx`): list, unread filter, mark read/all read, open topic.
- `/admin/topics` (`TopicAdminView.tsx`): tabbed Overview health/cards, Budget, Users roles, Sources toggles, Prices (model/source), Usage tables, Blocklist, Channels, Audit, Analytics.
- Navigation: sidebar entries Topics/Library/Notifications (`apps/web/app/dashboard/layout.tsx`), admin nav entry (`apps/web/components/admin/adminNav.tsx`); admin layout already restricts role `admin`.
- i18n: full `topics`, `library`, `notifications`, `topicAdmin` strings in `en` and `vi` translation files; Vietnamese-first content (summaries/prompts/errors Vietnamese); UI locale follows Karakeep local settings (choose Tiếng Việt in settings; `vi` keys verified by screenshot `topic-detail-1280-light-vi.png`). Default Karakeep locale remains `en` (not changed globally to avoid altering existing Karakeep behaviour/tests) — see D-24.

## 6. V5 parity notes / gaps

- V5 FastAPI/Python backend and Postgres are not carried over; all domain logic now runs in Node/TS on SQLite.
- V5 archive images (`archive_images`, 27 rows) are not migrated (V5 schema parity file lists them as out of V6 scope; text input archives are migrated).
- REST endpoints: V6 exposes tRPC (used by the UI) rather than porting V5's Python REST routes; Karakeep's existing REST API (`apps/api`) remains for bookmark domain only. Documented as decision D-21 in `12-DECISIONS.md`.
- Onboarding = empty-state checklist + docs/runbook; no separate first-login wizard (D-22).
- WCAG: all 7 V6 pages scored 100 Lighthouse accessibility (see `07-test-verification.md`); fixed shared shell issues in the process (heading order, viewport zoom, popover ARIA, sidebar list semantics, target size).

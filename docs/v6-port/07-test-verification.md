# 07 — Test verification

Date: 2026-12-19. All commands with Node 26 PATH:
```bash
export PATH=/home/khai/.local/opt/node-v26.15.1-linux-x64/bin:$PATH
cd /home/khai/dev/karakeep
```

## 1. Automated tests run

| Suite | Command | Result |
|---|---|---|
| shared-server topics tests | `pnpm --filter @karakeep/shared-server test --run` | **37/37 passed**, 5 files = 3 V6 topics test files (`src/topics/__tests__/{core,pipeline,security}.test.ts`, 27 tests incl. Apify billing + SSRF/ACL/budget) + 2 pre-existing shared-server files |
| tRPC topic router tests | `pnpm --filter @karakeep/trpc exec vitest --run routers/topicRouter.test.ts` | **5/5 passed** (admin guard, budget 429, ACL concealment/sharee readonly, shareable users no email/self) |
| Web safe URL tests | `pnpm --filter @karakeep/web exec vitest --run lib/safeUrl.test.ts` | **2/2 passed** |
| shared-server lint | `pnpm --filter @karakeep/shared-server lint` | **0 errors** (3 pre-existing style warnings: googleNews `new Array`, topics spread fallback ×2) |
| trpc lint | `pnpm --filter @karakeep/trpc lint` | **0 errors** |
| v5-migration lint | `pnpm --filter @karakeep/v5-migration lint` | **0 errors** |
| web lint | `pnpm --filter @karakeep/web lint` | warnings only (pre-existing shell warnings + 2 new `set-state-in-effect`/click-handler warnings in shared/topic components; no errors) |
| v5 migration typecheck/lint | `pnpm --filter @karakeep/v5-migration typecheck` | passed |
| Full workspace typecheck | `pnpm typecheck` | see §4 (run status recorded there) |
| Full workspace lint | `pnpm lint` | see §4 |

Known baseline failures (pre-existing, not introduced by V6): `@karakeep/plugins` test requires Docker Restate service; `apps/web/lib/date-format.test.ts` timezone-dependent. The existing `@karakeep/e2e_tests` Vitest docker-compose suite was not run wholesale (starts its own Docker stack with aimock/meili); V6 browser E2E run separately (see `08-e2e.md`).

## 2. Accessibility (WCAG 2.2 AA evidence)

Lighthouse snapshot audits (desktop) on real dev stack via Chrome DevTools, reports saved in `docs/v6-port/lighthouse/lighthouse-*.snapshot.{json,html}`:

| Page | Accessibility | Best Practices | SEO | Agentic Browsing |
|---|---:|---:|---:|---:|
| `/dashboard/topics` | 100 | 100 | 100 | 100 |
| `/dashboard/topics/1` | 100 | 100 | 100 | 100 |
| `/dashboard/topics/new` | 100 | 100 | 100 | 100 |
| `/dashboard/library` | 100 | 100 | 100 | 100 |
| `/dashboard/library/1` | 100 | 100 | 100 | 100 |
| `/dashboard/notifications` | 100 | 100 | 100 | 100 |
| `/admin/topics` | 100 | 100 | 100 | 100 |

Fixes made during audit:
- V6 components: `CardHeading` h2 for card titles (heading order); accessible name includes unread count on notifications button; `aria-label` for export dropdown; `safeHttpUrl` href sanitization; citation spacing polish.
- Shared shell: viewport meta allows zoom (removed `maximumScale:1`, `userScalable:false`); logo link aria-label; sidebar lists switched to valid div structure with `SidebarItem as` prop; Radix popover search trigger changed to `PopoverAnchor` + `forceMount` hidden content to fix `aria-controls`/`aria-expanded` and keep listbox in DOM; collapsible chevron 24×24 target; list "More options" label includes count.

Screenshots: 28 PNGs in `docs/v6-port/screenshots/` covering 7 pages × viewports 1280×900 and 375×812 × light/dark, plus `topic-detail-1280-light-vi.png` showing Vietnamese UI locale. Verified visually: no overflow clipping on desktop, cards/readable contrast, light/dark theming, mobile stacked layout. Minor note: headless Chromium shows horizontal scrollbar on mobile nav because 9+ nav icons scroll (intentional `overflow-x-auto`; touch devices use overlay scrollbars).

## 3. Functional verification already exercised (beyond unit tests)

- Dev stack real scan (scan 4 and scheduled 6-10) with real LLM: counts, summaries, formats, usage ledger — `04-ai-quality.md`.
- Dev API flows: exports MD/JSON, getSaved, notifications unread, sharing ACL, 404 concealment, copy topic, saved from shared topic, snapshot access owner/shared/404, admin 403 non-admin, search with/without diacritics.
- Migration fresh run dry-run/apply/rerun + FTS/FK/backup — `05-migration.md`.
- Search benchmark FTS5 vs Meilisearch — `01-search-benchmark.md`.
- Security audit tests — `06-security-audit.md`.

## 4. Full workspace gate results

- `pnpm typecheck` (all packages): **PASS** — `EXIT=0`, 23 tasks (`23 total`, cached 10) after fixing V6-BUG-13 (`.at(-1)` in browser-extension TS lib and unused `db` param). Log copy: `docs/v6-port/logs/full-typecheck.log`.
- `pnpm lint` (turbo pre-commit preflight): 0 errors across packages; only warnings (pre-existing Karakeep shell warnings + new `LibraryDetailView.tsx` static click handler + `set-state-in-effect` warnings listed in `11-BUG_TRACKER.md`). Web log: `docs/v6-port/logs/web-lint.log`.
- `pnpm build`: image build compiles web and workers (`09-deploy-record.md`).

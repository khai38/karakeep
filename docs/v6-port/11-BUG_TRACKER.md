# 11 — Bug tracker (V6 port)

Status values: FIXED (verified by test/command), OPEN, RESIDUAL (documented risk), PRE-EXISTING (baseline issue outside V6 scope).

## Fixed during port

| ID | Severity | Area | Finding | Evidence / fix |
|---|---|---|---|---|
| V6-BUG-01 | High | Budget | LLM retry loop reused pre-check budget result (could exceed cap on retry). | SEC-01; `requireBudgetSync` before every attempt (`llm.ts`); test `security.test.ts` "re-checks the cap before every LLM retry attempt". FIXED |
| V6-BUG-02 | High | Budget | `previewTopic` could call LLM before any budget check. | SEC-02; preview goes through `callLlmJson` gated; tests `security.test.ts:113`, `topicRouter.test.ts:99` (429, no scan row). FIXED |
| V6-BUG-03 | High | Budget/Apify | Apify token in query string; Apify paid runs not budget-gated/attributed per scan. | SEC-03; `Authorization: Bearer` header, per-query gate, usage row with userId/topicId/scanId (`sources.ts`, `scan.ts`); tests `security.test.ts:135`, `pipeline.test.ts:171`. FIXED |
| V6-BUG-04 | High | SSRF/blocklist | Blocklist not enforced on article fetches; redirects could hop to blocked/private hosts. | SEC-04; `safeFetchText` validates every redirect hop + blocklist; tests `security.test.ts:189,219,169`, `pipeline.test.ts:313`. FIXED |
| V6-BUG-05 | Medium | ACL | Saved-source visibility over-permissive (owner could see sharee's saved row). | SEC-05; restored V5 `visibleSavedCondition` + `ownerId`; tests `security.test.ts:260`, `pipeline.test.ts:252`. FIXED |
| V6-BUG-06 | Medium | Privacy | Share picker/shares exposed user emails. | SEC-06; `shareableUsers` returns `{id,name}` only; tests `topicRouter.test.ts:92`, `security.test.ts:247`. FIXED |
| V6-BUG-07 | Medium | XSS | Dynamic hrefs not scheme-validated (`javascript:`/`data:` possible). | SEC-07; `apps/web/lib/safeUrl.ts` (`http:`/`https:` only) applied in 4 components; `safeUrl.test.ts` 2/2. FIXED |
| V6-BUG-08 | Medium | Privacy | Analytics accepted arbitrary events/props (PII risk). | SEC-08; `analyticsAllowlist.ts` 14 events / 9 prop keys; test `security.test.ts:56`. FIXED |
| V6-BUG-09 | Medium | Budget | Unknown model with no price row billed at 0 (cap bypass). | SEC-09; `DEFAULT_MODEL_PRICES` fallback; test `security.test.ts:126`. FIXED |
| V6-BUG-10 | Medium | Admin | `setBudget` did not await async `setSetting` (race/null readback). | SEC-10; await added `topicAdmin.ts:86`; test `topicRouter.test.ts:42`. FIXED |
| V6-BUG-11 | Medium | Admin | Last-admin lockout / non-admin access coverage missing. | SEC-11; admin guard on every procedure + last-admin protection; tests `topicRouter.test.ts:33,42`. FIXED |
| V6-BUG-12 | Low | Auth | Migrated bcrypt hashes compatibility and timing enumeration. | SEC-12; `verifyPasswordHash` bcrypt compare + dummy compare; migration regex; live dev login exercised. FIXED |
| V6-BUG-13 | High | Build | Full typecheck failed in `@karakeep/browser-extension` (uses older TS lib): `documents.ts:176` `.at(-1)` (TS2550) and unused `db` param in `scan.ts:240` (TS6133). | Replaced with `rows[rows.length - 1]`; removed unused param/caller arg. Re-ran `pnpm typecheck` (see `07-test-verification.md`). FIXED |
| V6-BUG-14 | Low | Lint | `consistent-type-definitions` in `sources.ts` Entry type. | Changed to `interface`. FIXED |
| V6-BUG-15 | Low | a11y | Lighthouse failures 68 → 100: heading order, unlabeled buttons/links, zoom disabled, invalid sidebar list, popover search ARIA, small chevron target. | Fixes listed `07-test-verification.md` §2; reports `lighthouse/`. FIXED |

## Open / residual

| ID | Severity | Area | Issue | Status / planned action |
|---|---|---|---|---|
| V6-OPEN-01 | Medium | Security | DNS rebinding TOCTOU: `assertPublicUrl` resolves DNS then `fetch` re-resolves. | RESIDUAL (SEC-04 note). Mitigations present (IP-literal/private rejection, per-redirect re-validation). Future: pinned-IP undici dispatcher. |
| V6-OPEN-02 | Low | Budget | Unknown LLM model absent from both DB and fallback table bills 0. | RESIDUAL; runbook instructs admin to add price row before enabling new model. |
| V6-OPEN-03 | Low | Budget | Cached input tokens billed at full input rate. | RESIDUAL (conservative over-count only). |
| V6-OPEN-04 | Medium | AI | Prompt injection via fetched page text could steer summary. | RESIDUAL; mitigation = quote/number/ref verification + prompts; no tool exec/secrets reachable; outputs cite sources. |
| V6-OPEN-05 | Medium | Rate limit | Per-user rate limit on new topic tRPC scan/preview routes not verified/implemented. | OPEN; budget cap is primary cost control. Check/consider during hardening; tracked for product owner. |
| V6-OPEN-06 | Low | Ops | "Dư luận" group absent when no social claims; social sources fail in sandbox → scans `partial`. | Expected behavior/honesty; production Deploy should re-test with network-accessible Reddit/Apify if enabled. |
| V6-OPEN-07 | Low | UI lint | `LibraryDetailView.tsx` click handler warning; shared Karakeep `set-state-in-effect` warnings. | Pre-existing/tracked; non-blocking, no security impact. |
| V6-OPEN-08 | Low | Data | V5 `archive_images` (27 rows) not migrated. | Out of V6 scope; documented `02-domain-map.md` / `05-migration.md`. Product owner to decide if ever needed. |
| V6-OPEN-09 | Medium | Deploy | Production `TOPICSCANNER_LLM_MODEL`, `OPENAI_*`, `APIFY_TOKEN`, `SEARXNG_URL` must be filled on VPS `.env` before enabling scans. | Configured via secret env on VPS only; never committed. Recorded in `09-deploy-record.md` / `10-runbook.md`. |
| V6-OPEN-10 | Low | Local dev | Reddit `fetch failed` errors in local sandbox; scheduled scans status `partial`. | Environment network, not code defect; recorded in `04-ai-quality.md`. |
| V6-OPEN-11 | Low | Production logs | Next.js logs `Error: The Server Reference ID did not match the expected format. Received "y"/"x".` once per admin page probe (next `failed-to-find-server-action`); pages render and smoke 7/7 pass. | OPEN (non-blocking, log-only during Playwright navigation/prefetch); investigate upstream Next/route prefetch if recurs; tracked for follow-up. |

## Pre-existing baseline failures (not V6)

| ID | Area | Issue | Source |
|---|---|---|---|
| BASE-01 | `@karakeep/plugins` tests | Needs Docker Restate compose service; not run. | `00-baseline.md` |
| BASE-02 | `apps/web/lib/date-format.test.ts` | Timezone-dependent failure depending on TZ env. | `00-baseline.md` |
| BASE-03 | Existing Karakeep e2e Vitest docker stack | Not run wholesale; V6 browser E2E runs separately against real stack. | `07-test-verification.md` |

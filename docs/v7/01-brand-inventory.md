# 01 — Brand inventory (Karakeep / Hoarder)

Generated from read-only grep over `/home/khai/dev/karakeep` excluding `node_modules`, `.next`, `.git`, `dist`, `pnpm-lock.yaml` (2026-12-19).

## 1. Volume

- **1,633 files** contain `karakeep`/`hoarder` (case-insensitive).
- Top directories: `docs/versioned_docs` 550, `apps/web` 288, `apps/mobile` 122, `packages/trpc` 82, `docs/docs` 76, `apps/workers` 61, `packages/e2e_tests` 42, `apps/landing` 38, `packages/plugins` 32, `packages/api` 31, `packages/shared-server` 27, `apps/browser-extension` 24, `docs/v6-port` 18, `apps/mcp` 17, `packages/shared-react` 15, `packages/open-api` 15, `apps/cli` 14, `packages/shared` 13, `packages/db` 9, other tools/docs/tests smaller.
- Most hits are internal imports of workspace scope `@karakeep/*`, schema/env/config identifiers, docs and tests. User-facing strings are a much smaller set.

## 2. Surface classification

| Surface | Examples (file:line) | V7 action |
|---|---|---|
| Web metadata / PWA | `apps/web/app/layout.tsx:24-39` title/applicationName/description/appleWebApp; `apps/web/app/manifest.ts:5-57` name/short_name/description/screenshot labels/icons | Rebrand to `Sao Việt Bookmark` / `Sao Việt`; new icons/favicon |
| Web logos | `apps/web/components/KarakeepIcon.tsx`, `Header.tsx:23`, `signin/page.tsx:30`, signup/forgot/reset/invite/public-list pages | New `SaovietLogo` (light/dark), replace logo assets; keep AGPL credit |
| Web UI/i18n | `apps/web/lib/i18n/locales/en/translation.json` 7 hits, `vi` 7; `SignUpForm.tsx:104`, `CreateInviteDialog.tsx:84` | Replace product name in all locales; translate new keys; keep attribution string allowed |
| API / OpenAPI / SDK | `packages/open-api/index.ts` title/description/servers; `karakeep-openapi-spec.json`; `packages/sdk/src/karakeep-api.d.ts` comments; `packages/shared/readOnlyMode.ts`; `packages/shared/inference.ts` OpenRouter headers | Rebrand API title/description/server default/UA headers; regenerate spec; document SDK filename internal |
| Emails/auth | `apps/web/server/auth.ts:422` `appName: "Karakeep"`; email templates through better-auth/trpc/email | `appName` → Sao Việt Bookmark; verify rendered subject/body i18n |
| User-Agent / fetchers | `packages/shared-server/src/topics/net.ts:134`, `sources.ts:127`, `googleNews.ts:123,284` `TopicScanner/6.0`; `apps/workers/.../localFeedFetcher.ts:23` `Karakeep-RSS/1.0` | `SaoVietBookmark/7.0 (+https://topic.aisaoviet.com)`, `SaoVietBookmark-RSS/1.0` |
| Browser extension | `apps/browser-extension/manifest.json` name/description/commands/gecko id/content match; `SavePage.tsx`, `Layout.tsx`, `SignInPage.tsx`, `BookmarkDeletedPage.tsx`, `background.ts`, `Logo.tsx`, `utils/settings.ts` default address `cloud.karakeep.com`, public icons | Rebrand UI + manifest + icons; default address `https://topic.aisaoviet.com`; keep internal storage keys or migrate safely |
| Mobile (within repo) | `apps/mobile/app.json`/`package.json` names, user-facing strings | Rebrand app name/visible strings; internal imports retained |
| Landing/docs | `apps/landing` 38 files, `docs/docs`, `docs/versioned_docs` 626 files | Treat as upstream/history documentation; do not rewrite historical docs; product docs entry README updated; no deployed surface (`topic.aisaoviet.com` serves web app) |
| Storage/log/UI keys | cookie `hoarder-user-local-settings` (`apps/web/lib/userLocalSettings/types.ts:3`), extension storage key `karakeep-new-bookmark`, `OPEN_KARAKEEP_ID` menu ids | Rename cookie with legacy fallback; rename non-breaking storage/log prefixes or document compatibility |
| AGPL allowlist (MUST keep) | `LICENSE`, copyright headers, third-party notices, `/source` page + source archive, git history, attribution `dựa trên Karakeep (AGPL-3.0)`, historical `docs/v6-port/*`, `README` attribution/provenance | Never remove; document in `05-brand-rename.md` |

## 3. Brand assets (source: tinhocsaoviet.com, 2026-12-19 UTC)

| Requested URL | Result | Local source |
|---|---|---|
| `.../assets/images/saoviet-logo-optimized.webp` | HTTP 200, 8,022 B, WEBP 256×118 RGBA | `saoviet-logo-optimized.webp` sha256 `280b75fe…fad56` |
| `https://tinhocsaoviet.com/favicon.ico` | HTTP 200, ICO 16/32/48, 15,086 B | `favicon.ico` sha256 `7b0478bf…0800` |
| `https://tinhocsaoviet.com/favicon-32.png` | **HTTP 404** (HTML error page, 80,901 B) | site-declared `.../assets/images/favicon-32.png` HTTP 200, 32×32 PNG 2,116 B sha256 `5b5a1894…15ede` |
| `https://tinhocsaoviet.com/favicon-180.png` | **HTTP 404** (HTML error page, 80,901 B) | site-declared `.../assets/images/favicon-180.png` HTTP 200, 180×180 PNG 26,939 B sha256 `3977ca3a…8bc3` |

The downloaded HTML 404 bodies were discarded and never used as images.

## 4. Internal identifiers (documented exceptions)

`@karakeep/*` workspace package names, `KARAKEEP_*` env vars, SQLite table names, migration filenames/meta, and upstream test fixtures are retained for build/data compatibility and AGPL provenance. They are not shown in the product UI. Safe aliases/prefixes will be added where user-visible or protocol-visible (UA, appName, OpenAPI, PWA, cookie). See `05-brand-rename.md` for the final grep allowlist.

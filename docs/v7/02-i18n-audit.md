# 02 — i18n audit

## Current behaviour (VERIFIED)

- `apps/web/lib/i18n/settings.ts:3`: `fallbackLng = "en"`; default `lng` parameter `"en"`.
- `apps/web/lib/userLocalSettings/types.ts:9`: `lang` defaults to `"en"`; cookie name `hoarder-user-local-settings`; `parseUserLocalSettings` returns default when cookie absent/invalid.
- Server components call `useTranslation()` → `getUserLocalSettings().lang` → `initI18next(lng)`; root `layout.tsx` sets `<html lang={lang}>`, `dir = rtl` for `ar`.
- Client `i18n/client.ts` initializes with `lng: undefined`; `i18n/provider.tsx` calls `i18n.changeLanguage(lang)` from the cookie/server value. `UserLocalSettingsProvider` writes the cookie with 400-day expiry and calls `router.refresh()` when `lang` changes.
- Language switcher: `apps/web/components/settings/UserOptions.tsx` renders `supportedLangs`/`langNameMappings` from `packages/shared/langs.ts`; selection persists in the local-settings cookie. `vi` is in supported languages.
- Locale directories: `apps/web/lib/i18n/locales/` includes 31 locales (`ar`…`vi`).

## Findings

1. **Default locale is English for guests and users with no cookie** — VIOLATES V7 Goal 1. Fix: `fallbackLng`/default `lng` = `"vi"`; default `lang` in `zUserLocalSettings` = `"vi"`; legacy cookie still honoured when it explicitly sets another language (user choice remembered). Update unit test expecting `"en"` default.
2. **vi key coverage**: en 1,749 vs vi 1,726 flat keys. Missing 24 keys are plural `_one` variants (i18next v4 plural rules; vi has no plural suffix) plus `topics.title_en` extra. Add missing keys with Vietnamese plural forms so key parity is exact.
3. **Hardcoded English**:
   - Metadata/manifest/auth pages (`layout.tsx`, `manifest.ts`, signin/signup/forgot/reset/invite/verify/check-email) — rebrand + Vietnamese default copy.
   - `apps/web/components/signup/SignUpForm.tsx:104` "Join Karakeep…"; `components/admin/CreateInviteDialog.tsx:84` — move to i18n/brand constant.
   - Karakeep UI has many hardcoded strings in admin/bookmark preview components; V6 TopicScanner views are i18n-driven (`grep` found no untranslated JSX prose in `components/topics`). Audit remaining production surfaces with browser (vi default) and translate visible leftovers; use `t()` keys added to en+vi and keep other locales working via fallback.
   - Server-side tRPC error messages outside TopicScanner are mostly English; V6 topics/library/budget errors are Vietnamese. Translate user-facing V7 errors (community/rate limit/brand) in Vietnamese and add English keys where localised in UI.
4. **Dates/times**: V6 `formatViDate`/`formatViDateTime` use `Intl.DateTimeFormat("vi-VN")` without explicit timezone; requirement GMT+7 dd/mm. Add `timeZone: "Asia/Ho_Chi_Minh"`. Generic Karakeep `BookmarkFormattedCreatedAt.tsx` uses `date-fns` English format (`MMM d`) regardless of locale; update to locale-aware `formatLocalDate` (or Intl) and ensure vi `dd/MM/yyyy` (or d/M) with Asia/Ho_Chi_Minh for V6/topic-facing dates. `date-format.ts` uses browser timezone; keep browser local for existing reader features but document; V6 date helpers explicit GMT+7.
5. **Other locales**: keep all locale files; missing new V7 keys fall back to `vi` (default) — add key coverage for `en` and `vi` at minimum; JSON key parity tests should enforce en↔vi equal.
6. **A11y/i18n**: `lang` attribute follows cookie; after default change SSR renders `lang="vi"` for guests/sign-in; verify Lighthouse a11y remains 100.

## Planned changes

- `settings.ts`: `fallbackLng = "vi"`, default `lng = "vi"`.
- `types.ts`: default `lang: "vi"`; cookie renamed `saoviet-user-local-settings` with legacy read fallback + tests.
- Add all missing vi keys; add new v7 community/related/visibility/auth keys to en + vi.
- Translate hardcoded strings in signup/invite/auth metadata to vi default; brand strings via `@karakeep/shared/brand`.
- Date helpers: explicit `Asia/Ho_Chi_Minh`; bookmark created date locale-aware; add tests.
- Verify via browser: fresh context `/signin` and `/dashboard` show Vietnamese, `<html lang="vi">`; switch to English persists after reload; no untranslated visible strings on key pages.

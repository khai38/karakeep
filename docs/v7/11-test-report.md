# 11 — Test & gate report

Chạy trên `/home/khai/dev/karakeep` (Node 26.15.1, pnpm 11.28.9), 2026-12-19, sau các fix cuối.

| Gate | Kết quả |
|---|---|
| `pnpm typecheck` | 23/23 package pass (exit 0) |
| `pnpm lint` | 0 warning / 0 error toàn repo (gồm web, mobile, extension, shared-server, trpc, api, e2e_tests) |
| `pnpm format` | pass (pre-commit turbo format+lint+typecheck + open-api check) |
| `@karakeep/shared-server` vitest | 7 files, 59 tests pass |
| `@karakeep/trpc` vitest | 29 files, 584 tests pass |
| `@karakeep/api` vitest | 5 files, 28 tests pass |
| `@karakeep/web` vitest | 13 files, 111 tests pass |
| `@karakeep/workers` vitest | 18 files, 162 tests pass |
| `@karakeep/shared` vitest | 14 files, 188 tests pass |
| `@karakeep/mobile` vitest | 6 files, 496 tests pass |
| `@karakeep/db` tests/migrations | pass (migration 0100–0103 chạy trong `getInMemoryDB(true)`) |
| Tổng unit/router tests | 1,628 tests pass |

## Test V7 mới/bổ sung

- `packages/shared-server/src/topics/__tests__/related.test.ts`: related watches/runs/items dedupe, budget, grounded evidence, snapshot, notification.
- `packages/shared-server/src/topics/__tests__/parity.test.ts`: split URL/note, watch-only reject, copy archive, export JSON/MD + dd/mm + audit + community visibility, search savedSourceId, outsider.
- `packages/trpc/routers/community.test.ts`: feed/getTopic/getSource/saveSource, ẩn private/hidden, không leak email/note/raw_input, moderation audit, feed q + tag + pagination, visibility revoke.
- `packages/trpc/routers/related.test.ts`: related tRPC ACL + quotas.
- `packages/trpc/routers/topicRouter.test.ts`: admin quota set/reset, `setLlmModel` reject unpriced + accept priced, source price CRUD, sourceHealth Apify off, health FTS integrity, audit pagination.
- `packages/trpc/routers/bookmarks.search.test.ts`: unified search merged community + private hidden.
- `packages/api/routes/topics.test.ts`: REST 429 mapping.
- `packages/api/middlewares/readOnlyMode.test.ts`, `packages/shared/readOnlyMode.test.ts`: brand mới.
- `apps/web/lib/date-format.test.ts`: dd/mm GMT+7.
- `apps/web/app/.well-known/well-known.test.ts`: `/source` + security.txt VI language.
- `apps/mobile/lib/i18n/__tests__/language.test.ts`: default `vi`, `system` override, fallback en.
- `packages/trpc/routers/bookmarks.search.test.ts`, `lists.test.ts`, `sharedLists.test.ts`: community default + ACL regression.
- Security: `packages/shared-server/src/topics/__tests__/security.test.ts` (SSRF pin, private ranges, prompt injection, model price, rate limit).

## Lưu ý

- Không skip/xóa test hợp lệ. Các test cũ kỳ vọng hành vi V5 private-only được cập nhật có chủ đích theo D-02-v7 (bookmark mới default community; test ACL tạo `visibility: "private"` để giữ kiểm tra ACL).
- Không chạy real LLM call mới trong unit/E2E (`E2E_SKIP_LLM=1`); logic LLM dùng fixture/mock trong unit, production calls do người dùng/admin thực hiện qua budget cap.

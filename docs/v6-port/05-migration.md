# 05 — V5 → V6 data migration

Tool: `tools/v5-migration/` (`src/migrate.ts`, ~1100 lines, run with `node --import tsx src/migrate.ts`). Input: read-only JSON dump from `tools/v5-migration/export-v5.sh <ssh-host> [container]` (mode 600, never committed). Target: V6 SQLite DB (Karakeep `DATA_DIR/db.db`) after Drizzle migration 0099 is applied.

## 1. CLI and safety

```bash
# Dry-run (default, no writes):
node --import tsx src/migrate.ts --dump /secure/v5-dump.json --db /path/db.db
# Apply (backs up DB first via VACUUM INTO db.db.v5migrate-<stamp>.bak):
node --import tsx src/migrate.ts --dump /secure/v5-dump.json --db /path/db.db --apply
# Idempotency re-run:
node --import tsx src/migrate.ts --dump /secure/v5-dump.json --db /path/db.db --apply --no-backup
```

Flags: `--dump` (or `V5_DUMP`), `--db` (or `DATA_DIR/db.db`), `--apply`, `--backup` default true, `--no-backup`, `--report <path>`. JSON report on stdout; exit 1 on any conflict, checksum mismatch, readback mismatch, FTS failure, or FK violation.

- Uses a single transaction for apply; `PRAGMA foreign_keys = ON`.
- Deterministic IDs: user id `v5u` + sha256(lower(email)).slice(0,24); account id `v5a` + same. On re-run, deterministic id identifies prior migration and rows become sources for update comparison.
- Existing Karakeep user with same lower(email) but different id → `matched_existing`, existing user row untouched, V5 account skipped (no duplicate account).
- Password hashes: V5 bcrypt `$2b$12$` accepted (`/^\$2[aby]\$\d{2}\$/`) and stored as Better Auth credential account (`providerId="credential"`, `accountId=userId`). Non-bcrypt hashes warn and skip account (reset-password workflow required).
- Insert-only targets (`ts_document_snapshots`, `ts_extractions`, `ts_usage`, `ts_audit_logs`) never updated/deleted; immutability triggers stay intact.
- Not migrated: V5 `archive_images` (27 rows; out of V6 scope, documented), V5 alembic metadata.

## 2. Fresh verification run (2026-12-19, current code, fresh dump `2026-12-19T08:17:05Z`)

Work dir `/home/khai/.cache/v6-work/` (outside repo): fresh V6 DB from `DATA_DIR=... pnpm --filter @karakeep/db run migrate`, then tool runs with reports `migtest/{dry-run,apply,rerun}.json`.

| Run | Mode | Source | Skipped | Inserted | Updated | Unchanged | Conflicts | Checksum/readback/FTS/FK failures |
|---|---|---:|---:|---:|---:|---:|---:|---|
| dry-run | dry-run | 4564 | 150 | 4414 | 0 | 0 | 0 | 0 (`[]`, `[]`, `[]`, FK 0) |
| apply | apply | 4564 | 150 | 4414 | 0 | 0 | 0 | 0; backup `db.db.v5migrate-2026-12-19T08-17-39-308Z.bak` |
| rerun | apply --no-backup | 4564 | 150 | 0 | 0 | 4414 | 0 | 0; `users.prior_migrated=1` |

- Warnings (expected, not errors): `unknown V5 user id 2 mapped to null` ×2 (V5 audit log rows referencing deleted V5 user 2; actor set null).
- Skipped 150: V5 analytics events dropped by the V6 allowlist (179 V5 → 29 V6). Dropped: `llm_spend` 140, `source_open` 7, `saved_source_reopen` 3 (= 150). Kept and renamed: `scan_done`→`scan_finished` 20, `source_saved`→`saved_source_created` 4, `share_set` 3, `topic_created` 2.
- Target row parity (fresh V6 DB): users 1, ts_topics 14, ts_documents 398, ts_document_snapshots 340, ts_topic_documents 279, ts_topic_seen_urls 1724, ts_scans 72, ts_scan_documents 279, ts_summaries 172, ts_extractions 388, ts_extraction_attempts 4, ts_usage 641, ts_input_archives 13, ts_saved_sources 4, ts_annotations 0, ts_notifications 18, ts_audit_logs 22, ts_topic_views 14, ts_topic_shares 0, ts_app_settings 1 (`monthly_budget_usd` = "100").
- FTS check: `select count(*) from ts_documents_fts where ts_documents_fts match '"gia" AND "vang"'` → 53 rows on migrated test DB; FTS integrity-check passed for all 4 tables.
- Earlier run on the previous dump (367 docs) showed same behavior (4132 source → 4039 inserted, rerun unchanged 4039).

## 3. Field mapping notes

- `tsCreatedAt()` fields map to SQL column `created_at`; V5 `first_seen_at` in `topic_documents`/`topic_seen_urls` → `created_at`; `updated_at` for topic_views derived from last seen scan/topic activity.
- `ts_topics`: brief/entities/queries/window/watch fields; `search_norm` recomputed? Tool maps existing `search_norm` where V5 has it or computes via `searchNorm` for topics/documents/summaries/annotations consistent with `search.ts` conventions.
- `ts_saved_sources`: visibility semantics preserved; V5 `shared_via_topic` without `shared_topic_id` warns.
- Usage rows: provider/step fallback `"unknown"` if missing; user mapped to V6 user id/null; topic/scan ids preserved.
- Audit log actor mapped to V6 user; unmatched V5 user → null + warning.
- Analytics: event allowlist + renames (`scan_done`→`scan_finished` with `{status:"done"}`, `source_saved`→`saved_source_created`, `share_set` props `sharee_count`, `topic_created`), drop `llm_spend`/`source_open`/`saved_source_reopen`, props sanitized (primitives, allowlisted keys, strings ≤200) so no PII enters analytics.

## 3b. Production run (2026-12-19, executed)

- Imported dump: `v5-dump-20261219T083437Z.json`; frozen cutover dump `v5-dump-cutover.json` (08:40:38Z) delta 0 rows.
- dry-run: source 4571, skipped 151, inserted 4420, conflicts 0; apply: same + backup `db.db.v5migrate-2026-12-19T08-38-36-472Z.bak`; rerun: inserted 0 / updated 0 / unchanged 4420; all checksum/readback/FTS/FK checks 0 failures; warnings only `unknown V5 user id 2 mapped to null` ×2.
- Parity verified on migrated prod DB: topics 14, documents 398, snapshots 340, topic_documents 279, seen_urls 1725, scans 73, scan_documents 279, summaries 173, extractions 388, attempts 4, usage 642, input_archives 13, saved_sources 4, annotations 0, notifications 19, audit_logs 22, views 14, shares 0, app_settings 1; FTS `"gia" AND "vang"` 53; FK 0. Admin `admin@aisaoviet.com` role admin + bcrypt credential account login verified in production smoke. Details in `09-deploy-record.md`.

## 4. Production procedure (see `10-runbook.md`)

1. Freeze writes on V5 (stop/read-only scheduler, or accept documented delta window) and take a consistent V5 export at cutover; keep V5 volumes running ≥7 days.
2. V6 parallel stack backup before import; run dry-run; inspect conflicts/warnings/checksums; run `--apply` (auto backup first); verify report readback/FTS/FK; run idempotent re-run expecting inserted 0/updated 0/unchanged all.
3. Parity check counts vs dump + spot-check login (bcrypt), topics list, summaries, saved sources, notifications, FTS; then proceed with gate in `parity-checklist.md`.
4. Rollback: V5 stack untouched; V6 DB restore from pre-import backup or leave V6 behind Traefik; no V5 data changed.

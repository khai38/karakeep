# 03 — Database migrations

Base: Karakeep migrations `0000…0098`. V6 adds exactly one generated Drizzle migration plus the migration tool for V5 data.

## 1. Schema migration `0099`

Files:
- `packages/db/drizzle/0099_v6_topic_scanner_domain.sql` (394 lines)
- `packages/db/drizzle/meta/0099_snapshot.json`
- `packages/db/drizzle/meta/_journal.json` (journal entry added)
- Drizzle table definitions appended in `packages/db/schema.ts` (lines ~1153-1720).

Contents:
- **26 tables**: `ts_topics`, `ts_topic_shares`, `ts_topic_views`, `ts_documents`, `ts_document_snapshots`, `ts_topic_documents`, `ts_topic_seen_urls`, `ts_scans`, `ts_scan_documents`, `ts_summaries`, `ts_extractions`, `ts_extraction_attempts`, `ts_usage`, `ts_model_prices`, `ts_source_prices`, `ts_app_settings`, `ts_source_configs`, `ts_domain_blocks`, `ts_youtube_channels`, `ts_user_quotas`, `ts_input_archives`, `ts_saved_sources`, `ts_annotations`, `ts_notifications`, `ts_audit_logs`, `ts_analytics_events`.
- **21 indexes** (unique constraints on canonical URL/doc-hash/version/scan-format/owner-doc/snapshot refs, read/status lookup indexes).
- **SQLite triggers** enforcing integrity:
  - `ts_document_snapshots_no_update` / `ts_document_snapshots_no_delete` → immutable snapshots.
  - `ts_audit_logs_no_update` / `ts_audit_logs_no_delete` → append-only audit.
- **4 FTS5 virtual tables** (`ts_documents_fts`, `ts_topics_fts`, `ts_summaries_fts`, `ts_annotations_fts`) using `content_rowid='id'`, `tokenize='unicode61 remove_diacritics 2'`, with `AFTER INSERT/UPDATE/DELETE` sync triggers on `search_norm`.
- Foreign keys reference Karakeep's `user(id)` where ownership is linked; user deletion `ON DELETE set null`/cascade as defined in schema.

## 2. Apply / verify commands

```bash
export PATH=/home/khai/.local/opt/node-v26.15.1-linux-x64/bin:$PATH
# Local/dev database (DATA_DIR defaults to ./data):
pnpm --filter @karakeep/db run migrate
# Fresh test DB:
DATA_DIR=/path/to/dir pnpm --filter @karakeep/db run migrate
```

Karakeep applies pending Drizzle migrations at startup (or `db:migrate`), so the parallel V6 stack creates `ts_*` tables automatically before the V5 data import. Verified on fresh `DATA_DIR=/home/khai/.cache/v6-work/migtest` (1,003,520-byte SQLite DB, all 99 migrations applied).

## 3. Safety / rollback

- Drizzle migrations are forward-only; no destructive changes to existing Karakeep tables (only additive `ts_*` tables/virtual tables/indexes).
- Before any production apply or data import: take a consistent SQLite backup (`VACUUM INTO` or copy with service stopped); migration tool also creates `db.db.v5migrate-<timestamp>.bak` automatically before `--apply`.
- Dev DB `data/db.db` was already backed up implicitly by migration tool run and has no schema change since; V5→V6 data import is the other migration documented in `05-migration.md`.
- Rollback for V6 = stop V6 containers, restore previous SQLite file (if data changed) or leave V5 running (parallel deploy keeps V5 untouched). No down-migration is written because `ts_*` tables are additive and dropping them is never needed for rollback.
- Known constraint: SQLite `user.role` values are `"admin"`/`"user"` in Karakeep; V6 admin API maps `"user"` ↔ `"member"` at the boundary (`topicAdmin.ts`), so no schema change to Karakeep user table was made.

# 09 — Deploy record (parallel hub.aisaoviet.com + cutover topic.aisaoviet.com)

Date: 2026-12-19 (UTC). Operator: autonomous V6 session. Host: `inet-vps-khaidinh` (`103.72.98.178`, user `khaidinh`).

## 1. Pre-change state and backups

- V5 production untouched repo: `/home/khaidinh/sites/topic.aisaoviet.com` (git `a95919f`, v5.0.1-prod); 36 containers before change (`/home/khai/.cache/v6-work/prod/containers-before.txt`).
- V5 DB backup before work (read-only `pg_dump | gzip`, mode 600, gzip -t OK):
  `~/sites/topic.aisaoviet.com/backups/topic-scanner-pre-v6-20261219-083218.sql.gz` (4.0M); copy in V6 backups dir too.
- V6 data dir empty at deploy (new named volume `karakeep-v6_data`); pre-import empty DB snapshot kept locally `/home/khai/.cache/v6-work/prod/db.db.pre-v5import` + migration tool backup.
- V5 production export for import: `/home/khai/.cache/v6-work/prod/v5-dump-20261219T083437Z.json` (mode 600, 8.6M). Frozen cutover export: `/home/khai/.cache/v6-work/prod/v5-dump-cutover.json` (`exported_at 2026-12-19T08:40:38Z`) — counts identical to import dump (delta 0 rows).

## 2. Image build

- `sudo -n docker build --progress=plain -f docker/Dockerfile --target aio --build-arg SERVER_VERSION=v6.0.0 -t karakeep-v6:local .` → **EXIT=0**, image `karakeep-v6:local` 2.24GB local / 2.21GB on VPS (`docker load` via `docker save | gzip -1 | ssh gunzip | docker load`).
- Build log: `/home/khai/.cache/v6-work/docker-build.log`. Stages: monolith, pnpm install, web `next build --experimental-build-mode compile`, workers `tsdown`, db migrations, s6-overlay runtime (Node v26.15.1, yt-dlp, poppler, ffmpeg, libjemalloc).
- No Python runtime: `docker run --rm --entrypoint sh karakeep-v6:local -c 'command -v python3 || echo NO_PYTHON3'` → `NO_PYTHON3`; same inside running `karakeep-v6-web-1` (`CONTAINER_NO_PYTHON3`). Only app code is Node/Next.js/workers/SQLite.
- Local fresh-volume image smoke: container healthy `/api/health` 200; DB `/data/db.db` 1,011,712 bytes; 46 `ts_*` objects (26 base tables + FTS/trigger internals), 100 migration entries.
- AGPL source offer: `/source` page + `/agpl/karakeep-v6-source.tar.gz` (83MB archive from git HEAD; no `.env`/DB/dump entries, verified by listing). Reachable in production (`/source` 200, archive HEAD 200). Final archive regenerated from HEAD `a4f2bc3` (86M, sha256 `5d7538a324d9e45c5d051ed8b04942bf299ed51559df590921dd17ea13cf3af4`), image refreshed to 2.42GB and `karakeep-v6-web-1` recreated with cutover compose; remote container archive sha256 matches; production smoke re-run **7/7 PASS** after recreate (traefik routing took a few seconds to converge after container recreate; then topic/hub 200).

## 3. VPS deployment files

Directory `~/sites/hub.aisaoviet.com` (project name `karakeep-v6`):
- `docker-compose.v6.yml` (web aio + chrome + meilisearch v1.55.0 + searxng 2026.12.12; internal network + `traefik-public` external; web published only `127.0.0.1:8094`; volume `data`, `meili-data`).
- `docker-compose.cutover.yml` (adds router `topic-v6-prod`, Host `topic.aisaoviet.com`, priority 1000, same service/middleware/headers; applied only at cutover).
- `.env` mode 600 (20 keys; secrets copied from V5 `.env` on VPS for `OPENAI_API_KEY`/`OPENAI_BASE_URL`/`APIFY_TOKEN`; `SEARXNG_SECRET` present; generated `NEXTAUTH_SECRET`, `MEILI_MASTER_KEY`; `TOPICSCANNER_LLM_MODEL=deepseek-ai/deepseek-v4.1-flash-1214`, `TOPICSCANNER_LLM_REASONING_EFFORT=none`, `TOPICSCANNER_LLM_MAX_OUTPUT_TOKENS=6000`, budget 100 USD, timezone Asia/Ho_Chi_Minh, `DISABLE_SIGNUPS=true`). No secret printed/logged/committed.
- `searxng/settings.yml` (copy of V5 engine config; no secret).
- Images on VPS: `ghcr.io/karakeep-app/karakeep-chrome:release` 1.52GB (pulled), `getmeili/meilisearch:v1.55.0` 481MB (pulled), existing `searxng/searxng:2026.12.12-24d2ed53d` reused.

Start: `docker compose -f docker-compose.v6.yml --env-file .env up -d` → 4 containers started; loopback `/api/health` 200; migrations + TopicScanner scan/format workers logged.
Traefik: only labels on project container; no Traefik config edit/restart. `https://hub.aisaoviet.com` → 307 `/signin`, valid Let's Encrypt cert (`CN=hub.aisaoviet.com`, issuer Let's Encrypt YR1, 2026-12-19 → 2027-03-19).

## 4. Production data migration

Procedure: stop V6 web (freeze DB, workers in same container stopped) → `docker cp` `/data/db.db` out → local dry-run/apply/rerun → `scp` + `docker cp` back → start web.

| Run | Source | Skipped | Inserted | Updated | Unchanged | Conflicts | Checksum/Readback/FTS/FK failures |
|---|---:|---:|---:|---:|---:|---:|---|
| dry-run | 4571 | 151 | 4420 | 0 | 0 | 0 | 0 / 0 / none / 0 |
| apply | 4571 | 151 | 4420 | 0 | 0 | 0 | 0 / 0 / none / 0; backup `/home/khai/.cache/v6-work/prod/db.db.v5migrate-2026-12-19T08-38-36-472Z.bak` |
| rerun (`--no-backup`) | 4571 | 151 | 0 | 0 | 4420 | 0 | 0 / 0 / none / 0; `users.prior_migrated=1` |

- Warnings: `unknown V5 user id 2 mapped to null` ×2 (expected; V5 deleted user). Skipped 151 analytics events (`llm_spend` 141, `source_open` 7, `saved_source_reopen` 3); kept/renamed 30 (`scan_done`→`scan_finished` 21, `source_saved`→`saved_source_created` 4, `share_set` 3, `topic_created` 2).
- Target parity (readback from migrated DB): user 1 (`admin@aisaoviet.com`, role `admin`, credential account bcrypt `$2b$12$`), `ts_topics` 14, `ts_documents` 398, `ts_document_snapshots` 340, `ts_topic_documents` 279, `ts_topic_seen_urls` 1725, `ts_scans` 73, `ts_scan_documents` 279, `ts_summaries` 173, `ts_extractions` 388, `ts_extraction_attempts` 4, `ts_usage` 642, `ts_input_archives` 13, `ts_saved_sources` 4, `ts_annotations` 0, `ts_notifications` 19, `ts_audit_logs` 22, `ts_topic_views` 14, `ts_topic_shares` 0, `ts_app_settings` 1; FTS `"gia" AND "vang"` → 53 hits; all 4 FTS integrity checks true; `PRAGMA foreign_key_check` 0.
- Reports kept: `/home/khai/.cache/v6-work/prod/{dry-run,apply,rerun}.json` (no PII per grep). Post-migration DB snapshot backup on VPS: `~/sites/hub.aisaoviet.com/backups/karakeep-v6-post-migration-20261219T083836Z.db` (15M, mode 600).

## 5. Parallel smoke and rollback drill (before cutover)

- Read-only admin smoke against `https://hub.aisaoviet.com` using V5 admin email + `.admin-password` (password read from VPS, never printed): **7/7 PASS** — sign in, topics list with existing topics, topic detail summary+citation, library list/detail, notifications, admin TopicScanner, AGPL source page+archive.
- Rollback drill (project containers only):
  - `docker compose -f docker-compose.v6.yml down` → V6 containers removed (0), hub unreachable (`curl` 000), **`https://topic.aisaoviet.com` still 200 (V5)**.
  - `docker compose -f docker-compose.v6.yml up -d` → health 200, 4 containers up, hub 307 after Traefik propagation; V5 topic still 200. Volumes persisted across down/up.
  - V5 service untouched by `down`; V5 stack runs independently.

## 6. Cutover `topic.aisaoviet.com` (2026-12-19T08:41:03Z)

1. Froze V5 writes: `docker stop topic-scanner-worker-1` (V5 worker stopped to prevent duplicate scheduled scans/cost and data divergence). Other V5 containers remain running: `topic-scanner-frontend-1`, `topic-scanner-api-1` (healthy), `topic-scanner-postgres-1` (healthy), `topic-scanner-searxng-1`. V5 loopback frontend `127.0.0.1:8093` still 200. V5 volumes intact; restart worker with `docker start topic-scanner-worker-1` for rollback.
2. Final frozen V5 export `v5-dump-cutover.json` at 08:40:38Z; delta vs imported dump = 0 rows, no re-apply needed.
3. V6 `.env` `NEXTAUTH_URL` → `https://topic.aisaoviet.com`.
4. `docker compose -f docker-compose.v6.yml -f docker-compose.cutover.yml --env-file .env up -d web` → only `karakeep-v6-web-1` recreated with router `topic-v6-prod` (priority 1000, Host `topic.aisaoviet.com`), headers middleware, service port 3000; health 200.
5. Verified: `https://topic.aisaoviet.com/` → 307 `/signin`; `/api/health` → `{"status":"ok","message":"Web app is working"}` (V6); `/source` → 200 with V6 title; cert `CN=topic.aisaoviet.com` valid (existing Let's Encrypt cert 2026-12-17 → 2027-03-17 reused); `https://hub.aisaoviet.com` still serves V6 (307, `/source` 200).
6. Read-only admin smoke against `https://topic.aisaoviet.com`: **7/7 PASS** (same checks; production admin bcrypt login works after cutover).
7. Container diff before → after: +4 V6 containers (`karakeep-v6-{web,chrome,meilisearch,searxng}-1`), V5 worker stopped (`Up`→stopped, expected freeze), all other 31 containers unchanged. No Traefik restart/config edit, no DNS/Cloudflare/firewall change, no VPS reboot.
8. Post-cutover logs: TopicScanner scan/format workers started; no application errors except `Error: The Server Reference ID did not match the expected format. Received "y"/"x".` logged once per admin page probe during Playwright navigation (08:38:19 and 08:44:35; pages render, smoke 7/7 pass; tracked as V6-OPEN-11). No scheduled scan fired before cutover (next due after 09:01Z; V6 scheduler enabled, V5 worker frozen).

## 7. Post-deploy state

- Primary URL: `https://topic.aisaoviet.com` → V6 (Karakeep native UI + TopicScanner). Parallel alias: `https://hub.aisaoviet.com` → same V6 stack.
- V6 data volume `karakeep-v6_data` (SQLite `/data/db.db` + queue.db), `karakeep-v6_meili-data`; stack `karakeep-v6` in `~/sites/hub.aisaoviet.com`.
- V5 kept running (4/5 containers; worker intentionally stopped) with volumes for ≥7 days rollback window. Rollback: `docker compose -f docker-compose.v6.yml -f docker-compose.cutover.yml down` (or remove prod router via base compose `up -d web`) → V5 router wins again; `docker start topic-scanner-worker-1`.
- Next watch: V6 scheduler will process due watched topics; monitor `/admin/topics` budget/usage/health and logs. Daily backup recommended in `10-runbook.md` §5 (not yet installed as system cron; documented).

## 8. Post-deploy ops update

- 2026-12-19T08:46Z: installed daily V6 DB backup cron for `khaidinh`: `23 3 * * * /home/khaidinh/sites/hub.aisaoviet.com/backup-v6.sh >> .../backups/v6-backup.log 2>&1` (existing crontab entries preserved; 23→25 lines; cron daemon active). Script (`docs/v6-port/deploy/backup-v6.sh`) runs `VACUUM INTO` + `PRAGMA integrity_check` inside container via bundled better-sqlite3, copies gz to `/home/khaidinh/backups/karakeep-v6/` mode 600, keeps 14 days. First run OK: `karakeep-v6-db-20261219T084647Z.db.gz` 4,003,196 bytes; restored copy verified integrity ok, topics 14, docs 398, admin user present.

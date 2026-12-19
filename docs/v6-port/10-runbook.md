# 10 — Runbook (V6 TopicScanner on Karakeep)

> Deployed state (2026-12-19T08:41:03Z): `https://topic.aisaoviet.com` and `https://hub.aisaoviet.com` serve stack `karakeep-v6` from `/home/khaidinh/sites/hub.aisaoviet.com` using `docker-compose.v6.yml` + `docker-compose.cutover.yml`. V5 stack remains on disk/running except its worker was stopped to freeze writes (restart `topic-scanner-worker-1` for rollback). Exact evidence: `09-deploy-record.md`.

## 1. Topology

- Host: `inet-vps-khaidinh` (`103.72.98.178`, port 24700, user `khaidinh`), Ubuntu 22.04, 12 vCPU / 24 GB.
- Existing shared Traefik v3.6 owns 80/443, external network `traefik-public`, entrypoint `websecure`, certresolver `letsencrypt` (httpChallenge). **Never edit/restart Traefik for V6.**
- V6 stack (own compose project, e.g. `karakeep-v6`, deploy dir `/home/khaidinh/sites/hub.aisaoviet.com`):
  - `web` — Karakeep `aio` image (Next.js web + workers + Liteque in one container via s6), SQLite at `/data/db.db`, port 3000 internal, published `127.0.0.1:8094` for smoke only, attached to `traefik-public` with project labels (router `topic-v6-hub`, Host `hub.aisaoviet.com`, headers middleware `topic-v6-hub-headers`, TLS `letsencrypt`).
  - `chrome` — `ghcr.io/karakeep-app/karakeep-chrome:release` (or pre-pulled equivalent), internal.
  - `meilisearch` — `getmeili/meilisearch:v1.55.0`, bookmark search only (V6 topic/library search = SQLite FTS5), volume `meili-data`.
  - `searxng` — `searxng/searxng:2026.12.12-24d2ed53d` with same engine config as V5 (`searxng/settings.yml` copy, secret via env), internal.
  - Volume `data` → `/data` (SQLite DB, assets). No Python runtime anywhere.
- V5 (`/home/khaidinh/sites/topic.aisaoviet.com`, project `topic-scanner`) stays running untouched ≥7 days after cutover. Do **not** stop/remove V5 containers/volumes.

## 2. Environment (VPS only, `.env` mode 600, never commit)

Copy from V5 `.env` **on the VPS** without printing secrets:
- `DEPLOY_API_KEY` → `OPENAI_API_KEY`, `DEPLOY_BASE_URL` → `OPENAI_BASE_URL` (V5 provider `deploy`, model `deepseek-ai/deepseek-v4.1-flash-1214`).
- `APIFY_TOKEN` → `APIFY_TOKEN` (same account/credit; V6 budget-gates each run).
- `SEARXNG_URL=http://searxng:8080`; `SEARXNG_SECRET` new/random (used by V6 searxng container).
- `TOPICSCANNER_LLM_MODEL=deepseek-ai/deepseek-v4.1-flash-1214`
- `TOPICSCANNER_LLM_REASONING_EFFORT=none`
- `TOPICSCANNER_LLM_MAX_OUTPUT_TOKENS=6000` (default) — raise only with cost review.
- `TOPICSCANNER_MONTHLY_BUDGET_USD=100` (D-13 V5 production cap), `TOPICSCANNER_TIMEZONE=Asia/Ho_Chi_Minh`.
- `NEXTAUTH_URL=https://hub.aisaoviet.com` (after cutover switch to `https://topic.aisaoviet.com`), `NEXTAUTH_URL_INTERNAL=http://localhost:3000`.
- `NEXTAUTH_SECRET=<openssl rand -hex 32>`; `MEILI_MASTER_KEY=<openssl rand -base64 36 | tr -dc 'A-Za-z0-9'>`; `MEILI_ADDR=http://meilisearch:7700`; `BROWSER_WEB_URL=http://chrome:9222`; `DATA_DIR=/data`.
- `DISABLE_SIGNUP=true` (admin creates members; Better Auth signup disabled). Existing Karakeep feature flags: enable topics UI defaults; `INFERENCE_TEXT_MODEL` optional.
- Do not enable email/SMTP or paid features not approved; no new providers/credits.

Rotate `NEXTAUTH_SECRET`/`SEARXNG_SECRET` per ops policy; changing `MEILI_MASTER_KEY` requires meili volume reset (bookmark index only, rebuildable by workers).

## 3. Build and deploy parallel stack

```bash
# Local workstation (repo /home/khai/dev/karakeep, branch feat/topicscanner-v6, Node 26 PATH)
export PATH=/home/khai/.local/opt/node-v26.15.1-linux-x64/bin:$PATH
# build aio image (after committing; includes apps/web/public source offer archive)
sudo -n docker build -f docker/Dockerfile --target aio -t karakeep-v6:local .
# transfer image to VPS (no registry needed):
sudo -n docker save karakeep-v6:local | gzip -1 | ssh inet-vps-khaidinh 'gunzip | docker load'
```
(Alternative: rsync source and `docker compose build` on VPS. Either way verify image has no Python runtime used by app.)

```bash
# VPS
cd /home/khaidinh/sites/hub.aisaoviet.com
docker compose -f docker-compose.v6.yml config --quiet && echo CONFIG_OK
docker compose -f docker-compose.v6.yml up -d
docker compose -f docker-compose.v6.yml ps
curl -fsS http://127.0.0.1:8094/api/health   # loopback smoke (JSON ok)
```

Check only project containers started; `docker ps` filter `karakeep-v6`; no change to Traefik/other containers. Traefik discovers labels; wait for Let's Encrypt cert (`docker logs traefik 2>&1 | grep -i topic-v6`), then:
```bash
curl -sI https://hub.aisaoviet.com | head -3            # HTTP/2 200
curl -s  https://hub.aisaoviet.com/api/health
```

## 4. First admin and V5 data import

1. Bootstrap admin: Karakeep first-run signup (or CLI/seed script) for the production admin email; then disable further signups (`DISABLE_SIGNUP=true`) and confirm `user.role='admin'`. Alternatively import V5 admin first with migration tool: migrated admin user has `role='admin'` if V5 role admin — verify after import and set via SQL only if the V5 row carried admin (tool maps V5 `role='admin'` → `user.role='admin'`, others `user`).
   - Since Better Auth signup must be disabled, the simplest path: run migration first (creates admin user + bcrypt credential), set `DISABLE_SIGNUP=true`, then login with V5 admin email/password.
2. Backup V6 data before import (empty DB still backed up): `docker compose exec web sqlite3 /data/db.db "VACUUM INTO '/data/backup-pre-v5import-$(date -u +%Y%m%dT%H%M%SZ).db'"` or stop container and copy `/data/db.db` from volume.
3. Fresh V5 export (read-only, mode 600, outside repo):
```bash
tools/v5-migration/export-v5.sh inet-vps-khaidinh > /secure/v5-dump-$(date -u +%Y%m%dT%H%M%SZ).json
chmod 600 /secure/v5-dump-*.json
```
4. Dry-run against production V6 DB (copy DB locally to a secure temp dir, or run tool in a one-off node container with the DB mounted read/write only for apply):
```bash
node --import tsx tools/v5-migration/src/migrate.ts --dump /secure/v5-dump.json --db /secure/v6prod/db.db
node --import tsx tools/v5-migration/src/migrate.ts --dump /secure/v5-dump.json --db /secure/v6prod/db.db --apply  # auto VACUUM INTO backup
node --import tsx tools/v5-migration/src/migrate.ts --dump /secure/v5-dump.json --db /secure/v6prod/db.db --apply --no-backup
```
Keep JSON reports (`09-deploy-record.md` records paths + counts/checksums). Expect: 0 conflicts, 0 checksum/readback/FTS/FK failures, warnings only unknown V5 user id 2 → null ×2, analytics skipped allowlist count; re-run inserted 0/updated 0/unchanged = total.
5. Copy migrated DB into V6 `/data/db.db` (container stopped; keep backup), start stack, verify login + topics + library + notifications + FTS search.

## 5. Smoke tests / monitoring

- Health: `https://hub.aisaoviet.com/api/health`; V6 admin page `/admin/topics` Health card (DB, LLM configured, SearXNG, budget status, worker queues).
- Logs: `docker compose -f docker-compose.v6.yml logs -f web` (JSON pino logs), worker errors surfaced in scan records + admin Health.
- Budget: check `/admin/topics` Budget/Usage; alerts at 70/90/100% produce admin notifications; ledger `ts_usage`; only admin can raise cap (audited).
- Backups (installed 2026-12-19): script `/home/khaidinh/sites/hub.aisaoviet.com/backup-v6.sh` (repo copy `docs/v6-port/deploy/backup-v6.sh`) runs daily via khaidinh crontab `23 3 * * *` (local +07) → `VACUUM INTO` inside `karakeep-v6-web-1` using bundled better-sqlite3, `PRAGMA integrity_check`, `docker cp` to `/home/khaidinh/backups/karakeep-v6/karakeep-v6-db-<UTC>.db.gz` mode 600, 14-day retention (host + container temp), log `/home/khaidinh/sites/hub.aisaoviet.com/backups/v6-backup.log`. Manual first run verified: `karakeep-v6-db-20261219T084647Z.db.gz` 3.9M, integrity_check ok, topics 14/docs 398/admin user present. Existing crontab entries preserved. Restore: `docker compose -f docker-compose.v6.yml -f docker-compose.cutover.yml stop web`; `gzip -dc ~/backups/karakeep-v6/<file>.db.gz | docker exec -i karakeep-v6-web-1 sh -c 'cat > /data/db.db'`; remove `/data/db.db-wal`/`-shm` inside container if present; start web; verify `/api/health`, login and row counts. Keep pre-migration backups ≥30 days.
- Disk: monitor `/home/khaidinh`, `/var/lib/docker`; logs rotation via compose logging options.
- Do not touch other containers, Traefik global config, DNS, firewall; no VPS reboot.

## 6. Cutover checklist (only after `parity-checklist.md` all PASS)

1. Announce maintenance window; stop V5 writes (stop V5 worker/scheduler container only — do not remove volumes) → take final V5 export.
2. Re-run migration on V6 against delta (idempotent: creates only new rows since last export; or restore pre-import backup + fresh apply if cleaner), verify counts vs final V5 export.
3. Switch Traefik routing for `topic.aisaoviet.com`: add router label on V6 `web` container for `topic.aisaoviet.com` (or update `PUBLIC_HOST` env to topic host and keep hub as alias router) — only project container labels, no Traefik restart.
4. Update `NEXTAUTH_URL=https://topic.aisaoviet.com`; restart V6 web (project container only).
5. Verify `https://topic.aisaoviet.com` 200/cert, login, topics/summaries/saved sources/notifications; check Traefik logs for conflicting router on same Host (V5 router must be disabled/removed only from V5 project config or by changing V5 host — coordinate carefully; V5 containers stay running for rollback if we instead retarget V5's router? Safest: temporarily stop V5 frontend/router containers — volumes untouched — so Traefik drops V5 router; keep Postgres/api/worker/searxng containers running. Record exact action in `09-deploy-record.md`.)
6. Keep V5 containers/volumes ≥7 days.

## 7. Rollback

- **Before cutover**: `docker compose -f docker-compose.v6.yml down` (removes only V6 project containers; volumes kept). V5 untouched.
- **After cutover**: re-enable V5 route (start V5 frontend container again / restore its labels), revert V6 `topic.aisaoviet.com` label, restart V6 web; V5 Postgres still has frozen data from cutover (writes after cutover in V6 would need re-export/import if rolling back with data — document delta window). Keep both DBs; never delete V5 volumes.
- **V6 data restore**: stop V6 web, copy `db.db.v5migrate-<stamp>.bak` or daily backup over `/data/db.db` (remove `-wal`/`-shm`), start stack, verify health. Drill recorded in `09-deploy-record.md`.
- **Migration tool failure**: tool runs in transaction and exits 1; DB unchanged; restore backup if partial external change.

## 8. Routine maintenance

- Add admin model price row **before** selecting a new model id (unknown price = 0 risk, SEC-09 residual).
- Rotate `OPENAI_API_KEY`/`APIFY_TOKEN` by editing V6 `.env` (mode 600) and `docker compose up -d web`.
- Upgrade V6: build new image, `docker load`, `docker compose up -d web`; migrations run at container start; backup first.
- V6 source offer: `/source` page + archive served from `apps/web/public/agpl/` (AGPL-3.0 corresponding source; see `09-deploy-record.md`).
- Never commit `.env`, dumps, backups, screenshots with secrets, or logs with tokens.

#!/usr/bin/env bash
# Daily online backup of the Karakeep V6 SQLite DB (project stack karakeep-v6).
# Runs on the VPS as khaidinh from crontab. Writes compressed host copies to
# ~/backups/karakeep-v6/ (mode 600), keeps 14 days, never stops the container.
set -euo pipefail
umask 077

CONTAINER="karakeep-v6-web-1"
HOST_DIR="${HOME}/backups/karakeep-v6"
LOG="${HOME}/sites/hub.aisaoviet.com/backups/v6-backup.log"
STAMP="$(date -u +%Y%m%dT%H%M%SZ)"
NAME="karakeep-v6-db-${STAMP}.db"

mkdir -p "$HOST_DIR"
log() { printf '%s %s\n' "$(date -u +%FT%TZ)" "$*" >>"$LOG"; }
trap 'log "FAIL exit=$? line=$LINENO"; exit 1' ERR

docker exec "$CONTAINER" mkdir -p /data/backups
docker exec "$CONTAINER" node -e '
const D = require("/db_migrations/node_modules/better-sqlite3");
const fs = require("fs");
const name = process.argv[1];
const dest = "/data/backups/" + name;
if (fs.existsSync(dest)) fs.unlinkSync(dest);
const db = new D("/data/db.db", { timeout: 15000 });
db.exec("VACUUM INTO \x27" + dest.replace(/\x27/g, "\x27\x27") + "\x27");
db.close();
const check = new D(dest, { readonly: true });
const ok = check.prepare("PRAGMA integrity_check").get();
check.close();
if (!ok || ok.integrity_check !== "ok") throw new Error("integrity_check failed: " + JSON.stringify(ok));
' "$NAME"

docker cp "$CONTAINER:/data/backups/$NAME" "$HOST_DIR/$NAME"
gzip -9 "$HOST_DIR/$NAME"
gzip -t "$HOST_DIR/$NAME.gz"
chmod 600 "$HOST_DIR/$NAME.gz"
docker exec "$CONTAINER" rm -f "/data/backups/$NAME"
docker exec "$CONTAINER" sh -c 'find /data/backups -maxdepth 1 -name "karakeep-v6-db-*.db" -mtime +2 -delete'

# Host retention: keep 14 days.
find "$HOST_DIR" -maxdepth 1 -name 'karakeep-v6-db-*.db.gz' -mtime +13 -delete

SIZE="$(stat -c%s "$HOST_DIR/$NAME.gz")"
log "OK ${NAME}.gz ${SIZE} bytes"

#!/usr/bin/env bash
# Export V5 Postgres public tables as one JSON document, read-only.
# Usage: tools/v5-migration/export-v5.sh <ssh-host> [container] > dump.json
# The dump contains emails and password hashes: keep it mode 600, never commit it.
set -euo pipefail

HOST="${1:?usage: export-v5.sh <ssh-host> [container]}"
CONTAINER="${2:-topic-scanner-postgres-1}"

umask 077

{
  printf "docker exec -i '%s' sh -c 'psql -U \"\$POSTGRES_USER\" -d \"\$POSTGRES_DB\" -v ON_ERROR_STOP=1 -At' <<'PSQL'\n" "$CONTAINER"
  cat <<'PSQL'
WITH tables AS (
  SELECT 'users' AS name, (SELECT coalesce(json_agg(t ORDER BY id), '[]'::json) FROM users t) AS rows
  UNION ALL SELECT 'topics', (SELECT coalesce(json_agg(t ORDER BY id), '[]'::json) FROM topics t)
  UNION ALL SELECT 'topic_shares', (SELECT coalesce(json_agg(t ORDER BY topic_id, user_id), '[]'::json) FROM topic_shares t)
  UNION ALL SELECT 'topic_views', (SELECT coalesce(json_agg(t ORDER BY user_id, topic_id), '[]'::json) FROM topic_views t)
  UNION ALL SELECT 'documents', (SELECT coalesce(json_agg(t ORDER BY id), '[]'::json) FROM (SELECT id, canonical_url, url, source, domain, title, text, published_at, author, content_hash, full_text, etag, last_modified, fetched_at, published_date_only FROM documents) t)
  UNION ALL SELECT 'document_snapshots', (SELECT coalesce(json_agg(t ORDER BY id), '[]'::json) FROM (SELECT id, document_id, version, content_hash, url, source, domain, title, author, published_at, published_date_only, text, full_text, fetched_at, created_at FROM document_snapshots) t)
  UNION ALL SELECT 'topic_documents', (SELECT coalesce(json_agg(t ORDER BY id), '[]'::json) FROM topic_documents t)
  UNION ALL SELECT 'topic_seen_urls', (SELECT coalesce(json_agg(t ORDER BY id), '[]'::json) FROM topic_seen_urls t)
  UNION ALL SELECT 'scans', (SELECT coalesce(json_agg(t ORDER BY id), '[]'::json) FROM scans t)
  UNION ALL SELECT 'scan_documents', (SELECT coalesce(json_agg(t ORDER BY scan_id, document_id), '[]'::json) FROM scan_documents t)
  UNION ALL SELECT 'summaries', (SELECT coalesce(json_agg(t ORDER BY id), '[]'::json) FROM summaries t)
  UNION ALL SELECT 'extractions', (SELECT coalesce(json_agg(t ORDER BY id), '[]'::json) FROM extractions t)
  UNION ALL SELECT 'extraction_attempts', (SELECT coalesce(json_agg(t ORDER BY id), '[]'::json) FROM extraction_attempts t)
  UNION ALL SELECT 'usage', (SELECT coalesce(json_agg(t ORDER BY id), '[]'::json) FROM usage t)
  UNION ALL SELECT 'app_settings', (SELECT coalesce(json_agg(t ORDER BY key), '[]'::json) FROM app_settings t)
  UNION ALL SELECT 'source_configs', (SELECT coalesce(json_agg(t ORDER BY name), '[]'::json) FROM source_configs t)
  UNION ALL SELECT 'domain_blocks', (SELECT coalesce(json_agg(t ORDER BY domain), '[]'::json) FROM domain_blocks t)
  UNION ALL SELECT 'youtube_channels', (SELECT coalesce(json_agg(t ORDER BY channel_id), '[]'::json) FROM youtube_channels t)
  UNION ALL SELECT 'user_quotas', (SELECT coalesce(json_agg(t ORDER BY user_id), '[]'::json) FROM user_quotas t)
  UNION ALL SELECT 'input_archives', (SELECT coalesce(json_agg(t ORDER BY id), '[]'::json) FROM input_archives t)
  UNION ALL SELECT 'saved_sources', (SELECT coalesce(json_agg(t ORDER BY id), '[]'::json) FROM saved_sources t)
  UNION ALL SELECT 'annotations', (SELECT coalesce(json_agg(t ORDER BY id), '[]'::json) FROM (SELECT id, owner_id, saved_source_id, document_id, snapshot_id, kind, body, quote, char_start, char_end, created_at, updated_at FROM annotations) t)
  UNION ALL SELECT 'notifications', (SELECT coalesce(json_agg(t ORDER BY id), '[]'::json) FROM notifications t)
  UNION ALL SELECT 'audit_logs', (SELECT coalesce(json_agg(t ORDER BY id), '[]'::json) FROM audit_logs t)
  UNION ALL SELECT 'analytics_events', (SELECT coalesce(json_agg(t ORDER BY id), '[]'::json) FROM analytics_events t)
)
SELECT json_build_object('version', 5, 'exported_at', now(), 'tables', (SELECT json_object_agg(name, rows) FROM tables))::text;
PSQL
  printf "PSQL\n"
} | ssh -o BatchMode=yes "$HOST" 'sh -s'

/** Analytics event names accepted by the V6 topic scanner. Anything else is dropped. */
export const ANALYTICS_EVENTS = new Set([
  "topic_created",
  "topic_previewed",
  "scan_started",
  "scan_finished",
  "scan_failed",
  "format_requested",
  "saved_source_created",
  "saved_source_deleted",
  "annotation_created",
  "share_set",
  "budget_blocked",
  "notification_read",
  "login",
  "search",
  "related_run_started",
  "related_run_finished",
  "related_item_saved",
  "related_watch_updated",
]);

/** Property keys allowed on analytics events. Everything else is dropped so PII
 * (raw input, emails, URLs with tokens) can never enter analytics. */
export const ALLOWED_PROP_KEYS = new Set([
  "route",
  "month",
  "format",
  "status",
  "source",
  "result_count",
  "sharee_count",
  "mode",
  "from",
  "kind",
  "trigger",
  "subject_kind",
]);

/** Strip unknown keys and non-primitive values, truncating strings to 200 chars. */
export function sanitizeAnalyticsProps(
  props: Record<string, unknown> = {},
): Record<string, unknown> {
  const clean: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(props)) {
    if (!ALLOWED_PROP_KEYS.has(key)) continue;
    if (
      typeof value === "string" ||
      typeof value === "number" ||
      typeof value === "boolean"
    ) {
      clean[key] = typeof value === "string" ? value.slice(0, 200) : value;
    }
  }
  return clean;
}

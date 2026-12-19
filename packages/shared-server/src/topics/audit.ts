import type { DB } from "@karakeep/db";
import { schema } from "@karakeep/db";

import { ANALYTICS_EVENTS, sanitizeAnalyticsProps } from "./analyticsAllowlist";

export { ANALYTICS_EVENTS };

export function auditLog(
  db: DB,
  entry: {
    actorUserId?: string | null;
    action: string;
    resourceType: string;
    resourceId?: string | number | null;
    metadata?: Record<string, unknown>;
    requestId?: string | null;
  },
): void {
  db.insert(schema.tsAuditLogs)
    .values({
      actorUserId: entry.actorUserId ?? null,
      action: entry.action,
      resourceType: entry.resourceType,
      resourceId:
        entry.resourceId !== undefined && entry.resourceId !== null
          ? String(entry.resourceId)
          : null,
      metadata: entry.metadata ?? {},
      requestId: entry.requestId ?? null,
      createdAt: new Date(),
    })
    .run();
}

/** Track an allowlisted analytics event. Unknown events and non-allowlisted
 * props are dropped so PII (raw input, emails) can never enter analytics. */
export function trackEvent(
  db: DB,
  event: string,
  props: Record<string, unknown> = {},
  userId?: string | null,
): void {
  if (!ANALYTICS_EVENTS.has(event)) return;
  db.insert(schema.tsAnalyticsEvents)
    .values({
      userId: userId ?? null,
      event,
      props: sanitizeAnalyticsProps(props),
      createdAt: new Date(),
    })
    .run();
}

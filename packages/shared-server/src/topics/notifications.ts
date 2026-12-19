import { and, desc, eq, isNull, sql } from "drizzle-orm";

import type { DB } from "@karakeep/db";
import { schema } from "@karakeep/db";

export function createNotification(
  db: DB,
  input: {
    userId: string;
    topicId?: number | null;
    scanId?: number | null;
    kind:
      | "scan_done"
      | "scan_partial"
      | "scan_failed"
      | "new_points"
      | "budget_alert";
    payload?: Record<string, unknown>;
    dedupeKey?: string | null;
  },
): number | null {
  const inserted = db
    .insert(schema.tsNotifications)
    .values({
      userId: input.userId,
      topicId: input.topicId ?? null,
      scanId: input.scanId ?? null,
      kind: input.kind,
      payload: input.payload ?? {},
      dedupeKey: input.dedupeKey ?? null,
      createdAt: new Date(),
    })
    .onConflictDoNothing()
    .returning({ id: schema.tsNotifications.id })
    .get();
  return inserted?.id ?? null;
}

export function listNotifications(
  db: DB,
  userId: string,
  opts: { unreadOnly?: boolean; limit?: number } = {},
) {
  const limit = Math.min(Math.max(opts.limit ?? 50, 1), 100);
  const conditions = [eq(schema.tsNotifications.userId, userId)];
  if (opts.unreadOnly) conditions.push(isNull(schema.tsNotifications.readAt));
  return db
    .select()
    .from(schema.tsNotifications)
    .where(and(...conditions))
    .orderBy(
      desc(schema.tsNotifications.createdAt),
      desc(schema.tsNotifications.id),
    )
    .limit(limit)
    .all();
}

export function unreadCount(db: DB, userId: string): number {
  const row = db
    .select({ count: sql<number>`count(*)` })
    .from(schema.tsNotifications)
    .where(
      and(
        eq(schema.tsNotifications.userId, userId),
        isNull(schema.tsNotifications.readAt),
      ),
    )
    .get();
  return Number(row?.count ?? 0);
}

export function markNotificationRead(
  db: DB,
  userId: string,
  id: number,
  read = true,
): boolean {
  const row = db
    .update(schema.tsNotifications)
    .set({ readAt: read ? new Date() : null })
    .where(
      and(
        eq(schema.tsNotifications.id, id),
        eq(schema.tsNotifications.userId, userId),
      ),
    )
    .returning({ id: schema.tsNotifications.id })
    .get();
  return Boolean(row);
}

export function markAllRead(db: DB, userId: string): number {
  const rows = db
    .update(schema.tsNotifications)
    .set({ readAt: new Date() })
    .where(
      and(
        eq(schema.tsNotifications.userId, userId),
        isNull(schema.tsNotifications.readAt),
      ),
    )
    .returning({ id: schema.tsNotifications.id })
    .all();
  return rows.length;
}

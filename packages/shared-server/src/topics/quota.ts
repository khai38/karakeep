import { and, count, eq, gte } from "drizzle-orm";

import type { DB } from "@karakeep/db";
import { schema } from "@karakeep/db";

import { TopicError } from "./topics";

export function getUserQuota(db: DB, userId: string) {
  const row = db
    .select()
    .from(schema.tsUserQuotas)
    .where(eq(schema.tsUserQuotas.userId, userId))
    .get();
  return {
    maxWatched: row?.maxWatched ?? 30,
    manualPerDay: row?.manualPerDay ?? 30,
    minFrequencyHours: row?.minFrequencyHours ?? 1,
  };
}

export function startOfVietnamDay(now = new Date()): Date {
  const vn = new Date(now.getTime() + 7 * 3_600_000);
  return new Date(
    Date.UTC(vn.getUTCFullYear(), vn.getUTCMonth(), vn.getUTCDate()) -
      7 * 3_600_000,
  );
}

export function checkPreviewQuota(
  db: DB,
  userId: string,
  now = new Date(),
): void {
  const limit = 50;
  const row = db
    .select({ count: count() })
    .from(schema.tsUsage)
    .where(
      and(
        eq(schema.tsUsage.userId, userId),
        eq(schema.tsUsage.step, "preview"),
        gte(schema.tsUsage.createdAt, startOfVietnamDay(now)),
      ),
    )
    .get();
  if (Number(row?.count ?? 0) >= limit) {
    throw new TopicError(
      `Bạn đã đạt giới hạn ${limit} lần xem trước trong ngày. Hãy thử lại vào ngày mai.`,
      "RATE_LIMIT",
    );
  }
}

export function checkManualScanQuota(
  db: DB,
  userId: string,
  now = new Date(),
): void {
  const quota = getUserQuota(db, userId);
  const since = startOfVietnamDay(now);
  const row = db
    .select({ count: count() })
    .from(schema.tsScans)
    .where(
      and(
        eq(schema.tsScans.requestedBy, userId),
        eq(schema.tsScans.trigger, "manual"),
        gte(schema.tsScans.createdAt, since),
      ),
    )
    .get();
  if (Number(row?.count ?? 0) >= quota.manualPerDay) {
    throw new TopicError(
      "Bạn đã đạt giới hạn số lần quét thủ công trong ngày. Hãy thử lại vào ngày mai.",
      "RATE_LIMIT",
    );
  }
}

export function checkWatchedQuota(db: DB, userId: string): void {
  const quota = getUserQuota(db, userId);
  const row = db
    .select({ count: count() })
    .from(schema.tsTopics)
    .where(
      and(
        eq(schema.tsTopics.ownerId, userId),
        eq(schema.tsTopics.mode, "watch"),
        eq(schema.tsTopics.status, "active"),
      ),
    )
    .get();
  if (Number(row?.count ?? 0) >= quota.maxWatched) {
    throw new TopicError(
      `Bạn đã đạt giới hạn ${quota.maxWatched} chủ đề theo dõi. Hãy dừng bớt một chủ đề trước.`,
      "BAD_REQUEST",
    );
  }
}

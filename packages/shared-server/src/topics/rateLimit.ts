import { and, eq, lt, sql } from "drizzle-orm";

import type { DB } from "@karakeep/db";
import { schema } from "@karakeep/db";

export type TopicRateLimitAction =
  | "preview"
  | "scan"
  | "create"
  | "copy"
  | "format";

const LIMITS: Record<
  TopicRateLimitAction,
  { windowMs: number; max: number; label: string }
> = {
  preview: { windowMs: 60_000, max: 5, label: "xem trước chủ đề" },
  scan: { windowMs: 60_000, max: 10, label: "quét chủ đề" },
  create: { windowMs: 60_000, max: 10, label: "tạo chủ đề" },
  copy: { windowMs: 60_000, max: 10, label: "sao chép chủ đề" },
  format: { windowMs: 60_000, max: 5, label: "tạo định dạng tổng hợp" },
};

export class TopicRateLimitError extends Error {
  status = 429;
  retryAfterSeconds: number;
  constructor(retryAfterSeconds: number, label: string) {
    super(
      `Bạn thao tác ${label} quá nhanh. Vui lòng thử lại sau ${retryAfterSeconds} giây.`,
    );
    this.name = "TopicRateLimitError";
    this.retryAfterSeconds = retryAfterSeconds;
  }
}

export function enforceTopicRateLimitSync(
  db: DB,
  userId: string,
  action: TopicRateLimitAction,
  nowMs: number = Date.now(),
): void {
  const limit = LIMITS[action];
  const bucket = Math.floor(nowMs / limit.windowMs);
  db.delete(schema.tsRateLimits)
    .where(lt(schema.tsRateLimits.bucket, bucket - 1))
    .run();
  db.insert(schema.tsRateLimits)
    .values({ userId, action, bucket, count: 1 })
    .onConflictDoUpdate({
      target: [
        schema.tsRateLimits.userId,
        schema.tsRateLimits.action,
        schema.tsRateLimits.bucket,
      ],
      set: { count: sql`${schema.tsRateLimits.count} + 1` },
    })
    .run();
  const row = db
    .select({ count: schema.tsRateLimits.count })
    .from(schema.tsRateLimits)
    .where(
      and(
        eq(schema.tsRateLimits.userId, userId),
        eq(schema.tsRateLimits.action, action),
        eq(schema.tsRateLimits.bucket, bucket),
      ),
    )
    .get();
  if ((row?.count ?? 0) > limit.max) {
    const retryAfter = Math.max(
      1,
      Math.ceil(((bucket + 1) * limit.windowMs - nowMs) / 1000),
    );
    throw new TopicRateLimitError(retryAfter, limit.label);
  }
}

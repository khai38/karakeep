import { TRPCError } from "@trpc/server";
import { and, eq, ne } from "drizzle-orm";
import { z } from "zod";

import { schema } from "@karakeep/db";
import {
  BudgetExhaustedError,
  TopicArchiveQueue,
  TopicFormatQueue,
  TopicScanQueue,
  auditLog,
  library,
  quota,
  requireBudgetSync,
  searchTopicScanner,
  topics,
  trackEvent,
} from "@karakeep/shared-server";

import { authedProcedure, router } from "../index";

function mapError(err: unknown): never {
  if (err instanceof TRPCError) throw err;
  if (err instanceof BudgetExhaustedError) {
    throw new TRPCError({ code: "TOO_MANY_REQUESTS", message: err.message });
  }
  if (err instanceof topics.TopicRateLimitError) {
    throw new TRPCError({ code: "TOO_MANY_REQUESTS", message: err.message });
  }
  if (err instanceof topics.TopicError) {
    const code =
      err.code === "NOT_FOUND"
        ? "NOT_FOUND"
        : err.code === "FORBIDDEN"
          ? "FORBIDDEN"
          : err.code === "CONFLICT"
            ? "CONFLICT"
            : err.code === "BUDGET" || err.code === "RATE_LIMIT"
              ? "TOO_MANY_REQUESTS"
              : "BAD_REQUEST";
    throw new TRPCError({ code, message: err.message });
  }
  if (err instanceof library.LibraryError) {
    throw new TRPCError({
      code:
        err.code === "BAD_REQUEST"
          ? "BAD_REQUEST"
          : err.code === "CONFLICT"
            ? "CONFLICT"
            : "NOT_FOUND",
      message: err.message,
    });
  }
  if (err instanceof Error && err.name === "TopicLlmError") {
    throw new TRPCError({
      code: "INTERNAL_SERVER_ERROR",
      message: err.message,
    });
  }
  throw err;
}

async function wrap<T>(fn: () => T | Promise<T>): Promise<T> {
  try {
    return await fn();
  } catch (err) {
    mapError(err);
  }
}

const frequencySchema = z.union([z.literal(1), z.literal(6), z.literal(24)]);
const watchDaysSchema = z.union([z.literal(3), z.literal(7), z.literal(30)]);

async function createQueuedScan(
  ctx: { db: typeof import("@karakeep/db").db; user: { id: string } },
  topicId: number,
  trigger: "manual" | "schedule" | "broaden",
) {
  if (trigger === "manual") {
    quota.checkManualScanQuota(ctx.db, ctx.user.id);
    try {
      requireBudgetSync(ctx.db, "scan");
    } catch (err) {
      mapError(err);
    }
  }
  const now = new Date();
  const scan = ctx.db
    .insert(schema.tsScans)
    .values({
      topicId,
      trigger,
      requestedBy: ctx.user.id,
      status: "queued",
      createdAt: now,
    })
    .returning()
    .get();
  try {
    await TopicScanQueue.enqueue(
      { scanId: scan.id },
      { idempotencyKey: `topic-scan-${scan.id}` },
    );
  } catch (err) {
    ctx.db
      .update(schema.tsScans)
      .set({
        status: "failed",
        error: "Không xếp được hàng đợi quét",
        finishedAt: new Date(),
      })
      .where(eq(schema.tsScans.id, scan.id))
      .run();
    throw err;
  }
  return scan;
}

export const topicsAppRouter = router({
  preview: authedProcedure
    .input(z.object({ raw_input: z.string().min(1).max(topics.MAX_RAW_INPUT) }))
    .mutation(async ({ ctx, input }) =>
      wrap(() => {
        topics.enforceTopicRateLimitSync(ctx.db, ctx.user.id, "preview");
        quota.checkPreviewQuota(ctx.db, ctx.user.id);
        return topics.previewTopic(ctx.db, input.raw_input, {
          userId: ctx.user.id,
        });
      }),
    ),

  list: authedProcedure.query(async ({ ctx }) =>
    wrap(() => topics.listTopics(ctx.db, ctx.user.id)),
  ),

  get: authedProcedure
    .input(z.object({ id: z.number().int().positive() }))
    .query(async ({ ctx, input }) =>
      wrap(() => library.topicDetail(ctx.db, { id: ctx.user.id }, input.id)),
    ),

  markSeen: authedProcedure
    .input(z.object({ id: z.number().int().positive() }))
    .mutation(async ({ ctx, input }) =>
      wrap(() => {
        topics.requireTopicAccess(ctx.db, input.id, ctx.user.id);
        topics.markTopicSeen(ctx.db, ctx.user.id, input.id);
        return { ok: true };
      }),
    ),

  create: authedProcedure
    .input(
      z.object({
        raw_input: z.string().min(1).max(topics.MAX_RAW_INPUT),
        brief: z.unknown(),
        time_window: z.enum(["24h", "7d", "30d", "all"]).default("7d"),
        mode: z.enum(["once", "watch"]).default("once"),
        frequency_hours: frequencySchema.nullable().optional(),
        watch_days: watchDaysSchema.nullable().optional(),
        visibility: z.enum(["private", "community"]).optional(),
      }),
    )
    .mutation(async ({ ctx, input }) =>
      wrap(async () => {
        topics.enforceTopicRateLimitSync(ctx.db, ctx.user.id, "create");
        if (input.mode === "watch")
          quota.checkWatchedQuota(ctx.db, ctx.user.id);
        quota.checkManualScanQuota(ctx.db, ctx.user.id);
        try {
          requireBudgetSync(ctx.db, "scan");
        } catch (err) {
          mapError(err);
        }
        const topic = await topics.createTopic(
          ctx.db,
          { id: ctx.user.id },
          input,
        );
        let scan;
        try {
          scan = await createQueuedScan(ctx, topic.id, "manual");
        } catch (err) {
          try {
            topics.deleteTopic(ctx.db, { id: ctx.user.id }, topic.id);
          } catch {
            // best effort cleanup of the orphaned topic
          }
          throw err;
        }
        for (const archive of topics.listPendingTopicArchives(
          ctx.db,
          topic.id,
        )) {
          try {
            await TopicArchiveQueue.enqueue(
              { archiveId: archive.id },
              { idempotencyKey: `topic-archive-${archive.id}` },
            );
          } catch (err) {
            ctx.db
              .update(schema.tsInputArchives)
              .set({
                status: "failed",
                error: "Không xếp được hàng đợi lưu bản gốc",
                attempts: archive.attempts + 1,
              })
              .where(eq(schema.tsInputArchives.id, archive.id))
              .run();
            console.error(
              `Failed to enqueue topic archive ${archive.id}:`,
              err,
            );
          }
        }
        return { topic, scan };
      }),
    ),

  update: authedProcedure
    .input(
      z.object({
        id: z.number().int().positive(),
        status: z.enum(["active", "stopped"]).optional(),
        frequency_hours: frequencySchema.nullable().optional(),
        watch_days: watchDaysSchema.nullable().optional(),
        queries: z.array(z.string().max(200)).max(100).optional(),
        visibility: z.enum(["private", "community"]).optional(),
      }),
    )
    .mutation(async ({ ctx, input }) =>
      wrap(() => {
        const { id, ...rest } = input;
        return topics.updateTopic(ctx.db, { id: ctx.user.id }, id, rest);
      }),
    ),

  retryArchive: authedProcedure
    .input(z.object({ archiveId: z.number().int().positive() }))
    .mutation(async ({ ctx, input }) =>
      wrap(async () => {
        topics.enforceTopicRateLimitSync(ctx.db, ctx.user.id, "archive_retry");
        const archive = topics.prepareTopicArchiveRetry(
          ctx.db,
          { id: ctx.user.id },
          input.archiveId,
        );
        try {
          await TopicArchiveQueue.enqueue(
            { archiveId: archive.id },
            {
              idempotencyKey: `topic-archive-retry-${archive.id}-${Date.now()}`,
            },
          );
        } catch (err) {
          ctx.db
            .update(schema.tsInputArchives)
            .set({
              status: "failed",
              error: "Không xếp được hàng đợi lưu bản gốc",
              attempts: archive.attempts + 1,
            })
            .where(eq(schema.tsInputArchives.id, archive.id))
            .run();
          throw err;
        }
        return archive;
      }),
    ),

  delete: authedProcedure
    .input(z.object({ id: z.number().int().positive() }))
    .mutation(async ({ ctx, input }) =>
      wrap(() => {
        topics.deleteTopic(ctx.db, { id: ctx.user.id }, input.id);
        return { ok: true };
      }),
    ),

  scan: authedProcedure
    .input(z.object({ id: z.number().int().positive() }))
    .mutation(async ({ ctx, input }) =>
      wrap(async () => {
        topics.enforceTopicRateLimitSync(ctx.db, ctx.user.id, "scan");
        const access = topics.requireTopicAccess(ctx.db, input.id, ctx.user.id);
        if (!access.isOwner)
          throw new topics.TopicError(
            "Bạn chỉ có quyền đọc chủ đề này",
            "FORBIDDEN",
          );
        const scan = await createQueuedScan(ctx, input.id, "manual");
        auditLog(ctx.db, {
          actorUserId: ctx.user.id,
          action: "scan.enqueue",
          resourceType: "scan",
          resourceId: scan.id,
          metadata: { topic_id: input.id },
        });
        return scan;
      }),
    ),

  format: authedProcedure
    .input(
      z.object({
        scan_id: z.number().int().positive(),
        format: z.enum(["timeline", "viewpoints", "article"]),
      }),
    )
    .mutation(async ({ ctx, input }) =>
      wrap(async () => {
        topics.enforceTopicRateLimitSync(ctx.db, ctx.user.id, "format");
        const scan = ctx.db
          .select()
          .from(schema.tsScans)
          .where(eq(schema.tsScans.id, input.scan_id))
          .get();
        if (!scan)
          throw new topics.TopicError("Không tìm thấy lần quét", "NOT_FOUND");
        const access = topics.requireTopicAccess(
          ctx.db,
          scan.topicId,
          ctx.user.id,
        );
        const existing = ctx.db
          .select()
          .from(schema.tsSummaries)
          .where(
            and(
              eq(schema.tsSummaries.scanId, scan.id),
              eq(schema.tsSummaries.format, input.format),
            ),
          )
          .get();
        if (existing)
          return { status: "done" as const, summaryId: existing.id };
        if (!access.isOwner)
          throw new topics.TopicError(
            "Bạn chỉ có quyền đọc chủ đề này",
            "FORBIDDEN",
          );
        try {
          requireBudgetSync(ctx.db, "format");
        } catch (err) {
          mapError(err);
        }
        trackEvent(
          ctx.db,
          "format_requested",
          { format: input.format },
          ctx.user.id,
        );
        const jobId = await TopicFormatQueue.enqueue(
          { scanId: scan.id, format: input.format, userId: ctx.user.id },
          { idempotencyKey: `topic-format-${scan.id}-${input.format}` },
        );
        if (!jobId) {
          const winner = ctx.db
            .select()
            .from(schema.tsSummaries)
            .where(
              and(
                eq(schema.tsSummaries.scanId, scan.id),
                eq(schema.tsSummaries.format, input.format),
              ),
            )
            .get();
          if (winner) return { status: "done" as const, summaryId: winner.id };
        }
        return { status: "queued" as const };
      }),
    ),

  scanSummary: authedProcedure
    .input(z.object({ scan_id: z.number().int().positive() }))
    .query(async ({ ctx, input }) =>
      wrap(() => {
        const scan = ctx.db
          .select()
          .from(schema.tsScans)
          .where(eq(schema.tsScans.id, input.scan_id))
          .get();
        if (!scan)
          throw new topics.TopicError("Không tìm thấy lần quét", "NOT_FOUND");
        topics.requireTopicAccess(ctx.db, scan.topicId, ctx.user.id);
        const summaries = ctx.db
          .select()
          .from(schema.tsSummaries)
          .where(eq(schema.tsSummaries.scanId, scan.id))
          .all();
        return {
          scan,
          summaries: summaries.map((s) => ({
            id: s.id,
            format: s.format,
            content: s.content,
            verifyReport: s.verifyReport,
            model: s.model,
            createdAt: s.createdAt,
          })),
        };
      }),
    ),

  scanHistory: authedProcedure
    .input(z.object({ id: z.number().int().positive() }))
    .query(async ({ ctx, input }) =>
      wrap(() =>
        library.topicScanHistory(ctx.db, { id: ctx.user.id }, input.id),
      ),
    ),

  scanResult: authedProcedure
    .input(z.object({ scan_id: z.number().int().positive() }))
    .query(async ({ ctx, input }) =>
      wrap(() =>
        library.topicScanResult(ctx.db, { id: ctx.user.id }, input.scan_id),
      ),
    ),

  shares: authedProcedure
    .input(z.object({ id: z.number().int().positive() }))
    .query(async ({ ctx, input }) =>
      wrap(() => {
        const access = topics.requireTopicAccess(ctx.db, input.id, ctx.user.id);
        return access.isOwner ? topics.listShares(ctx.db, input.id) : [];
      }),
    ),

  setShares: authedProcedure
    .input(
      z.object({
        id: z.number().int().positive(),
        user_ids: z.array(z.string()).max(500),
      }),
    )
    .mutation(async ({ ctx, input }) =>
      wrap(() =>
        topics.setShares(ctx.db, { id: ctx.user.id }, input.id, input.user_ids),
      ),
    ),

  copy: authedProcedure
    .input(z.object({ id: z.number().int().positive() }))
    .mutation(async ({ ctx, input }) =>
      wrap(async () => {
        topics.enforceTopicRateLimitSync(ctx.db, ctx.user.id, "copy");
        quota.checkManualScanQuota(ctx.db, ctx.user.id);
        try {
          requireBudgetSync(ctx.db, "scan");
        } catch (err) {
          mapError(err);
        }
        const topic = topics.copyTopic(ctx.db, { id: ctx.user.id }, input.id);
        try {
          const scan = await createQueuedScan(ctx, topic.id, "manual");
          return { topic, scan };
        } catch (err) {
          try {
            topics.deleteTopic(ctx.db, { id: ctx.user.id }, topic.id);
          } catch {
            // best effort cleanup of the orphaned topic
          }
          throw err;
        }
      }),
    ),

  export: authedProcedure
    .input(
      z.object({
        id: z.number().int().positive(),
        format: z.enum(["md", "json"]),
      }),
    )
    .query(async ({ ctx, input }) =>
      wrap(() =>
        library.exportTopic(
          ctx.db,
          { id: ctx.user.id },
          input.id,
          input.format,
        ),
      ),
    ),

  search: authedProcedure
    .input(
      z.object({
        q: z.string().min(1).max(300),
        type: z
          .enum(["all", "topic", "document", "summary", "annotation"])
          .default("all"),
        limit: z.number().int().min(1).max(50).default(20),
      }),
    )
    .query(async ({ ctx, input }) =>
      wrap(() => {
        const hits = searchTopicScanner(ctx.db, ctx.user.id, input.q, {
          type: input.type,
          limit: input.limit,
        });
        trackEvent(
          ctx.db,
          "search",
          { result_count: hits.length },
          ctx.user.id,
        );
        return hits;
      }),
    ),

  shareableUsers: authedProcedure.query(async ({ ctx }) =>
    wrap(() =>
      ctx.db
        .select({ id: schema.users.id, name: schema.users.name })
        .from(schema.users)
        .where(ne(schema.users.id, ctx.user.id))
        .orderBy(schema.users.name)
        .all(),
    ),
  ),

  snapshot: authedProcedure
    .input(
      z.object({
        snapshot_id: z.number().int().positive(),
        document_id: z.number().int().positive(),
      }),
    )
    .query(async ({ ctx, input }) =>
      wrap(() =>
        library.readSnapshot(
          ctx.db,
          { id: ctx.user.id },
          input.snapshot_id,
          input.document_id,
        ),
      ),
    ),

  latestSummaries: authedProcedure
    .input(z.object({ topic_id: z.number().int().positive() }))
    .query(async ({ ctx, input }) =>
      wrap(() => {
        const detail = library.topicDetail(
          ctx.db,
          { id: ctx.user.id },
          input.topic_id,
        );
        if (!detail.summaryScan) return { scan: null, summaries: [] };
        return library.topicSummaryForScan(ctx.db, detail.summaryScan.id);
      }),
    ),
});

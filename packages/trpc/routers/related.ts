import { TRPCError } from "@trpc/server";
import { z } from "zod";

import {
  BudgetExhaustedError,
  library,
  related as relatedService,
} from "@karakeep/shared-server";

import { authedProcedure, router } from "../index";

function mapError(err: unknown): never {
  if (err instanceof TRPCError) throw err;
  if (err instanceof BudgetExhaustedError) {
    throw new TRPCError({ code: "TOO_MANY_REQUESTS", message: err.message });
  }
  if (err instanceof relatedService.RelatedError) {
    const code =
      err.code === "NOT_FOUND"
        ? "NOT_FOUND"
        : err.code === "FORBIDDEN"
          ? "FORBIDDEN"
          : err.code === "CONFLICT"
            ? "CONFLICT"
            : err.code === "RATE_LIMIT"
              ? "TOO_MANY_REQUESTS"
              : "BAD_REQUEST";
    throw new TRPCError({ code, message: err.message });
  }
  if (err instanceof library.LibraryError) {
    const code =
      err.code === "BAD_REQUEST"
        ? "BAD_REQUEST"
        : err.code === "CONFLICT"
          ? "CONFLICT"
          : err.code === "FORBIDDEN"
            ? "FORBIDDEN"
            : "NOT_FOUND";
    throw new TRPCError({ code, message: err.message });
  }
  if (err instanceof Error && err.name === "TopicLlmError") {
    throw new TRPCError({
      code: "INTERNAL_SERVER_ERROR",
      message: err.message,
    });
  }
  if (err instanceof Error && err.name === "UnknownModelPriceError") {
    throw new TRPCError({
      code: "PRECONDITION_FAILED",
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

const subjectKindSchema = z.enum(["topic", "saved_source", "bookmark"]);
const subjectIdSchema = z.union([z.string().min(1).max(200), z.number()]);
const frequencySchema = z.union([z.literal(6), z.literal(24), z.literal(72)]);
const lookbackSchema = z.union([z.literal(1), z.literal(7), z.literal(30)]);

export const relatedAppRouter = router({
  get: authedProcedure
    .input(
      z.object({
        subject_kind: subjectKindSchema,
        subject_id: subjectIdSchema,
      }),
    )
    .query(async ({ ctx, input }) =>
      wrap(() => {
        const view = relatedService.getRelatedWatchForSubject(
          ctx.db,
          { id: ctx.user.id },
          { subjectKind: input.subject_kind, subjectId: input.subject_id },
        );
        return {
          ...view,
          limits: {
            manualRunsToday: relatedService.countRecentRelatedRuns(
              ctx.db,
              ctx.user.id,
            ),
            manualDailyLimit: relatedService.RELATED_MANUAL_DAILY_LIMIT,
            maxWatches: relatedService.RELATED_MAX_WATCHES,
            watchCount: relatedService.countRelatedWatches(ctx.db, ctx.user.id),
          },
        };
      }),
    ),

  upsertWatch: authedProcedure
    .input(
      z.object({
        subject_kind: subjectKindSchema,
        subject_id: subjectIdSchema,
        enabled: z.boolean().optional(),
        frequency_hours: frequencySchema.optional(),
        lookback_days: lookbackSchema.optional(),
      }),
    )
    .mutation(async ({ ctx, input }) =>
      wrap(() => {
        const watch = relatedService.upsertRelatedWatch(
          ctx.db,
          { id: ctx.user.id },
          {
            subjectKind: input.subject_kind,
            subjectId: input.subject_id,
            enabled: input.enabled,
            frequencyHours: input.frequency_hours,
            lookbackDays: input.lookback_days,
          },
        );
        return {
          id: watch.id,
          enabled: watch.enabled,
          frequencyHours: watch.frequencyHours,
          lookbackDays: watch.lookbackDays,
          nextRunAt: watch.nextRunAt,
        };
      }),
    ),

  runNow: authedProcedure
    .input(z.object({ watch_id: z.number().int().positive() }))
    .mutation(async ({ ctx, input }) =>
      wrap(() => {
        return relatedService.enqueueRelatedRun(
          ctx.db,
          { id: ctx.user.id },
          { watchId: input.watch_id },
        );
      }),
    ),

  history: authedProcedure
    .input(
      z.object({
        watch_id: z.number().int().positive(),
        limit: z.number().int().min(1).max(50).optional(),
      }),
    )
    .query(async ({ ctx, input }) =>
      wrap(() =>
        relatedService.listRelatedRuns(
          ctx.db,
          { id: ctx.user.id },
          input.watch_id,
          input.limit ?? 20,
        ),
      ),
    ),

  saveItem: authedProcedure
    .input(
      z.object({
        item_id: z.number().int().positive(),
        visibility: z.enum(["private", "community"]).optional(),
      }),
    )
    .mutation(async ({ ctx, input }) =>
      wrap(() => {
        const result = relatedService.createSavedSourceFromRelated(
          ctx.db,
          { id: ctx.user.id },
          input.item_id,
          input.visibility ?? "community",
        );
        return {
          item_id: result.itemId,
          created: result.created,
          saved: {
            id: result.saved.id,
            documentId: result.saved.documentId,
            snapshotId: result.saved.snapshotId,
            visibility: result.saved.visibility,
            origin: result.saved.origin,
            originId: result.saved.originId,
            sharedTopicId: result.saved.sharedTopicId,
          },
        };
      }),
    ),

  dismissItem: authedProcedure
    .input(z.object({ item_id: z.number().int().positive() }))
    .mutation(async ({ ctx, input }) =>
      wrap(() => {
        relatedService.dismissRelatedItem(
          ctx.db,
          { id: ctx.user.id },
          input.item_id,
        );
        return { ok: true };
      }),
    ),
});

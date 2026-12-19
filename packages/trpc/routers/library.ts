import { TRPCError } from "@trpc/server";
import { z } from "zod";

import { library } from "@karakeep/shared-server";

import { authedProcedure, router } from "../index";

function mapLib(err: unknown): never {
  if (err instanceof TRPCError) throw err;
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
  throw err;
}

async function wrap<T>(fn: () => T | Promise<T>): Promise<T> {
  try {
    return await fn();
  } catch (err) {
    mapLib(err);
  }
}

export const libraryAppRouter = router({
  listSaved: authedProcedure
    .input(
      z
        .object({
          cursor: z.number().int().positive().nullable().optional(),
          limit: z.number().int().min(1).max(100).optional(),
        })
        .optional(),
    )
    .query(async ({ ctx, input }) =>
      wrap(() =>
        library.listSavedSources(ctx.db, { id: ctx.user.id }, input ?? {}),
      ),
    ),

  getSaved: authedProcedure
    .input(z.object({ id: z.number().int().positive() }))
    .query(async ({ ctx, input }) =>
      wrap(() => library.getSavedSource(ctx.db, { id: ctx.user.id }, input.id)),
    ),

  createSaved: authedProcedure
    .input(
      z.object({
        document_id: z.number().int().positive(),
        topic_id: z.number().int().positive(),
        visibility: z.enum(["private", "community"]).optional(),
        scan_id: z.number().int().positive().nullable().optional(),
        snapshot_id: z.number().int().positive().nullable().optional(),
      }),
    )
    .mutation(async ({ ctx, input }) =>
      wrap(() =>
        library.createSavedSource(
          ctx.db,
          { id: ctx.user.id },
          {
            documentId: input.document_id,
            topicId: input.topic_id,
            visibility: input.visibility,
            scanId: input.scan_id ?? null,
            snapshotId: input.snapshot_id ?? null,
          },
        ),
      ),
    ),

  saveCopy: authedProcedure
    .input(
      z.object({
        id: z.number().int().positive(),
        visibility: z.enum(["private", "community"]).optional(),
      }),
    )
    .mutation(async ({ ctx, input }) =>
      wrap(() =>
        library.copySavedSource(
          ctx.db,
          { id: ctx.user.id },
          input.id,
          input.visibility,
        ),
      ),
    ),

  setSavedVisibility: authedProcedure
    .input(
      z.object({
        id: z.number().int().positive(),
        visibility: z.enum(["private", "community"]),
      }),
    )
    .mutation(async ({ ctx, input }) =>
      wrap(() =>
        library.setSavedVisibility(
          ctx.db,
          { id: ctx.user.id },
          input.id,
          input.visibility,
        ),
      ),
    ),

  updateSaved: authedProcedure
    .input(
      z.object({ id: z.number().int().positive(), note: z.string().max(5000) }),
    )
    .mutation(async ({ ctx, input }) =>
      wrap(() =>
        library.updateSavedSource(ctx.db, { id: ctx.user.id }, input.id, {
          note: input.note,
        }),
      ),
    ),

  deleteSaved: authedProcedure
    .input(z.object({ id: z.number().int().positive() }))
    .mutation(async ({ ctx, input }) =>
      wrap(() => {
        library.deleteSavedSource(ctx.db, { id: ctx.user.id }, input.id);
        return { ok: true };
      }),
    ),

  createAnnotation: authedProcedure
    .input(
      z.object({
        saved_source_id: z.number().int().positive().nullable().optional(),
        document_id: z.number().int().positive(),
        snapshot_id: z.number().int().positive().nullable().optional(),
        kind: z.enum(["note", "highlight"]),
        body: z.string().max(10_000).optional(),
        quote: z.string().max(20_000).nullable().optional(),
        char_start: z.number().int().nonnegative().nullable().optional(),
        char_end: z.number().int().positive().nullable().optional(),
      }),
    )
    .mutation(async ({ ctx, input }) =>
      wrap(() =>
        library.createAnnotation(
          ctx.db,
          { id: ctx.user.id },
          {
            savedSourceId: input.saved_source_id ?? null,
            documentId: input.document_id,
            snapshotId: input.snapshot_id ?? null,
            kind: input.kind,
            body: input.body,
            quote: input.quote ?? null,
            charStart: input.char_start ?? null,
            charEnd: input.char_end ?? null,
          },
        ),
      ),
    ),

  updateAnnotation: authedProcedure
    .input(
      z.object({
        id: z.number().int().positive(),
        body: z.string().max(10_000),
      }),
    )
    .mutation(async ({ ctx, input }) =>
      wrap(() =>
        library.updateAnnotation(
          ctx.db,
          { id: ctx.user.id },
          input.id,
          input.body,
        ),
      ),
    ),

  exportSaved: authedProcedure
    .input(
      z.object({
        id: z.number().int().positive(),
        format: z.enum(["md", "json"]),
      }),
    )
    .query(async ({ ctx, input }) =>
      wrap(() =>
        library.exportSavedSource(
          ctx.db,
          { id: ctx.user.id },
          input.id,
          input.format,
        ),
      ),
    ),

  deleteAnnotation: authedProcedure
    .input(z.object({ id: z.number().int().positive() }))
    .mutation(async ({ ctx, input }) =>
      wrap(() => {
        library.deleteAnnotation(ctx.db, { id: ctx.user.id }, input.id);
        return { ok: true };
      }),
    ),
});

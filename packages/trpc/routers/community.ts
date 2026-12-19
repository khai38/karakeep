import { TRPCError } from "@trpc/server";
import { and, desc, eq, isNull, or, sql } from "drizzle-orm";
import { z } from "zod";

import { schema } from "@karakeep/db";
import {
  auditLog,
  library,
  triggerSearchReindex,
} from "@karakeep/shared-server";
import {
  zCommunityFeedItemSchema,
  zCommunityFeedRequestSchema,
} from "@karakeep/shared/types/community";
import { zVisibilitySchema } from "@karakeep/shared/types/bookmarks";

import { authedProcedure, createAdminScopedProcedure, router } from "../index";
import {
  communityBookmarkCondition,
  communityBookmarkDto,
  communityBookmarkTextCondition,
  communityTagCondition,
  likePattern,
} from "../lib/community";
import { Bookmark } from "../models/bookmarks";

const adminCommunity = createAdminScopedProcedure("system");

const tsDate = (value: Date | null | undefined) => value ?? new Date(0);

const zCommunityIdSchema = z.union([z.string(), z.number().int().positive()]);

function memberAuthor(row: {
  id: string;
  name: string | null;
  image: string | null;
}) {
  return {
    id: row.id,
    name: row.name ?? "Thành viên",
    image: row.image ?? null,
  };
}

export const communityAppRouter = router({
  feed: authedProcedure
    .input(zCommunityFeedRequestSchema)
    .output(
      z.object({
        items: z.array(zCommunityFeedItemSchema),
        nextCursor: z.number().int().nullable(),
      }),
    )
    .query(async ({ ctx, input }) => {
      const limit = input.limit;
      const offset = input.offset ?? input.cursor ?? 0;
      const fetchN = offset + limit + 1;
      const q = input.q?.trim() ?? "";
      const pattern = q ? likePattern(q) : null;
      const since = input.sinceDays
        ? new Date(Date.now() - input.sinceDays * 86_400_000)
        : undefined;
      const items: z.infer<typeof zCommunityFeedItemSchema>[] = [];

      if (input.kind === "all" || input.kind === "bookmark") {
        const textCond = q ? communityBookmarkTextCondition(ctx, q) : undefined;
        const rows = await ctx.db
          .select({
            id: schema.bookmarks.id,
            createdAt: schema.bookmarks.createdAt,
          })
          .from(schema.bookmarks)
          .where(
            and(
              communityBookmarkCondition(),
              textCond,
              input.tag ? communityTagCondition(ctx, input.tag) : undefined,
              since
                ? sql`${schema.bookmarks.createdAt} >= ${since}`
                : undefined,
            ),
          )
          .orderBy(desc(schema.bookmarks.createdAt), desc(schema.bookmarks.id))
          .limit(fetchN);
        for (const row of rows) {
          try {
            const bookmark = await communityBookmarkDto(ctx, row.id);
            items.push({
              type: "bookmark",
              createdAt: bookmark.createdAt,
              bookmark,
            });
          } catch {
            // Deleted or hidden between the listing and the DTO load.
          }
        }
      }

      if ((input.kind === "all" || input.kind === "topic") && !input.tag) {
        const rows = await ctx.db
          .select({
            topic: schema.tsTopics,
            owner: {
              id: schema.users.id,
              name: schema.users.name,
              image: schema.users.image,
            },
          })
          .from(schema.tsTopics)
          .innerJoin(schema.users, eq(schema.users.id, schema.tsTopics.ownerId))
          .where(
            and(
              eq(schema.tsTopics.visibility, "community"),
              isNull(schema.tsTopics.communityHiddenAt),
              pattern
                ? or(
                    sql`lower(${schema.tsTopics.title}) LIKE ${pattern}`,
                    sql`lower(coalesce(${schema.tsTopics.searchNorm}, '')) LIKE ${pattern}`,
                  )
                : undefined,
              since
                ? sql`${schema.tsTopics.createdAt} >= ${since.getTime()}`
                : undefined,
            ),
          )
          .orderBy(desc(schema.tsTopics.createdAt), desc(schema.tsTopics.id))
          .limit(fetchN);
        for (const row of rows) {
          const latest = ctx.db
            .select({
              status: schema.tsScans.status,
              createdAt: schema.tsScans.createdAt,
            })
            .from(schema.tsScans)
            .where(eq(schema.tsScans.topicId, row.topic.id))
            .orderBy(desc(schema.tsScans.createdAt), desc(schema.tsScans.id))
            .limit(1)
            .get();
          const brief = (row.topic.brief ?? {}) as {
            summary?: string;
            entities?: string[];
          };
          items.push({
            type: "topic",
            createdAt: tsDate(row.topic.createdAt),
            topic: {
              id: row.topic.id,
              title: row.topic.title,
              summary: brief.summary ?? null,
              entities: Array.isArray(brief.entities) ? brief.entities : [],
              mode: row.topic.mode,
              createdAt: tsDate(row.topic.createdAt),
              updatedAt: tsDate(row.topic.updatedAt),
              author: memberAuthor(row.owner),
              latestScanAt: latest?.createdAt ?? null,
              latestScanStatus: latest?.status ?? null,
            },
          });
        }
      }

      if ((input.kind === "all" || input.kind === "source") && !input.tag) {
        const rows = await ctx.db
          .select({
            saved: schema.tsSavedSources,
            doc: schema.tsDocuments,
            owner: {
              id: schema.users.id,
              name: schema.users.name,
              image: schema.users.image,
            },
          })
          .from(schema.tsSavedSources)
          .innerJoin(
            schema.tsDocuments,
            eq(schema.tsDocuments.id, schema.tsSavedSources.documentId),
          )
          .innerJoin(
            schema.users,
            eq(schema.users.id, schema.tsSavedSources.ownerId),
          )
          .where(
            and(
              eq(schema.tsSavedSources.visibility, "community"),
              isNull(schema.tsSavedSources.communityHiddenAt),
              isNull(schema.tsSavedSources.deletedAt),
              pattern
                ? or(
                    sql`lower(coalesce(${schema.tsDocuments.title}, '')) LIKE ${pattern}`,
                    sql`lower(coalesce(${schema.tsDocuments.domain}, '')) LIKE ${pattern}`,
                    sql`lower(coalesce(${schema.tsDocuments.url}, '')) LIKE ${pattern}`,
                  )
                : undefined,
              since
                ? sql`${schema.tsSavedSources.createdAt} >= ${since.getTime()}`
                : undefined,
            ),
          )
          .orderBy(
            desc(schema.tsSavedSources.createdAt),
            desc(schema.tsSavedSources.id),
          )
          .limit(fetchN);
        for (const row of rows) {
          items.push({
            type: "source",
            createdAt: tsDate(row.saved.createdAt),
            source: {
              id: row.saved.id,
              title: row.doc.title,
              url: row.doc.url,
              domain: row.doc.domain,
              publishedAt: row.doc.publishedAt,
              createdAt: tsDate(row.saved.createdAt),
              author: memberAuthor(row.owner),
            },
          });
        }
      }

      items.sort((a, b) => {
        const diff = b.createdAt.getTime() - a.createdAt.getTime();
        if (diff !== 0) return diff;
        const idA =
          a.type === "bookmark"
            ? a.bookmark.id
            : a.type === "topic"
              ? String(a.topic.id)
              : String(a.source.id);
        const idB =
          b.type === "bookmark"
            ? b.bookmark.id
            : b.type === "topic"
              ? String(b.topic.id)
              : String(b.source.id);
        return idB.localeCompare(idA);
      });
      const page = items.slice(offset, offset + limit);
      return {
        items: page,
        nextCursor: items.length > offset + limit ? offset + limit : null,
      };
    }),

  getTopic: authedProcedure
    .input(z.object({ id: z.number().int().positive() }))
    .query(async ({ ctx, input }) => {
      const row = await ctx.db
        .select({
          topic: schema.tsTopics,
          owner: {
            id: schema.users.id,
            name: schema.users.name,
            image: schema.users.image,
          },
        })
        .from(schema.tsTopics)
        .innerJoin(schema.users, eq(schema.users.id, schema.tsTopics.ownerId))
        .where(
          and(
            eq(schema.tsTopics.id, input.id),
            eq(schema.tsTopics.visibility, "community"),
            isNull(schema.tsTopics.communityHiddenAt),
          ),
        )
        .get();
      if (!row) {
        throw new TRPCError({
          code: "NOT_FOUND",
          message: "Không tìm thấy chủ đề cộng đồng",
        });
      }
      const latestScan = ctx.db
        .select()
        .from(schema.tsScans)
        .where(eq(schema.tsScans.topicId, input.id))
        .orderBy(desc(schema.tsScans.createdAt), desc(schema.tsScans.id))
        .limit(1)
        .get();
      const summaryScan = ctx.db
        .select()
        .from(schema.tsScans)
        .where(
          and(
            eq(schema.tsScans.topicId, input.id),
            sql`${schema.tsScans.status} IN ('done', 'partial')`,
          ),
        )
        .orderBy(desc(schema.tsScans.finishedAt), desc(schema.tsScans.id))
        .limit(1)
        .get();
      const keyPoints = summaryScan
        ? ctx.db
            .select()
            .from(schema.tsSummaries)
            .where(
              and(
                eq(schema.tsSummaries.scanId, summaryScan.id),
                eq(schema.tsSummaries.format, "key_points"),
              ),
            )
            .get()
        : null;
      const brief = (row.topic.brief ?? {}) as {
        summary?: string;
        entities?: string[];
      };
      const documents = summaryScan
        ? ctx.db
            .select({
              refNo: schema.tsTopicDocuments.refNo,
              title: schema.tsDocuments.title,
              url: schema.tsDocuments.url,
              domain: schema.tsDocuments.domain,
              source: schema.tsDocuments.source,
              publishedAt: schema.tsDocuments.publishedAt,
              changeKind: schema.tsScanDocuments.changeKind,
            })
            .from(schema.tsScanDocuments)
            .innerJoin(
              schema.tsDocuments,
              eq(schema.tsDocuments.id, schema.tsScanDocuments.documentId),
            )
            .leftJoin(
              schema.tsTopicDocuments,
              and(
                eq(schema.tsTopicDocuments.topicId, input.id),
                eq(schema.tsTopicDocuments.documentId, schema.tsDocuments.id),
              ),
            )
            .where(eq(schema.tsScanDocuments.scanId, summaryScan.id))
            .all()
        : [];
      return {
        topic: {
          id: row.topic.id,
          title: row.topic.title,
          summary: brief.summary ?? null,
          entities: Array.isArray(brief.entities) ? brief.entities : [],
          queries: row.topic.queries ?? [],
          mode: row.topic.mode,
          createdAt: tsDate(row.topic.createdAt),
          updatedAt: tsDate(row.topic.updatedAt),
          author: memberAuthor(row.owner),
          // raw_input is intentionally never returned for community topics.
        },
        latestScan: latestScan
          ? {
              id: latestScan.id,
              status: latestScan.status,
              createdAt: tsDate(latestScan.createdAt),
              finishedAt: latestScan.finishedAt,
            }
          : null,
        keyPoints: keyPoints
          ? {
              content: keyPoints.content,
              createdAt: tsDate(keyPoints.createdAt),
              model: keyPoints.model,
            }
          : null,
        documents,
      };
    }),

  getSource: authedProcedure
    .input(z.object({ id: z.number().int().positive() }))
    .query(async ({ ctx, input }) => {
      try {
        return library.getSavedSource(ctx.db, { id: ctx.user.id }, input.id);
      } catch (err) {
        if (err instanceof library.LibraryError) {
          throw new TRPCError({ code: "NOT_FOUND", message: err.message });
        }
        throw err;
      }
    }),

  saveSource: authedProcedure
    .input(
      z.object({
        id: z.number().int().positive(),
        visibility: zVisibilitySchema.optional(),
      }),
    )
    .mutation(({ ctx, input }) => {
      try {
        const res = library.copySavedSource(
          ctx.db,
          { id: ctx.user.id },
          input.id,
          input.visibility ?? "community",
        );
        return { id: res.saved.id, created: res.created };
      } catch (err) {
        if (err instanceof library.LibraryError) {
          throw new TRPCError({ code: "NOT_FOUND", message: err.message });
        }
        throw err;
      }
    }),

  setVisibility: authedProcedure
    .input(
      z.object({
        kind: z.enum(["bookmark", "topic", "source"]),
        id: zCommunityIdSchema,
        visibility: zVisibilitySchema,
      }),
    )
    .mutation(async ({ ctx, input }) => {
      if (input.kind === "bookmark") {
        const id = String(input.id);
        const row = ctx.db
          .select()
          .from(schema.bookmarks)
          .where(
            and(
              eq(schema.bookmarks.id, id),
              eq(schema.bookmarks.userId, ctx.user.id),
            ),
          )
          .get();
        if (!row) {
          throw new TRPCError({
            code: "NOT_FOUND",
            message: "Bookmark not found",
          });
        }
        ctx.db
          .update(schema.bookmarks)
          .set({ visibility: input.visibility, modifiedAt: new Date() })
          .where(eq(schema.bookmarks.id, id))
          .run();
        auditLog(ctx.db, {
          actorUserId: ctx.user.id,
          action: "bookmark.visibility_set",
          resourceType: "bookmark",
          resourceId: id,
          metadata: {
            from: row.visibility,
            to: input.visibility,
            source: "community_toggle",
          },
        });
        await triggerSearchReindex(id, { groupId: ctx.user.id });
        return { ok: true };
      }
      if (input.kind === "topic") {
        const id = Number(input.id);
        const row = ctx.db
          .select()
          .from(schema.tsTopics)
          .where(eq(schema.tsTopics.id, id))
          .get();
        if (!row || row.ownerId !== ctx.user.id) {
          throw new TRPCError({
            code: "NOT_FOUND",
            message: "Không tìm thấy chủ đề",
          });
        }
        ctx.db
          .update(schema.tsTopics)
          .set({ visibility: input.visibility, updatedAt: new Date() })
          .where(eq(schema.tsTopics.id, id))
          .run();
        auditLog(ctx.db, {
          actorUserId: ctx.user.id,
          action: "topic.visibility_set",
          resourceType: "topic",
          resourceId: id,
          metadata: { from: row.visibility, to: input.visibility },
        });
        return { ok: true };
      }
      try {
        const res = library.setSavedVisibility(
          ctx.db,
          { id: ctx.user.id },
          Number(input.id),
          input.visibility,
        );
        return { ok: true, visibility: res.visibility };
      } catch (err) {
        if (err instanceof library.LibraryError) {
          throw new TRPCError({ code: "NOT_FOUND", message: err.message });
        }
        throw err;
      }
    }),

  adminSetHidden: adminCommunity
    .input(
      z.object({
        kind: z.enum(["bookmark", "topic", "source"]),
        id: zCommunityIdSchema,
        hidden: z.boolean(),
        reason: z.string().max(500).optional(),
      }),
    )
    .mutation(({ ctx, input }) => {
      const hiddenAt = input.hidden ? new Date() : null;
      const hiddenBy = input.hidden ? ctx.user.id : null;
      const reason = input.hidden ? (input.reason ?? null) : null;
      if (input.kind === "bookmark") {
        const id = String(input.id);
        const row = ctx.db
          .select({ id: schema.bookmarks.id })
          .from(schema.bookmarks)
          .where(eq(schema.bookmarks.id, id))
          .get();
        if (!row) {
          throw new TRPCError({
            code: "NOT_FOUND",
            message: "Bookmark not found",
          });
        }
        ctx.db
          .update(schema.bookmarks)
          .set({
            communityHiddenAt: hiddenAt,
            communityHiddenBy: hiddenBy,
            communityHiddenReason: reason,
          })
          .where(eq(schema.bookmarks.id, id))
          .run();
        auditLog(ctx.db, {
          actorUserId: ctx.user.id,
          action: input.hidden ? "community.hide" : "community.unhide",
          resourceType: "bookmark",
          resourceId: id,
          metadata: { reason },
        });
        return { ok: true };
      }
      const id = Number(input.id);
      if (input.kind === "topic") {
        const row = ctx.db
          .select({ id: schema.tsTopics.id })
          .from(schema.tsTopics)
          .where(eq(schema.tsTopics.id, id))
          .get();
        if (!row) {
          throw new TRPCError({
            code: "NOT_FOUND",
            message: "Không tìm thấy chủ đề",
          });
        }
        ctx.db
          .update(schema.tsTopics)
          .set({
            communityHiddenAt: hiddenAt,
            communityHiddenBy: hiddenBy,
            communityHiddenReason: reason,
          })
          .where(eq(schema.tsTopics.id, id))
          .run();
        auditLog(ctx.db, {
          actorUserId: ctx.user.id,
          action: input.hidden ? "community.hide" : "community.unhide",
          resourceType: "topic",
          resourceId: id,
          metadata: { reason },
        });
        return { ok: true };
      }
      const row = ctx.db
        .select({ id: schema.tsSavedSources.id })
        .from(schema.tsSavedSources)
        .where(eq(schema.tsSavedSources.id, id))
        .get();
      if (!row) {
        throw new TRPCError({
          code: "NOT_FOUND",
          message: "Không tìm thấy nguồn đã lưu",
        });
      }
      ctx.db
        .update(schema.tsSavedSources)
        .set({
          communityHiddenAt: hiddenAt,
          communityHiddenBy: hiddenBy,
          communityHiddenReason: reason,
          updatedAt: new Date(),
        })
        .where(eq(schema.tsSavedSources.id, id))
        .run();
      auditLog(ctx.db, {
        actorUserId: ctx.user.id,
        action: input.hidden ? "community.hide" : "community.unhide",
        resourceType: "saved_source",
        resourceId: id,
        metadata: { reason },
      });
      return { ok: true };
    }),

  adminDelete: adminCommunity
    .input(
      z.object({
        kind: z.enum(["bookmark", "topic", "source"]),
        id: zCommunityIdSchema,
        reason: z.string().max(500).optional(),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      if (input.kind === "bookmark") {
        const id = String(input.id);
        const bookmark = await Bookmark.fromIdAsAdmin(ctx, id, false);
        auditLog(ctx.db, {
          actorUserId: ctx.user.id,
          action: "community.delete",
          resourceType: "bookmark",
          resourceId: id,
          metadata: { reason: input.reason ?? null },
        });
        await bookmark.delete({ asAdmin: true });
        return { ok: true };
      }
      const id = Number(input.id);
      if (input.kind === "topic") {
        const row = ctx.db
          .select({ id: schema.tsTopics.id })
          .from(schema.tsTopics)
          .where(eq(schema.tsTopics.id, id))
          .get();
        if (!row) {
          throw new TRPCError({
            code: "NOT_FOUND",
            message: "Không tìm thấy chủ đề",
          });
        }
        ctx.db.delete(schema.tsTopics).where(eq(schema.tsTopics.id, id)).run();
        auditLog(ctx.db, {
          actorUserId: ctx.user.id,
          action: "community.delete",
          resourceType: "topic",
          resourceId: id,
          metadata: { reason: input.reason ?? null },
        });
        return { ok: true };
      }
      const row = ctx.db
        .select({ id: schema.tsSavedSources.id })
        .from(schema.tsSavedSources)
        .where(
          and(
            eq(schema.tsSavedSources.id, id),
            isNull(schema.tsSavedSources.deletedAt),
          ),
        )
        .get();
      if (!row) {
        throw new TRPCError({
          code: "NOT_FOUND",
          message: "Không tìm thấy nguồn đã lưu",
        });
      }
      ctx.db
        .update(schema.tsSavedSources)
        .set({ deletedAt: new Date(), updatedAt: new Date() })
        .where(eq(schema.tsSavedSources.id, id))
        .run();
      auditLog(ctx.db, {
        actorUserId: ctx.user.id,
        action: "community.delete",
        resourceType: "saved_source",
        resourceId: id,
        metadata: { reason: input.reason ?? null },
      });
      return { ok: true };
    }),

  adminModerationList: adminCommunity.query(({ ctx }) => {
    const hiddenBookmarks = ctx.db
      .select({
        id: schema.bookmarks.id,
        title: schema.bookmarks.title,
        ownerId: schema.bookmarks.userId,
        hiddenAt: schema.bookmarks.communityHiddenAt,
        hiddenReason: schema.bookmarks.communityHiddenReason,
      })
      .from(schema.bookmarks)
      .where(
        and(
          eq(schema.bookmarks.visibility, "community"),
          sql`${schema.bookmarks.communityHiddenAt} IS NOT NULL`,
        ),
      )
      .orderBy(desc(schema.bookmarks.communityHiddenAt))
      .limit(100)
      .all();
    const hiddenTopics = ctx.db
      .select({
        id: schema.tsTopics.id,
        title: schema.tsTopics.title,
        ownerId: schema.tsTopics.ownerId,
        hiddenAt: schema.tsTopics.communityHiddenAt,
        hiddenReason: schema.tsTopics.communityHiddenReason,
      })
      .from(schema.tsTopics)
      .where(
        and(
          eq(schema.tsTopics.visibility, "community"),
          sql`${schema.tsTopics.communityHiddenAt} IS NOT NULL`,
        ),
      )
      .orderBy(desc(schema.tsTopics.communityHiddenAt))
      .limit(100)
      .all();
    const hiddenSources = ctx.db
      .select({
        id: schema.tsSavedSources.id,
        title: schema.tsDocuments.title,
        ownerId: schema.tsSavedSources.ownerId,
        hiddenAt: schema.tsSavedSources.communityHiddenAt,
        hiddenReason: schema.tsSavedSources.communityHiddenReason,
      })
      .from(schema.tsSavedSources)
      .innerJoin(
        schema.tsDocuments,
        eq(schema.tsDocuments.id, schema.tsSavedSources.documentId),
      )
      .where(
        and(
          eq(schema.tsSavedSources.visibility, "community"),
          isNull(schema.tsSavedSources.deletedAt),
          sql`${schema.tsSavedSources.communityHiddenAt} IS NOT NULL`,
        ),
      )
      .orderBy(desc(schema.tsSavedSources.communityHiddenAt))
      .limit(100)
      .all();
    return { hiddenBookmarks, hiddenTopics, hiddenSources };
  }),
});

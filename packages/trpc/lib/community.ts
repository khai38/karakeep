import { and, desc, eq, exists, isNull, ne, or, sql } from "drizzle-orm";

import {
  bookmarkAssets,
  bookmarkLinks,
  bookmarks,
  bookmarkTags,
  bookmarkTexts,
  tagsOnBookmarks,
} from "@karakeep/db/schema";
import { Bookmark } from "../models/bookmarks";
import type { AuthedContext } from "..";

export function communityBookmarkCondition() {
  return and(
    eq(bookmarks.visibility, "community"),
    isNull(bookmarks.communityHiddenAt),
  );
}

function searchTermPattern(q: string): string {
  return `%${q.toLowerCase().replace(/[%_]/g, "").replace(/\s+/g, " ").trim()}%`;
}

export function communityBookmarkTextCondition(
  ctx: AuthedContext,
  text: string,
) {
  const tokens = text
    .toLowerCase()
    .replace(/[%_]/g, "")
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 6);
  if (tokens.length === 0) return undefined;
  const conditions = tokens.map((token) => {
    const term = `%${token}%`;
    return or(
      sql`lower(coalesce(${bookmarks.title}, '')) LIKE ${term}`,
      sql`lower(coalesce(${bookmarks.summary}, '')) LIKE ${term}`,
      exists(
        ctx.db
          .select({ id: bookmarkLinks.id })
          .from(bookmarkLinks)
          .where(
            and(
              eq(bookmarkLinks.id, bookmarks.id),
              or(
                sql`lower(coalesce(${bookmarkLinks.title}, '')) LIKE ${term}`,
                sql`lower(coalesce(${bookmarkLinks.description}, '')) LIKE ${term}`,
                sql`lower(coalesce(${bookmarkLinks.author}, '')) LIKE ${term}`,
              ),
            ),
          ),
      ),
      exists(
        ctx.db
          .select({ id: bookmarkTexts.id })
          .from(bookmarkTexts)
          .where(
            and(
              eq(bookmarkTexts.id, bookmarks.id),
              sql`lower(coalesce(${bookmarkTexts.text}, '')) LIKE ${term}`,
            ),
          ),
      ),
      exists(
        ctx.db
          .select({ id: bookmarkAssets.id })
          .from(bookmarkAssets)
          .where(
            and(
              eq(bookmarkAssets.id, bookmarks.id),
              sql`lower(coalesce(${bookmarkAssets.fileName}, '')) LIKE ${term}`,
            ),
          ),
      ),
      exists(
        ctx.db
          .select()
          .from(tagsOnBookmarks)
          .innerJoin(bookmarkTags, eq(tagsOnBookmarks.tagId, bookmarkTags.id))
          .where(
            and(
              eq(tagsOnBookmarks.bookmarkId, bookmarks.id),
              sql`lower(${bookmarkTags.name}) LIKE ${term}`,
            ),
          ),
      ),
    )!;
  });
  return and(...conditions);
}

export async function searchCommunityBookmarkIds(
  ctx: AuthedContext,
  text: string,
  limit: number,
  offset = 0,
): Promise<string[]> {
  const condition = communityBookmarkTextCondition(ctx, text);
  if (!condition) return [];
  const rows = await ctx.db
    .select({ id: bookmarks.id })
    .from(bookmarks)
    .leftJoin(bookmarkLinks, eq(bookmarkLinks.id, bookmarks.id))
    .leftJoin(bookmarkTexts, eq(bookmarkTexts.id, bookmarks.id))
    .leftJoin(bookmarkAssets, eq(bookmarkAssets.id, bookmarks.id))
    .where(
      and(
        communityBookmarkCondition(),
        ne(bookmarks.userId, ctx.user.id),
        condition,
      ),
    )
    .orderBy(desc(bookmarks.createdAt), desc(bookmarks.id))
    .limit(limit)
    .offset(offset);
  return rows.map((r) => r.id);
}

export async function communityBookmarkDto(
  ctx: AuthedContext,
  bookmarkId: string,
) {
  const bookmark = await Bookmark.fromId(ctx, bookmarkId, false);
  const dto = bookmark.asZBookmark();
  const author = await Bookmark.authorFor(ctx.db, dto.userId);
  return {
    ...dto,
    // Community views never expose private annotations or owner state.
    note: null,
    archived: false,
    favourited: false,
    communityHiddenAt: null,
    author,
  };
}

export function communityTagCondition(ctx: AuthedContext, tag: string) {
  return exists(
    ctx.db
      .select()
      .from(tagsOnBookmarks)
      .innerJoin(bookmarkTags, eq(tagsOnBookmarks.tagId, bookmarkTags.id))
      .where(
        and(
          eq(tagsOnBookmarks.bookmarkId, bookmarks.id),
          sql`lower(${bookmarkTags.name}) = ${tag.toLowerCase()}`,
        ),
      ),
  );
}

export function likePattern(q: string) {
  return searchTermPattern(q);
}

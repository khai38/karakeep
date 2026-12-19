import { z } from "zod";

import { BookmarkTypes, ZBookmark } from "../types/bookmarks";
import { ZBookmarkList } from "../types/lists";
import { escapeHtml } from "../utils/htmlUtils";
import { isAllowedBookmarkUrl } from "../utils/url";

export const zExportListSchema = z.object({
  id: z.string(),
  name: z.string(),
  description: z.string().nullable(),
  icon: z.string(),
  type: z.enum(["manual", "smart"]),
  query: z.string().nullable(),
  parentId: z.string().nullable(),
});

const zExportVisibility = z.enum(["private", "community"]);

export const zExportTsDocumentSchema = z.object({
  canonicalUrl: z.string(),
  url: z.string(),
  source: z.string(),
  domain: z.string(),
  title: z.string(),
  text: z.string().default(""),
  publishedAt: z.number().nullable().optional(),
  publishedDateOnly: z.boolean().optional().default(false),
  author: z.string().nullable().optional(),
  contentHash: z.string(),
  fullText: z.boolean().optional().default(false),
  etag: z.string().nullable().optional(),
  lastModified: z.string().nullable().optional(),
  fetchedAt: z.number().optional(),
  searchNorm: z.string().optional().default(""),
  createdAt: z.number().optional(),
});

export const zExportTsSnapshotSchema = z.object({
  documentCanonicalUrl: z.string(),
  version: z.number().int().optional(),
  contentHash: z.string(),
  url: z.string(),
  source: z.string(),
  domain: z.string(),
  title: z.string(),
  author: z.string().nullable().optional(),
  publishedAt: z.number().nullable().optional(),
  publishedDateOnly: z.boolean().optional().default(false),
  text: z.string().default(""),
  fullText: z.boolean().optional().default(false),
  fetchedAt: z.number().optional(),
  createdAt: z.number().optional(),
});

export const zExportTsTopicSchema = z.object({
  id: z.number().int(),
  title: z.string(),
  rawInput: z.string().nullable().optional(),
  brief: z.record(z.string(), z.unknown()).optional().default({}),
  queries: z.array(z.string()).optional().default([]),
  timeWindow: z.enum(["24h", "7d", "30d", "all"]).optional().default("7d"),
  mode: z.enum(["once", "watch"]).optional().default("once"),
  frequencyHours: z.number().int().nullable().optional(),
  watchUntil: z.number().nullable().optional(),
  status: z.enum(["active", "stopped"]).optional().default("active"),
  nextScanAt: z.number().nullable().optional(),
  lastYoutubeScanAt: z.number().nullable().optional(),
  searchNorm: z.string().optional().default(""),
  visibility: zExportVisibility.optional().default("private"),
  communityHidden: z.boolean().optional().default(false),
  createdAt: z.number().optional(),
  updatedAt: z.number().optional(),
  documents: z
    .array(
      z.object({
        documentCanonicalUrl: z.string(),
        refNo: z.number().int(),
        firstSeenAt: z.number().optional(),
        snapshotContentHash: z.string().optional(),
      }),
    )
    .max(50_000)
    .optional()
    .default([]),
  seenUrls: z
    .array(
      z.object({
        canonicalUrl: z.string(),
        firstSeenAt: z.number().optional(),
      }),
    )
    .max(50_000)
    .optional()
    .default([]),
});

export const zExportTsSavedSourceSchema = z.object({
  id: z.number().int(),
  documentCanonicalUrl: z.string(),
  snapshotContentHash: z.string(),
  sharedTopicOldId: z.number().int().nullable().optional(),
  note: z.string().optional().default(""),
  visibility: zExportVisibility.optional().default("private"),
  communityHidden: z.boolean().optional().default(false),
  origin: z.enum(["topic", "related", "bookmark"]).nullable().optional(),
  originId: z.number().nullable().optional(),
  createdAt: z.number().optional(),
  updatedAt: z.number().optional(),
  deletedAt: z.number().nullable().optional(),
});

export const zExportTsAnnotationSchema = z.object({
  id: z.number().int(),
  savedSourceOldId: z.number().int().nullable().optional(),
  documentCanonicalUrl: z.string(),
  snapshotContentHash: z.string(),
  kind: z.enum(["note", "highlight"]),
  body: z.string().optional().default(""),
  quote: z.string().nullable().optional(),
  charStart: z.number().int().nullable().optional(),
  charEnd: z.number().int().nullable().optional(),
  searchNorm: z.string().optional().default(""),
  createdAt: z.number().optional(),
  updatedAt: z.number().optional(),
});

export const zExportTsRelatedWatchSchema = z.object({
  id: z.number().int(),
  subjectKind: z.enum(["topic", "saved_source", "bookmark"]),
  subjectId: z.string(),
  topicOldId: z.number().int().nullable().optional(),
  savedSourceOldId: z.number().int().nullable().optional(),
  bookmarkOldId: z.string().nullable().optional(),
  bookmarkUrl: z.string().nullable().optional(),
  enabled: z.boolean().optional().default(false),
  frequencyHours: z.number().int().optional().default(24),
  lookbackDays: z.number().int().optional().default(7),
  seedJson: z.record(z.string(), z.unknown()).optional().default({}),
  seedUpdatedAt: z.number().nullable().optional(),
  nextRunAt: z.number().nullable().optional(),
  lastRunAt: z.number().nullable().optional(),
  lastStatus: z.string().nullable().optional(),
  lastError: z.string().nullable().optional(),
  createdAt: z.number().optional(),
  updatedAt: z.number().optional(),
});

export const zExportTsRelatedItemSchema = z.object({
  watchOldId: z.number().int(),
  documentCanonicalUrl: z.string(),
  snapshotContentHash: z.string(),
  canonicalUrl: z.string(),
  title: z.string(),
  domain: z.string(),
  source: z.string(),
  author: z.string().nullable().optional(),
  publishedAt: z.number().nullable().optional(),
  relevance: z.number().int().optional().default(0),
  reason: z.string(),
  evidenceQuote: z.string().nullable().optional(),
  matchedOn: z.record(z.string(), z.unknown()).optional().default({}),
  contentHash: z.string(),
  refNo: z.number().int(),
  status: z.enum(["new", "saved", "dismissed"]).optional().default("new"),
  savedSourceOldId: z.number().int().nullable().optional(),
  firstSeenAt: z.number().optional(),
  createdAt: z.number().optional(),
});

export const zExportTsNotificationSchema = z.object({
  topicOldId: z.number().int().nullable().optional(),
  kind: z.enum([
    "scan_done",
    "scan_partial",
    "scan_failed",
    "new_points",
    "budget_alert",
  ]),
  payload: z.record(z.string(), z.unknown()).optional().default({}),
  dedupeKey: z.string().nullable().optional(),
  readAt: z.number().nullable().optional(),
  createdAt: z.number().optional(),
});

export const zExportTsSchema = z.object({
  topics: z.array(zExportTsTopicSchema).max(2_000).optional().default([]),
  documents: z
    .array(zExportTsDocumentSchema)
    .max(50_000)
    .optional()
    .default([]),
  snapshots: z
    .array(zExportTsSnapshotSchema)
    .max(100_000)
    .optional()
    .default([]),
  savedSources: z
    .array(zExportTsSavedSourceSchema)
    .max(50_000)
    .optional()
    .default([]),
  annotations: z
    .array(zExportTsAnnotationSchema)
    .max(100_000)
    .optional()
    .default([]),
  relatedWatches: z
    .array(zExportTsRelatedWatchSchema)
    .max(10_000)
    .optional()
    .default([]),
  relatedItems: z
    .array(zExportTsRelatedItemSchema)
    .max(100_000)
    .optional()
    .default([]),
  notifications: z
    .array(zExportTsNotificationSchema)
    .max(20_000)
    .optional()
    .default([]),
});

export type ZExportTsData = z.infer<typeof zExportTsSchema>;

export const zExportBookmarkSchema = z.object({
  createdAt: z.number(),
  title: z.string().nullable(),
  tags: z.array(z.string()),
  lists: z.array(z.string()).optional().default([]),
  content: z
    .discriminatedUnion("type", [
      z.object({
        type: z.literal(BookmarkTypes.LINK),
        url: z.string(),
      }),
      z.object({
        type: z.literal(BookmarkTypes.TEXT),
        text: z.string(),
      }),
    ])
    .nullable(),
  note: z.string().nullable(),
  archived: z.boolean().optional().default(false),
  visibility: zExportVisibility.optional().default("private"),
});

export const zExportSchema = z.object({
  version: z.number().int().optional().default(1),
  bookmarks: z.array(zExportBookmarkSchema),
  lists: z.array(zExportListSchema).optional().default([]),
  ts: zExportTsSchema.optional(),
});

export function toExportFormat(
  bookmark: ZBookmark,
  listIds?: string[],
): z.infer<typeof zExportBookmarkSchema> {
  let content = null;
  switch (bookmark.content.type) {
    case BookmarkTypes.LINK: {
      content = {
        type: bookmark.content.type,
        url: bookmark.content.url,
      };
      break;
    }
    case BookmarkTypes.TEXT: {
      content = {
        type: bookmark.content.type,
        text: bookmark.content.text,
      };
      break;
    }
    // Exclude asset types for now
  }
  return {
    // Deliberately the last saved date rather than `firstCreatedAt`, so that
    // re-importing an export preserves the ordering the user sees in the app.
    createdAt: Math.floor(bookmark.createdAt.getTime() / 1000),
    title:
      bookmark.title ??
      (bookmark.content.type === BookmarkTypes.LINK
        ? (bookmark.content.title ?? null)
        : null),
    tags: bookmark.tags.map((t) => t.name),
    lists: listIds ?? [],
    content,
    note: bookmark.note ?? null,
    archived: bookmark.archived,
    visibility: bookmark.visibility ?? "private",
  };
}

export function toExportListFormat(
  list: ZBookmarkList,
): z.infer<typeof zExportListSchema> {
  return {
    id: list.id,
    name: list.name,
    description: list.description ?? null,
    icon: list.icon,
    type: list.type,
    query: list.query ?? null,
    parentId: list.parentId,
  };
}

export function toNetscapeFormat(bookmarks: ZBookmark[]): string {
  const header = `<!DOCTYPE NETSCAPE-Bookmark-file-1>
<!-- This is an automatically generated file.
     It will be read and overwritten.
     DO NOT EDIT! -->
<META HTTP-EQUIV="Content-Type" CONTENT="text/html; charset=UTF-8">
<TITLE>Bookmarks</TITLE>
<H1>Bookmarks</H1>
<DL><p>`;

  const footer = `</DL><p>`;

  const bookmarkEntries = bookmarks
    .map((bookmark) => {
      if (bookmark.content?.type !== BookmarkTypes.LINK) {
        return "";
      }
      // Drop unsafe schemes (javascript:, data:, ...) that may predate
      // URL validation, so they can't execute when the export is opened.
      if (!isAllowedBookmarkUrl(bookmark.content.url)) {
        return "";
      }
      const addDate = bookmark.createdAt
        ? `ADD_DATE="${Math.floor(bookmark.createdAt.getTime() / 1000)}"`
        : "";

      // Tag names are attacker-influenced (the AI tagger writes them straight
      // from model output), so they have to be escaped like any other value
      // interpolated into an attribute.
      const tagNames = bookmark.tags.map((t) => t.name).join(",");
      const tags = tagNames.length > 0 ? `TAGS="${escapeHtml(tagNames)}"` : "";

      const encodedUrl = escapeHtml(encodeURI(bookmark.content.url));
      const displayTitle = bookmark.title ?? bookmark.content.url;
      const encodedTitle = escapeHtml(displayTitle);

      return `    <DT><A HREF="${encodedUrl}" ${addDate} ${tags}>${encodedTitle}</A>`;
    })
    .filter(Boolean)
    .join("\n");

  return `${header}\n${bookmarkEntries}\n${footer}`;
}

import { z } from "zod";

import { zBookmarkAuthorSchema, zBookmarkSchema } from "./bookmarks";

export const zCommunityKindSchema = z.enum(["bookmark", "topic", "source"]);
export type ZCommunityKind = z.infer<typeof zCommunityKindSchema>;

export const zCommunityTopicSummarySchema = z.object({
  id: z.number().int(),
  title: z.string(),
  summary: z.string().nullable(),
  entities: z.array(z.string()),
  mode: z.enum(["once", "watch"]),
  createdAt: z.date(),
  updatedAt: z.date(),
  author: zBookmarkAuthorSchema,
  latestScanAt: z.date().nullable(),
  latestScanStatus: z.string().nullable(),
});
export type ZCommunityTopicSummary = z.infer<
  typeof zCommunityTopicSummarySchema
>;

export const zCommunitySourceSummarySchema = z.object({
  id: z.number().int(),
  title: z.string(),
  url: z.string(),
  domain: z.string(),
  publishedAt: z.date().nullable(),
  createdAt: z.date(),
  author: zBookmarkAuthorSchema,
});
export type ZCommunitySourceSummary = z.infer<
  typeof zCommunitySourceSummarySchema
>;

export const zCommunityBookmarkItemSchema = z.object({
  type: z.literal("bookmark"),
  createdAt: z.date(),
  bookmark: zBookmarkSchema,
});
export const zCommunityTopicItemSchema = z.object({
  type: z.literal("topic"),
  createdAt: z.date(),
  topic: zCommunityTopicSummarySchema,
});
export const zCommunitySourceItemSchema = z.object({
  type: z.literal("source"),
  createdAt: z.date(),
  source: zCommunitySourceSummarySchema,
});

export const zCommunityFeedItemSchema = z.discriminatedUnion("type", [
  zCommunityBookmarkItemSchema,
  zCommunityTopicItemSchema,
  zCommunitySourceItemSchema,
]);
export type ZCommunityFeedItem = z.infer<typeof zCommunityFeedItemSchema>;

export const zCommunityFeedRequestSchema = z.object({
  kind: z
    .enum(["all", "bookmark", "topic", "source"])
    .optional()
    .default("all"),
  q: z.string().max(200).optional(),
  tag: z.string().max(120).optional(),
  sinceDays: z.number().int().min(1).max(3650).optional(),
  offset: z.number().int().nonnegative().optional(),
  cursor: z.number().int().nonnegative().optional(),
  limit: z.number().int().min(1).max(100).optional().default(20),
});
export type ZCommunityFeedRequest = z.infer<typeof zCommunityFeedRequestSchema>;

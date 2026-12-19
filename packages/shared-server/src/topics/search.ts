import { and, desc, eq, inArray, isNull, sql } from "drizzle-orm";

import type { DB } from "@karakeep/db";
import { schema } from "@karakeep/db";

import { searchNorm } from "./text";
import { visibleTopicIds } from "./topics";

export interface SearchHit {
  type: "topic" | "document" | "summary" | "annotation";
  id: number;
  topicId: number | null;
  title: string;
  snippet: string;
  url?: string | null;
  savedSourceId?: number | null;
  domain?: string | null;
  date?: Date | null;
  labels?: string[];
}

export function buildFtsQuery(raw: string): string | null {
  const tokens = raw
    .split(/\s+/)
    .map((t) => t.replace(/"[^a-z0-9]/gi, "").trim())
    .filter(Boolean)
    .map((t) => searchNorm(t).replace(/[^a-z0-9]/g, ""))
    .filter((t) => t.length >= 1);
  if (tokens.length === 0) return null;
  return tokens.map((t) => `"${t}"*`).join(" AND ");
}

function makeSnippet(text: string, rawQuery: string, max = 240): string {
  const normText = searchNorm(text);
  const tokens = searchNorm(rawQuery).split(/\s+/).filter(Boolean);
  let idx = -1;
  for (const token of tokens) {
    idx = normText.indexOf(token);
    if (idx >= 0) break;
  }
  if (idx < 0) return text.slice(0, max) + (text.length > max ? "…" : "");
  // approximate original offset: searchNorm changes length with diacritics,
  // fall back to first 200 chars when the index is unreliable.
  const start = Math.max(0, Math.min(idx, Math.max(0, text.length - max)));
  const slice = text.slice(start, start + max);
  return `${start > 0 ? "…" : ""}${slice}${start + max < text.length ? "…" : ""}`;
}

/** Vietnamese-aware full-text search using SQLite FTS5 over normalized text.
 * Visibility: topics owned/shared, documents linked to visible topics or in
 * visible saved sources, summaries of visible topics, own annotations. */
export function searchTopicScanner(
  db: DB,
  userId: string,
  rawQuery: string,
  opts: {
    limit?: number;
    type?: "all" | "topic" | "document" | "summary" | "annotation";
  } = {},
): SearchHit[] {
  const fts = buildFtsQuery(rawQuery);
  if (!fts) return [];
  const limit = Math.min(Math.max(opts.limit ?? 20, 1), 50);
  const topicIds = visibleTopicIds(db, userId);
  const hits: SearchHit[] = [];
  const wantAll = !opts.type || opts.type === "all";

  if ((wantAll || opts.type === "topic") && topicIds.length > 0) {
    const rows = db
      .select()
      .from(schema.tsTopics)
      .where(
        and(
          inArray(schema.tsTopics.id, topicIds),
          sql`${schema.tsTopics.id} IN (SELECT rowid FROM ts_topics_fts WHERE ts_topics_fts MATCH ${fts})`,
        ),
      )
      .orderBy(desc(schema.tsTopics.updatedAt))
      .limit(limit)
      .all();
    for (const topic of rows) {
      const brief = topic.brief as { summary?: string };
      hits.push({
        type: "topic",
        id: topic.id,
        topicId: topic.id,
        title: topic.title,
        snippet: makeSnippet(brief.summary ?? topic.title, rawQuery),
        date: topic.updatedAt,
      });
    }
  }

  if ((wantAll || opts.type === "document") && topicIds.length > 0) {
    const rows = db
      .select({
        doc: schema.tsDocuments,
        refNo: schema.tsTopicDocuments.refNo,
        topicId: schema.tsTopics.id,
        topicTitle: schema.tsTopics.title,
      })
      .from(schema.tsDocuments)
      .innerJoin(
        schema.tsTopicDocuments,
        eq(schema.tsTopicDocuments.documentId, schema.tsDocuments.id),
      )
      .innerJoin(
        schema.tsTopics,
        eq(schema.tsTopics.id, schema.tsTopicDocuments.topicId),
      )
      .where(
        and(
          inArray(schema.tsTopics.id, topicIds),
          sql`${schema.tsDocuments.id} IN (SELECT rowid FROM ts_documents_fts WHERE ts_documents_fts MATCH ${fts})`,
        ),
      )
      .orderBy(desc(schema.tsDocuments.fetchedAt))
      .limit(limit)
      .all();
    const seen = new Set<number>();
    for (const row of rows) {
      if (seen.has(row.doc.id)) continue;
      seen.add(row.doc.id);
      hits.push({
        type: "document",
        id: row.doc.id,
        topicId: row.topicId,
        title: row.doc.title,
        snippet: makeSnippet(row.doc.text, rawQuery),
        url: row.doc.url,
        domain: row.doc.domain,
        date: row.doc.publishedAt ?? row.doc.fetchedAt,
      });
    }
  }

  if (wantAll || opts.type === "document") {
    const rows = db
      .select({ doc: schema.tsDocuments, saved: schema.tsSavedSources })
      .from(schema.tsDocuments)
      .innerJoin(
        schema.tsSavedSources,
        eq(schema.tsSavedSources.documentId, schema.tsDocuments.id),
      )
      .where(
        and(
          eq(schema.tsSavedSources.ownerId, userId),
          isNull(schema.tsSavedSources.deletedAt),
          sql`${schema.tsDocuments.id} IN (SELECT rowid FROM ts_documents_fts WHERE ts_documents_fts MATCH ${fts})`,
        ),
      )
      .limit(limit)
      .all();
    for (const row of rows) {
      const existing = hits.find(
        (h) => h.type === "document" && h.id === row.doc.id,
      );
      if (existing) {
        existing.savedSourceId = row.saved.id;
        continue;
      }
      hits.push({
        type: "document",
        id: row.doc.id,
        topicId: null,
        savedSourceId: row.saved.id,
        title: row.doc.title,
        snippet: makeSnippet(row.doc.text, rawQuery),
        url: row.doc.url,
        domain: row.doc.domain,
        date: row.doc.publishedAt ?? row.doc.fetchedAt,
      });
    }
  }

  if ((wantAll || opts.type === "summary") && topicIds.length > 0) {
    const rows = db
      .select({ summary: schema.tsSummaries, scan: schema.tsScans })
      .from(schema.tsSummaries)
      .innerJoin(
        schema.tsScans,
        eq(schema.tsScans.id, schema.tsSummaries.scanId),
      )
      .where(
        and(
          inArray(schema.tsScans.topicId, topicIds),
          sql`${schema.tsSummaries.id} IN (SELECT rowid FROM ts_summaries_fts WHERE ts_summaries_fts MATCH ${fts})`,
        ),
      )
      .orderBy(desc(schema.tsSummaries.createdAt))
      .limit(limit)
      .all();
    for (const row of rows) {
      const content = row.summary.content as { bullets?: { text?: string }[] };
      const text = (content.bullets ?? []).map((b) => b.text ?? "").join(" ");
      hits.push({
        type: "summary",
        id: row.summary.id,
        topicId: row.scan.topicId,
        title: `Tóm tắt #${row.summary.scanId}`,
        snippet: makeSnippet(text, rawQuery),
        date: row.summary.createdAt,
      });
    }
  }

  if (wantAll || opts.type === "annotation") {
    const rows = db
      .select()
      .from(schema.tsAnnotations)
      .where(
        and(
          eq(schema.tsAnnotations.ownerId, userId),
          sql`${schema.tsAnnotations.id} IN (SELECT rowid FROM ts_annotations_fts WHERE ts_annotations_fts MATCH ${fts})`,
        ),
      )
      .limit(limit)
      .all();
    for (const row of rows) {
      let topicId: number | null = null;
      if (row.savedSourceId) {
        const saved = db
          .select({ topicId: schema.tsSavedSources.sharedTopicId })
          .from(schema.tsSavedSources)
          .where(eq(schema.tsSavedSources.id, row.savedSourceId))
          .get();
        topicId = saved?.topicId ?? null;
      }
      hits.push({
        type: "annotation",
        id: row.id,
        topicId,
        savedSourceId: row.savedSourceId ?? null,
        title: row.quote ?? "Ghi chú",
        snippet: makeSnippet(row.body || row.quote || "", rawQuery),
        date: row.updatedAt,
      });
    }
  }
  return hits.slice(0, limit * 2);
}

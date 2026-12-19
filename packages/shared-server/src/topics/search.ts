import { and, desc, eq, inArray, or, sql } from "drizzle-orm";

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

interface SnapshotRow {
  snapshotId: number;
  documentId: number;
  topicId: number | null;
  title: string;
  text: string;
  url: string;
  domain: string;
  publishedAt: number | null;
  fetchedAt: number;
}

/** Vietnamese-aware full-text search using SQLite FTS5 over normalized text.
 * Visibility: topics owned/shared, documents linked to visible topics or in
 * visible saved sources, summaries of visible topics, own annotations.
 * Document and saved-source hits search snapshot content (the immutable copy
 * the user saw), ranked by FTS5 bm25 with a normalized LIKE fallback. */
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
  const normQuery = searchNorm(rawQuery);
  const escapedNorm = normQuery.replace(/[\\%_]/g, (m) => `\\${m}`);
  const likePattern = normQuery.length >= 2 ? `%${escapedNorm}%` : null;
  const rawTrimmed = rawQuery.trim();
  const escapedRaw = rawTrimmed.replace(/[\\%_]/g, (m) => `\\${m}`);
  const titleLikePattern = rawTrimmed.length >= 2 ? `%${escapedRaw}%` : null;
  // Drizzle's like() has no ESCAPE clause, so use raw SQL with an explicit
  // backslash escape to make % and _ match literally.
  const likeEscape = (column: unknown, pattern: string) =>
    sql`${column} LIKE ${pattern} ESCAPE '\\'`;
  const topicIdSql = sql.join(
    topicIds.map((id) => sql`${id}`),
    sql`, `,
  );

  if ((wantAll || opts.type === "topic") && topicIds.length > 0) {
    const topicConds = [
      sql`${schema.tsTopics.id} IN (SELECT rowid FROM ts_topics_fts WHERE ts_topics_fts MATCH ${fts})`,
    ];
    if (likePattern) {
      topicConds.push(likeEscape(schema.tsTopics.searchNorm, likePattern));
    }
    const rows = db
      .select()
      .from(schema.tsTopics)
      .where(and(inArray(schema.tsTopics.id, topicIds), or(...topicConds)))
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

  const ftsRankRows =
    wantAll || opts.type === "document"
      ? db.all<{ rowid: number; rank: number }>(
          sql`SELECT rowid, bm25(ts_document_snapshots_fts) AS rank FROM ts_document_snapshots_fts WHERE ts_document_snapshots_fts MATCH ${fts} ORDER BY rank LIMIT ${Math.min(limit * 8, 400)}`,
        )
      : [];
  const rankBySnapshot = new Map(ftsRankRows.map((r) => [r.rowid, r.rank]));
  const orderByRank = (a: SnapshotRow, b: SnapshotRow) => {
    const ra = rankBySnapshot.get(a.snapshotId) ?? Number.POSITIVE_INFINITY;
    const rb = rankBySnapshot.get(b.snapshotId) ?? Number.POSITIVE_INFINITY;
    if (ra !== rb) return ra - rb;
    return (b.publishedAt ?? b.fetchedAt) - (a.publishedAt ?? a.fetchedAt);
  };

  if ((wantAll || opts.type === "document") && topicIds.length > 0) {
    const likeClause = titleLikePattern
      ? sql` OR s.title LIKE ${titleLikePattern} ESCAPE '\\'`
      : sql``;
    const rows = db.all<SnapshotRow & { topicId: number }>(sql`
      SELECT s.id AS snapshotId,
             td.document_id AS documentId,
             t.id AS topicId,
             s.title AS title,
             s.text AS text,
             s.url AS url,
             s.domain AS domain,
             s.published_at AS publishedAt,
             s.fetched_at AS fetchedAt
      FROM ts_topic_documents td
      JOIN ts_topics t ON t.id = td.topic_id
      JOIN ts_document_snapshots s ON s.id = COALESCE(
        (SELECT sd.snapshot_id FROM ts_scan_documents sd
          JOIN ts_scans sc ON sc.id = sd.scan_id
          WHERE sc.topic_id = td.topic_id
            AND sd.document_id = td.document_id
            AND sd.snapshot_id IS NOT NULL
          ORDER BY sd.scan_id DESC LIMIT 1),
        (SELECT s2.id FROM ts_document_snapshots s2
          WHERE s2.document_id = td.document_id
          ORDER BY s2.version DESC LIMIT 1)
      )
      WHERE td.topic_id IN (${topicIdSql})
        AND (s.id IN (SELECT rowid FROM ts_document_snapshots_fts
                      WHERE ts_document_snapshots_fts MATCH ${fts})${likeClause})
    `);
    rows.sort(orderByRank);
    const seen = new Set<number>();
    for (const row of rows) {
      if (seen.has(row.documentId)) continue;
      seen.add(row.documentId);
      hits.push({
        type: "document",
        id: row.documentId,
        topicId: row.topicId,
        title: row.title,
        snippet: makeSnippet(row.text, rawQuery),
        url: row.url,
        domain: row.domain,
        date: new Date(row.publishedAt ?? row.fetchedAt),
      });
      if (seen.size >= limit) break;
    }
  }

  if (wantAll || opts.type === "document") {
    const likeClause = titleLikePattern
      ? sql` OR s.title LIKE ${titleLikePattern} ESCAPE '\\'`
      : sql``;
    const rows = db.all<SnapshotRow & { savedSourceId: number }>(sql`
      SELECT saved.id AS savedSourceId,
             s.id AS snapshotId,
             saved.document_id AS documentId,
             NULL AS topicId,
             s.title AS title,
             s.text AS text,
             s.url AS url,
             s.domain AS domain,
             s.published_at AS publishedAt,
             s.fetched_at AS fetchedAt
      FROM ts_saved_sources saved
      JOIN ts_document_snapshots s ON s.id = saved.snapshot_id
      WHERE saved.owner_id = ${userId}
        AND saved.deleted_at IS NULL
        AND (s.id IN (SELECT rowid FROM ts_document_snapshots_fts
                      WHERE ts_document_snapshots_fts MATCH ${fts})${likeClause})
    `);
    rows.sort(orderByRank);
    let added = 0;
    for (const row of rows) {
      const existing = hits.find(
        (h) => h.type === "document" && h.id === row.documentId,
      );
      if (existing) {
        existing.savedSourceId = row.savedSourceId;
        continue;
      }
      if (added >= limit) continue;
      added++;
      hits.push({
        type: "document",
        id: row.documentId,
        topicId: null,
        savedSourceId: row.savedSourceId,
        title: row.title,
        snippet: makeSnippet(row.text, rawQuery),
        url: row.url,
        domain: row.domain,
        date: new Date(row.publishedAt ?? row.fetchedAt),
      });
    }
  }

  if ((wantAll || opts.type === "summary") && topicIds.length > 0) {
    const summaryConds = [
      sql`${schema.tsSummaries.id} IN (SELECT rowid FROM ts_summaries_fts WHERE ts_summaries_fts MATCH ${fts})`,
    ];
    if (likePattern) {
      summaryConds.push(likeEscape(schema.tsSummaries.searchNorm, likePattern));
    }
    const rows = db
      .select({ summary: schema.tsSummaries, scan: schema.tsScans })
      .from(schema.tsSummaries)
      .innerJoin(
        schema.tsScans,
        eq(schema.tsScans.id, schema.tsSummaries.scanId),
      )
      .where(
        and(inArray(schema.tsScans.topicId, topicIds), or(...summaryConds)),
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
    const annConds = [
      sql`${schema.tsAnnotations.id} IN (SELECT rowid FROM ts_annotations_fts WHERE ts_annotations_fts MATCH ${fts})`,
    ];
    if (likePattern) {
      annConds.push(likeEscape(schema.tsAnnotations.searchNorm, likePattern));
    }
    const rows = db
      .select()
      .from(schema.tsAnnotations)
      .where(and(eq(schema.tsAnnotations.ownerId, userId), or(...annConds)))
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

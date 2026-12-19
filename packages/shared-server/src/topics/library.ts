import { and, desc, eq, inArray, isNull, sql } from "drizzle-orm";

import type { DB } from "@karakeep/db";
import { schema } from "@karakeep/db";

import { auditLog, trackEvent } from "./audit";
import {
  latestSnapshotForDocument,
  latestSnapshotForTopicDocument,
} from "./snapshots";
import { searchNorm } from "./text";
import { requireTopicAccess, visibleTopicIds } from "./topics";

export class LibraryError extends Error {
  constructor(
    message: string,
    public code:
      | "NOT_FOUND"
      | "FORBIDDEN"
      | "BAD_REQUEST"
      | "CONFLICT" = "NOT_FOUND",
  ) {
    super(message);
    this.name = "LibraryError";
  }
}

function visibleSavedCondition(userId: string) {
  return sql`(${schema.tsSavedSources.ownerId} = ${userId}
    OR (${schema.tsSavedSources.sharedTopicId} IS NOT NULL
      AND EXISTS (
        SELECT 1 FROM ts_topics t
        JOIN ts_topic_shares sh ON sh.topic_id = t.id
        WHERE t.id = ${schema.tsSavedSources.sharedTopicId}
          AND t.owner_id = ${schema.tsSavedSources.ownerId}
          AND sh.user_id = ${userId}
      )
      AND EXISTS (
        SELECT 1 FROM ts_topic_documents td
        WHERE td.topic_id = ${schema.tsSavedSources.sharedTopicId}
          AND td.document_id = ${schema.tsSavedSources.documentId}
      )))`;
}

export function createSavedSource(
  db: DB,
  user: { id: string },
  input: { documentId: number; topicId: number },
): { saved: typeof schema.tsSavedSources.$inferSelect; created: boolean } {
  let access;
  try {
    access = requireTopicAccess(db, input.topicId, user.id);
  } catch {
    throw new LibraryError("Không tìm thấy chủ đề", "NOT_FOUND");
  }
  const linked = db
    .select()
    .from(schema.tsTopicDocuments)
    .where(
      and(
        eq(schema.tsTopicDocuments.topicId, access.topic.id),
        eq(schema.tsTopicDocuments.documentId, input.documentId),
      ),
    )
    .get();
  if (!linked)
    throw new LibraryError("Không tìm thấy nguồn trong chủ đề", "NOT_FOUND");
  const snap = latestSnapshotForTopicDocument(
    db,
    access.topic.id,
    input.documentId,
  );
  if (!snap)
    throw new LibraryError(
      "Nguồn này chưa có bản lưu. Hãy quét lại chủ đề để lưu nguồn.",
      "CONFLICT",
    );
  const existing = db
    .select()
    .from(schema.tsSavedSources)
    .where(
      and(
        eq(schema.tsSavedSources.ownerId, user.id),
        eq(schema.tsSavedSources.documentId, input.documentId),
        isNull(schema.tsSavedSources.deletedAt),
      ),
    )
    .get();
  if (existing) return { saved: existing, created: false };
  const now = new Date();
  const inserted = db
    .insert(schema.tsSavedSources)
    .values({
      ownerId: user.id,
      documentId: input.documentId,
      snapshotId: snap.id,
      sharedTopicId: access.topic.ownerId !== user.id ? access.topic.id : null,
      note: "",
      createdAt: now,
      updatedAt: now,
      deletedAt: null,
    })
    .onConflictDoNothing()
    .returning()
    .get();
  const saved =
    inserted ??
    db
      .select()
      .from(schema.tsSavedSources)
      .where(
        and(
          eq(schema.tsSavedSources.ownerId, user.id),
          eq(schema.tsSavedSources.documentId, input.documentId),
          isNull(schema.tsSavedSources.deletedAt),
        ),
      )
      .get();
  if (!saved)
    throw new LibraryError("Không thể lưu nguồn, hãy thử lại.", "CONFLICT");
  if (inserted) {
    auditLog(db, {
      actorUserId: user.id,
      action: "saved_source.create",
      resourceType: "saved_source",
      resourceId: saved.id,
      metadata: { document_id: input.documentId, topic_id: input.topicId },
    });
    trackEvent(db, "saved_source_created", { source: snap.source }, user.id);
  }
  return { saved, created: Boolean(inserted) };
}

function annotationCount(db: DB, savedId: number): number {
  const row = db
    .select({ count: sql<number>`count(*)` })
    .from(schema.tsAnnotations)
    .where(eq(schema.tsAnnotations.savedSourceId, savedId))
    .get();
  return Number(row?.count ?? 0);
}

export function listSavedSources(
  db: DB,
  user: { id: string },
  opts: { cursor?: number | null; limit?: number } = {},
) {
  const limit = Math.min(Math.max(opts.limit ?? 30, 1), 100);
  const conditions = [
    isNull(schema.tsSavedSources.deletedAt),
    visibleSavedCondition(user.id),
    eq(schema.tsSavedSources.ownerId, user.id),
  ];
  if (opts.cursor)
    conditions.push(sql`${schema.tsSavedSources.id} < ${opts.cursor}`);
  const rows = db
    .select({
      saved: schema.tsSavedSources,
      doc: schema.tsDocuments,
      snap: schema.tsDocumentSnapshots,
    })
    .from(schema.tsSavedSources)
    .innerJoin(
      schema.tsDocuments,
      eq(schema.tsDocuments.id, schema.tsSavedSources.documentId),
    )
    .innerJoin(
      schema.tsDocumentSnapshots,
      eq(schema.tsDocumentSnapshots.id, schema.tsSavedSources.snapshotId),
    )
    .where(and(...conditions))
    .orderBy(desc(schema.tsSavedSources.id))
    .limit(limit + 1)
    .all();
  const hasMore = rows.length > limit;
  const items = rows.slice(0, limit).map(({ saved, snap }) => ({
    id: saved.id,
    documentId: saved.documentId,
    snapshotId: saved.snapshotId,
    title: snap.title,
    url: snap.url,
    source: snap.source,
    domain: snap.domain,
    author: snap.author,
    publishedAt: snap.publishedAt,
    visibility: saved.sharedTopicId ? "shared-via-topic" : "private",
    sharedTopicId: saved.sharedTopicId,
    note: saved.note,
    isOwner: saved.ownerId === user.id,
    createdAt: saved.createdAt,
    updatedAt: saved.updatedAt,
    annotationCount: annotationCount(db, saved.id),
  }));
  return {
    items,
    nextCursor: hasMore ? (items[items.length - 1]?.id ?? null) : null,
  };
}

export function getSavedSource(db: DB, user: { id: string }, savedId: number) {
  const saved = db
    .select()
    .from(schema.tsSavedSources)
    .where(
      and(
        eq(schema.tsSavedSources.id, savedId),
        isNull(schema.tsSavedSources.deletedAt),
        visibleSavedCondition(user.id),
      ),
    )
    .get();
  if (!saved)
    throw new LibraryError("Không tìm thấy nguồn đã lưu", "NOT_FOUND");
  const snap = db
    .select()
    .from(schema.tsDocumentSnapshots)
    .where(eq(schema.tsDocumentSnapshots.id, saved.snapshotId))
    .get();
  if (!snap) throw new LibraryError("Không tìm thấy bản lưu", "NOT_FOUND");
  const annotations =
    saved.ownerId === user.id
      ? db
          .select()
          .from(schema.tsAnnotations)
          .where(eq(schema.tsAnnotations.savedSourceId, saved.id))
          .orderBy(schema.tsAnnotations.charStart, schema.tsAnnotations.id)
          .all()
      : [];
  return {
    id: saved.id,
    documentId: saved.documentId,
    snapshotId: saved.snapshotId,
    isOwner: saved.ownerId === user.id,
    sharedTopicId: saved.sharedTopicId,
    visibility: saved.sharedTopicId ? "shared-via-topic" : "private",
    note: saved.note,
    createdAt: saved.createdAt,
    updatedAt: saved.updatedAt,
    snapshot: snap,
    annotations,
  };
}

export function updateSavedSource(
  db: DB,
  user: { id: string },
  savedId: number,
  input: { note?: string },
): typeof schema.tsSavedSources.$inferSelect {
  const saved = db
    .select()
    .from(schema.tsSavedSources)
    .where(eq(schema.tsSavedSources.id, savedId))
    .get();
  if (!saved || saved.deletedAt)
    throw new LibraryError("Không tìm thấy nguồn đã lưu", "NOT_FOUND");
  if (saved.ownerId !== user.id)
    throw new LibraryError("Không tìm thấy nguồn đã lưu", "NOT_FOUND");
  const updated = db
    .update(schema.tsSavedSources)
    .set({
      note: (input.note ?? saved.note).slice(0, 5000),
      updatedAt: new Date(),
    })
    .where(eq(schema.tsSavedSources.id, savedId))
    .returning()
    .get();
  auditLog(db, {
    actorUserId: user.id,
    action: "saved_source.update",
    resourceType: "saved_source",
    resourceId: savedId,
  });
  return updated;
}

export function deleteSavedSource(
  db: DB,
  user: { id: string },
  savedId: number,
): void {
  const saved = db
    .select()
    .from(schema.tsSavedSources)
    .where(eq(schema.tsSavedSources.id, savedId))
    .get();
  if (!saved || saved.deletedAt)
    throw new LibraryError("Không tìm thấy nguồn đã lưu", "NOT_FOUND");
  if (saved.ownerId !== user.id)
    throw new LibraryError("Không tìm thấy nguồn đã lưu", "NOT_FOUND");
  db.update(schema.tsSavedSources)
    .set({ deletedAt: new Date(), updatedAt: new Date() })
    .where(eq(schema.tsSavedSources.id, savedId))
    .run();
  auditLog(db, {
    actorUserId: user.id,
    action: "saved_source.delete",
    resourceType: "saved_source",
    resourceId: savedId,
  });
  trackEvent(db, "saved_source_deleted", {}, user.id);
}

export function canReadSnapshot(
  db: DB,
  user: { id: string },
  snapshotId: number,
  documentId: number,
): boolean {
  const saved = db
    .select({ id: schema.tsSavedSources.id })
    .from(schema.tsSavedSources)
    .where(
      and(
        eq(schema.tsSavedSources.snapshotId, snapshotId),
        eq(schema.tsSavedSources.documentId, documentId),
        isNull(schema.tsSavedSources.deletedAt),
        visibleSavedCondition(user.id),
      ),
    )
    .limit(1)
    .get();
  if (saved) return true;
  const ids = visibleTopicIds(db, user.id);
  if (ids.length === 0) return false;
  const viaScan = db
    .select({ id: schema.tsScanDocuments.id })
    .from(schema.tsScanDocuments)
    .innerJoin(
      schema.tsScans,
      eq(schema.tsScans.id, schema.tsScanDocuments.scanId),
    )
    .innerJoin(
      schema.tsTopicDocuments,
      and(
        eq(schema.tsTopicDocuments.topicId, schema.tsScans.topicId),
        eq(
          schema.tsTopicDocuments.documentId,
          schema.tsScanDocuments.documentId,
        ),
      ),
    )
    .where(
      and(
        eq(schema.tsScanDocuments.snapshotId, snapshotId),
        eq(schema.tsScanDocuments.documentId, documentId),
        inArray(schema.tsScans.topicId, ids),
      ),
    )
    .limit(1)
    .get();
  return Boolean(viaScan);
}

export function readSnapshot(
  db: DB,
  user: { id: string },
  snapshotId: number,
  documentId: number,
) {
  if (!canReadSnapshot(db, user, snapshotId, documentId)) {
    throw new LibraryError("Không tìm thấy bản lưu", "NOT_FOUND");
  }
  const snap = db
    .select()
    .from(schema.tsDocumentSnapshots)
    .where(
      and(
        eq(schema.tsDocumentSnapshots.id, snapshotId),
        eq(schema.tsDocumentSnapshots.documentId, documentId),
      ),
    )
    .get();
  if (!snap) throw new LibraryError("Không tìm thấy bản lưu", "NOT_FOUND");
  return snap;
}

export function createAnnotation(
  db: DB,
  user: { id: string },
  input: {
    savedSourceId?: number | null;
    documentId: number;
    snapshotId?: number | null;
    kind: "note" | "highlight";
    body?: string;
    quote?: string | null;
    charStart?: number | null;
    charEnd?: number | null;
  },
) {
  let savedId = input.savedSourceId ?? null;
  if (savedId) {
    const saved = db
      .select()
      .from(schema.tsSavedSources)
      .where(eq(schema.tsSavedSources.id, savedId))
      .get();
    if (!saved || saved.deletedAt || saved.ownerId !== user.id)
      throw new LibraryError("Không tìm thấy nguồn đã lưu", "NOT_FOUND");
    if (saved.documentId !== input.documentId)
      throw new LibraryError("Nguồn không khớp tài liệu", "BAD_REQUEST");
  }
  const snapshotId =
    input.snapshotId ??
    (savedId
      ? db
          .select({ snapshotId: schema.tsSavedSources.snapshotId })
          .from(schema.tsSavedSources)
          .where(eq(schema.tsSavedSources.id, savedId))
          .get()?.snapshotId
      : latestSnapshotForDocument(db, input.documentId)?.id);
  if (!snapshotId)
    throw new LibraryError("Không tìm thấy bản lưu", "NOT_FOUND");
  const snap = db
    .select()
    .from(schema.tsDocumentSnapshots)
    .where(
      and(
        eq(schema.tsDocumentSnapshots.id, snapshotId),
        eq(schema.tsDocumentSnapshots.documentId, input.documentId),
      ),
    )
    .get();
  if (!snap) throw new LibraryError("Không tìm thấy bản lưu", "NOT_FOUND");
  if (!savedId) {
    if (!canReadSnapshot(db, user, snapshotId, input.documentId))
      throw new LibraryError("Không tìm thấy bản lưu", "NOT_FOUND");
  }
  const body = (input.body ?? "").trim();
  if (input.kind === "highlight") {
    if (!input.quote || !input.quote.trim())
      throw new LibraryError("Vùng chọn không có nội dung", "BAD_REQUEST");
    if (
      typeof input.charStart !== "number" ||
      typeof input.charEnd !== "number" ||
      input.charStart < 0 ||
      input.charEnd <= input.charStart ||
      input.charEnd > snap.text.length
    ) {
      throw new LibraryError("Vị trí đánh dấu không hợp lệ", "BAD_REQUEST");
    }
  } else if (!body && !input.quote) {
    throw new LibraryError("Ghi chú đang trống", "BAD_REQUEST");
  }
  if (body.length > 10_000)
    throw new LibraryError("Ghi chú quá dài", "BAD_REQUEST");
  const now = new Date();
  const row = db
    .insert(schema.tsAnnotations)
    .values({
      ownerId: user.id,
      savedSourceId: savedId,
      documentId: input.documentId,
      snapshotId,
      kind: input.kind,
      body,
      quote:
        input.kind === "highlight"
          ? (input.quote?.trim() ?? null)
          : input.quote?.trim() || null,
      charStart: input.kind === "highlight" ? (input.charStart ?? null) : null,
      charEnd: input.kind === "highlight" ? (input.charEnd ?? null) : null,
      searchNorm: searchNorm(`${body} ${input.quote ?? ""}`).slice(0, 200_000),
      createdAt: now,
      updatedAt: now,
    })
    .returning()
    .get();
  auditLog(db, {
    actorUserId: user.id,
    action: "annotation.create",
    resourceType: "annotation",
    resourceId: row.id,
    metadata: { kind: input.kind },
  });
  trackEvent(db, "annotation_created", { kind: input.kind }, user.id);
  return row;
}

export function updateAnnotation(
  db: DB,
  user: { id: string },
  id: number,
  body: string,
) {
  const row = db
    .select()
    .from(schema.tsAnnotations)
    .where(eq(schema.tsAnnotations.id, id))
    .get();
  if (!row || row.ownerId !== user.id)
    throw new LibraryError("Không tìm thấy ghi chú", "NOT_FOUND");
  const updated = db
    .update(schema.tsAnnotations)
    .set({
      body: body.trim().slice(0, 10_000),
      searchNorm: searchNorm(`${body.trim()} ${row.quote ?? ""}`).slice(
        0,
        200_000,
      ),
      updatedAt: new Date(),
    })
    .where(
      and(
        eq(schema.tsAnnotations.id, id),
        eq(schema.tsAnnotations.ownerId, user.id),
      ),
    )
    .returning()
    .get();
  return updated;
}

export function deleteAnnotation(
  db: DB,
  user: { id: string },
  id: number,
): void {
  const row = db
    .select()
    .from(schema.tsAnnotations)
    .where(eq(schema.tsAnnotations.id, id))
    .get();
  if (!row || row.ownerId !== user.id)
    throw new LibraryError("Không tìm thấy ghi chú", "NOT_FOUND");
  db.delete(schema.tsAnnotations)
    .where(
      and(
        eq(schema.tsAnnotations.id, id),
        eq(schema.tsAnnotations.ownerId, user.id),
      ),
    )
    .run();
}

export function topicDetail(db: DB, user: { id: string }, topicId: number) {
  const access = requireTopicAccess(db, topicId, user.id);
  const topic = access.topic;
  const latestScan = db
    .select()
    .from(schema.tsScans)
    .where(eq(schema.tsScans.topicId, topicId))
    .orderBy(desc(schema.tsScans.createdAt), desc(schema.tsScans.id))
    .limit(1)
    .get();
  const finishedScan = db
    .select()
    .from(schema.tsScans)
    .where(
      and(
        eq(schema.tsScans.topicId, topicId),
        inArray(schema.tsScans.status, ["done", "partial"]),
      ),
    )
    .orderBy(desc(schema.tsScans.finishedAt), desc(schema.tsScans.id))
    .limit(1)
    .get();
  const summaryScan =
    latestScan && ["done", "partial"].includes(latestScan.status)
      ? latestScan
      : finishedScan;
  const summaries = summaryScan
    ? db
        .select()
        .from(schema.tsSummaries)
        .where(eq(schema.tsSummaries.scanId, summaryScan.id))
        .all()
    : [];
  const keyPoints = summaries.find((s) => s.format === "key_points") ?? null;
  const scanDocuments = summaryScan
    ? db
        .select({
          scanDoc: schema.tsScanDocuments,
          doc: schema.tsDocuments,
          link: schema.tsTopicDocuments,
          snap: schema.tsDocumentSnapshots,
        })
        .from(schema.tsScanDocuments)
        .innerJoin(
          schema.tsDocuments,
          eq(schema.tsDocuments.id, schema.tsScanDocuments.documentId),
        )
        .leftJoin(
          schema.tsTopicDocuments,
          and(
            eq(schema.tsTopicDocuments.topicId, topicId),
            eq(schema.tsTopicDocuments.documentId, schema.tsDocuments.id),
          ),
        )
        .leftJoin(
          schema.tsDocumentSnapshots,
          eq(schema.tsDocumentSnapshots.id, schema.tsScanDocuments.snapshotId),
        )
        .where(eq(schema.tsScanDocuments.scanId, summaryScan.id))
        .all()
    : [];
  const citedRefs = new Set<number>();
  if (keyPoints) {
    const bullets =
      (keyPoints.content as { bullets?: { refs?: number[] }[] }).bullets ?? [];
    for (const b of bullets) for (const r of b.refs ?? []) citedRefs.add(r);
  }
  const documents = scanDocuments.map(({ scanDoc, doc, link, snap }) => ({
    refNo: link?.refNo ?? 0,
    documentId: doc.id,
    snapshotId: scanDoc.snapshotId,
    title: snap?.title ?? doc.title,
    url: snap?.url ?? doc.url,
    domain: snap?.domain ?? doc.domain,
    source: snap?.source ?? doc.source,
    author: snap?.author ?? doc.author,
    publishedAt: snap?.publishedAt ?? doc.publishedAt,
    relevance: scanDoc.relevance,
    changeKind: scanDoc.changeKind,
    readFull: scanDoc.readFull,
    corroborates: !(
      doc.source === "youtube" ||
      doc.source === "social" ||
      doc.source === "reddit" ||
      doc.source === "apify" ||
      /(facebook|tiktok|threads)\.com$/.test(doc.domain)
    ),
    cited: link ? citedRefs.has(link.refNo) : false,
  }));
  const formatsAvailable = [
    "key_points",
    ...summaries.filter((s) => s.format !== "key_points").map((s) => s.format),
  ];
  const inputArchives = db
    .select()
    .from(schema.tsInputArchives)
    .where(eq(schema.tsInputArchives.topicId, topicId))
    .orderBy(schema.tsInputArchives.position)
    .all();
  const shares = access.isOwner
    ? db
        .select({ userId: schema.users.id, name: schema.users.name })
        .from(schema.tsTopicShares)
        .innerJoin(
          schema.users,
          eq(schema.users.id, schema.tsTopicShares.userId),
        )
        .where(eq(schema.tsTopicShares.topicId, topicId))
        .all()
    : [];
  const view = db
    .select()
    .from(schema.tsTopicViews)
    .where(
      and(
        eq(schema.tsTopicViews.userId, user.id),
        eq(schema.tsTopicViews.topicId, topicId),
      ),
    )
    .get();
  const ownerRow = db
    .select({ name: schema.users.name, email: schema.users.email })
    .from(schema.users)
    .where(eq(schema.users.id, topic.ownerId))
    .get();
  return {
    topic: {
      ...topic,
      isOwner: access.isOwner,
      shared: access.shared,
      ownerName: ownerRow?.name ?? ownerRow?.email ?? null,
    },
    latestScan,
    latestFinishedScan: finishedScan ?? null,
    summaryScan,
    keyPoints,
    formats: summaries
      .filter((s) => s.format !== "key_points")
      .map((s) => ({
        format: s.format,
        id: s.id,
        createdAt: s.createdAt,
        model: s.model,
      })),
    formatsAvailable,
    documents,
    inputArchives,
    shares,
    lastSeenScanId: view?.lastSeenScanId ?? null,
    sharees: access.isOwner ? shares.length : undefined,
  };
}

export function topicSummaryForScan(db: DB, scanId: number) {
  const summaries = db
    .select()
    .from(schema.tsSummaries)
    .where(eq(schema.tsSummaries.scanId, scanId))
    .all();
  return {
    scan: db
      .select()
      .from(schema.tsScans)
      .where(eq(schema.tsScans.id, scanId))
      .get(),
    summaries,
    keyPoints: summaries.find((s) => s.format === "key_points") ?? null,
  };
}

export function exportTopic(
  db: DB,
  user: { id: string },
  topicId: number,
  format: "md" | "json",
) {
  const detail = topicDetail(db, user, topicId);
  const content = detail.keyPoints?.content as
    | {
        bullets?: {
          text: string;
          refs: number[];
          section?: string;
          head?: string;
          labels?: string[];
        }[];
      }
    | undefined;
  const bullets = content?.bullets ?? [];
  if (format === "json") {
    return {
      filename: `topic-${topicId}.json`,
      contentType: "application/json; charset=utf-8",
      body: JSON.stringify(
        {
          topic: {
            id: detail.topic.id,
            title: detail.topic.title,
            mode: detail.topic.mode,
            time_window: detail.topic.timeWindow,
            status: detail.topic.status,
            created_at: detail.topic.createdAt,
          },
          scan_id: detail.summaryScan?.id ?? null,
          summary: { format: "key_points", bullets },
          documents: detail.documents.map((d) => ({
            ref_no: d.refNo,
            document_id: d.documentId,
            snapshot_id: d.snapshotId,
            title: d.title,
            url: d.url,
            domain: d.domain,
            source: d.source,
            published_at: d.publishedAt,
            relevance: d.relevance,
            corroborates: d.corroborates,
          })),
          exported_at: new Date().toISOString(),
        },
        null,
        2,
      ),
    };
  }
  const lines: string[] = [`# ${detail.topic.title}`, ""];
  if (
    detail.topic.brief &&
    typeof (detail.topic.brief as { summary?: string }).summary === "string"
  ) {
    lines.push((detail.topic.brief as { summary?: string }).summary ?? "", "");
  }
  if (bullets.length === 0) {
    lines.push("_Chưa có bản tóm tắt._", "");
  } else {
    let currentSection = "";
    for (const b of bullets) {
      const section = b.section?.trim() || "Khác";
      if (section !== currentSection) {
        currentSection = section;
        lines.push(`## ${section}`, "");
      }
      const labels = b.labels?.length ? ` _(${b.labels.join(", ")})_` : "";
      const head = b.head ? `**${b.head}:** ` : "";
      const refs = b.refs.map((r) => `[${r}]`).join("");
      lines.push(`- ${head}${b.text}${labels} ${refs}`);
    }
    lines.push("");
  }
  lines.push("## Nguồn", "");
  for (const d of detail.documents
    .filter((x) => x.cited || x.relevance >= 2)
    .sort((a, b) => a.refNo - b.refNo)) {
    const date = d.publishedAt
      ? new Date(d.publishedAt).toISOString().slice(0, 10)
      : "không rõ ngày";
    lines.push(`- [${d.refNo}] [${d.title}](${d.url}) — ${d.domain}, ${date}`);
  }
  lines.push("", `_Xuất lúc ${new Date().toISOString()}_`);
  return {
    filename: `topic-${topicId}.md`,
    contentType: "text/markdown; charset=utf-8",
    body: lines.join("\n"),
  };
}

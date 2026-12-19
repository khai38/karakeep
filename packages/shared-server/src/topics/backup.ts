import { and, asc, desc, eq, inArray, isNull, sql } from "drizzle-orm";

import type { DB, KarakeepDBTransaction } from "@karakeep/db";
import { schema } from "@karakeep/db";
import type {
  ZExportTsData,
  zExportTsDocumentSchema,
  zExportTsSnapshotSchema,
} from "@karakeep/shared/import-export";
import type { z } from "zod";

type TsDocumentExport = z.infer<typeof zExportTsDocumentSchema>;
type TsSnapshotExport = z.infer<typeof zExportTsSnapshotSchema>;

type SyncDb = DB | KarakeepDBTransaction;

function toMs(value: Date | null | undefined): number | null {
  return value ? value.getTime() : null;
}

function toDate(
  value: number | null | undefined,
  fallback?: Date,
): Date | null {
  if (value === null || value === undefined) return fallback ?? null;
  return new Date(value);
}

/**
 * Collects all TopicScanner data owned by a user for a portable backup/export.
 * Only user-owned data is included; shared documents/snapshots referenced by
 * the user's topics, library, annotations and related items are embedded so the
 * backup can be restored on a fresh instance.
 */
export function exportTopicScannerData(db: DB, userId: string): ZExportTsData {
  const topics = db
    .select()
    .from(schema.tsTopics)
    .where(eq(schema.tsTopics.ownerId, userId))
    .orderBy(asc(schema.tsTopics.id))
    .all();
  const topicIds = topics.map((t) => t.id);

  const topicDocs = topicIds.length
    ? db
        .select({
          topicId: schema.tsTopicDocuments.topicId,
          documentId: schema.tsTopicDocuments.documentId,
          refNo: schema.tsTopicDocuments.refNo,
          firstSeenAt: schema.tsTopicDocuments.firstSeenAt,
          canonicalUrl: schema.tsDocuments.canonicalUrl,
        })
        .from(schema.tsTopicDocuments)
        .innerJoin(
          schema.tsDocuments,
          eq(schema.tsDocuments.id, schema.tsTopicDocuments.documentId),
        )
        .where(inArray(schema.tsTopicDocuments.topicId, topicIds))
        .orderBy(asc(schema.tsTopicDocuments.id))
        .all()
    : [];

  const seenUrls = topicIds.length
    ? db
        .select({
          topicId: schema.tsTopicSeenUrls.topicId,
          canonicalUrl: schema.tsTopicSeenUrls.canonicalUrl,
          firstSeenAt: schema.tsTopicSeenUrls.firstSeenAt,
        })
        .from(schema.tsTopicSeenUrls)
        .where(inArray(schema.tsTopicSeenUrls.topicId, topicIds))
        .orderBy(asc(schema.tsTopicSeenUrls.id))
        .all()
    : [];

  const savedSources = db
    .select()
    .from(schema.tsSavedSources)
    .where(eq(schema.tsSavedSources.ownerId, userId))
    .orderBy(asc(schema.tsSavedSources.id))
    .all();

  const annotations = db
    .select()
    .from(schema.tsAnnotations)
    .where(eq(schema.tsAnnotations.ownerId, userId))
    .orderBy(asc(schema.tsAnnotations.id))
    .all();

  const watches = db
    .select()
    .from(schema.tsRelatedWatches)
    .where(eq(schema.tsRelatedWatches.ownerId, userId))
    .orderBy(asc(schema.tsRelatedWatches.id))
    .all();
  const watchIds = watches.map((w) => w.id);

  const bookmarkWatchIds = watches
    .map((w) => w.bookmarkId)
    .filter((id): id is string => Boolean(id));
  const bookmarkUrlById = new Map<string, string>();
  if (bookmarkWatchIds.length) {
    const rows = db
      .select({
        bookmarkId: schema.bookmarks.id,
        url: schema.bookmarkLinks.url,
      })
      .from(schema.bookmarks)
      .innerJoin(
        schema.bookmarkLinks,
        eq(schema.bookmarkLinks.id, schema.bookmarks.id),
      )
      .where(
        and(
          eq(schema.bookmarks.userId, userId),
          inArray(schema.bookmarks.id, bookmarkWatchIds),
        ),
      )
      .all();
    for (const row of rows) bookmarkUrlById.set(row.bookmarkId, row.url);
  }

  const relatedItems = watchIds.length
    ? db
        .select({
          item: schema.tsRelatedItems,
          documentCanonicalUrl: schema.tsDocuments.canonicalUrl,
          snapshotContentHash: schema.tsDocumentSnapshots.contentHash,
        })
        .from(schema.tsRelatedItems)
        .innerJoin(
          schema.tsDocuments,
          eq(schema.tsDocuments.id, schema.tsRelatedItems.documentId),
        )
        .innerJoin(
          schema.tsDocumentSnapshots,
          eq(schema.tsDocumentSnapshots.id, schema.tsRelatedItems.snapshotId),
        )
        .where(inArray(schema.tsRelatedItems.watchId, watchIds))
        .orderBy(asc(schema.tsRelatedItems.id))
        .all()
    : [];

  const notifications = db
    .select()
    .from(schema.tsNotifications)
    .where(eq(schema.tsNotifications.userId, userId))
    .orderBy(asc(schema.tsNotifications.id))
    .all();

  const documentIdSet = new Set<number>();
  for (const td of topicDocs) documentIdSet.add(td.documentId);
  for (const s of savedSources) documentIdSet.add(s.documentId);
  for (const a of annotations) documentIdSet.add(a.documentId);
  for (const r of relatedItems) documentIdSet.add(r.item.documentId);

  const snapshotIdSet = new Set<number>();
  for (const s of savedSources) snapshotIdSet.add(s.snapshotId);
  for (const a of annotations) snapshotIdSet.add(a.snapshotId);
  for (const r of relatedItems) snapshotIdSet.add(r.item.snapshotId);

  // Topic documents are searched through their latest snapshot, so export it
  // too; otherwise restored topics would have no snapshot to search.
  const topicDocIdSet = new Set<number>();
  for (const td of topicDocs) topicDocIdSet.add(td.documentId);
  const topicDocIds = [...topicDocIdSet];
  const topicDocSnapshots = topicDocIds.length
    ? db
        .select()
        .from(schema.tsDocumentSnapshots)
        .where(inArray(schema.tsDocumentSnapshots.documentId, topicDocIds))
        .orderBy(
          asc(schema.tsDocumentSnapshots.documentId),
          desc(schema.tsDocumentSnapshots.version),
        )
        .all()
    : [];
  const topicDocSnapshotByDoc = new Map<
    number,
    (typeof topicDocSnapshots)[number]
  >();
  for (const snapshot of topicDocSnapshots) {
    if (!topicDocSnapshotByDoc.has(snapshot.documentId)) {
      topicDocSnapshotByDoc.set(snapshot.documentId, snapshot);
      snapshotIdSet.add(snapshot.id);
    }
  }

  if (snapshotIdSet.size) {
    const snapshotRows = db
      .select({ documentId: schema.tsDocumentSnapshots.documentId })
      .from(schema.tsDocumentSnapshots)
      .where(inArray(schema.tsDocumentSnapshots.id, [...snapshotIdSet]))
      .all();
    for (const row of snapshotRows) documentIdSet.add(row.documentId);
  }

  const documentIds = [...documentIdSet];
  const docs = documentIds.length
    ? db
        .select()
        .from(schema.tsDocuments)
        .where(inArray(schema.tsDocuments.id, documentIds))
        .orderBy(asc(schema.tsDocuments.id))
        .all()
    : [];
  const docById = new Map(docs.map((d) => [d.id, d]));

  const snapshotIds = [...snapshotIdSet];
  const snapshots = snapshotIds.length
    ? db
        .select()
        .from(schema.tsDocumentSnapshots)
        .where(inArray(schema.tsDocumentSnapshots.id, snapshotIds))
        .orderBy(asc(schema.tsDocumentSnapshots.id))
        .all()
    : [];

  const exportedDocs: TsDocumentExport[] = docs.map((d) => ({
    canonicalUrl: d.canonicalUrl,
    url: d.url,
    source: d.source,
    domain: d.domain,
    title: d.title,
    text: d.text,
    publishedAt: toMs(d.publishedAt),
    publishedDateOnly: d.publishedDateOnly,
    author: d.author,
    contentHash: d.contentHash,
    fullText: d.fullText,
    etag: d.etag,
    lastModified: d.lastModified,
    fetchedAt: d.fetchedAt.getTime(),
    searchNorm: d.searchNorm,
    createdAt: d.createdAt?.getTime(),
  }));

  const exportedSnapshots: TsSnapshotExport[] = snapshots.flatMap((s) => {
    const doc = docById.get(s.documentId);
    if (!doc) return [];
    return [
      {
        documentCanonicalUrl: doc.canonicalUrl,
        version: s.version,
        contentHash: s.contentHash,
        url: s.url,
        source: s.source,
        domain: s.domain,
        title: s.title,
        author: s.author,
        publishedAt: toMs(s.publishedAt),
        publishedDateOnly: s.publishedDateOnly,
        text: s.text,
        fullText: s.fullText,
        fetchedAt: s.fetchedAt.getTime(),
        createdAt: s.createdAt?.getTime(),
      },
    ];
  });

  return {
    topics: topics.map((t) => ({
      id: t.id,
      title: t.title,
      rawInput: t.rawInput,
      brief: t.brief,
      queries: t.queries,
      timeWindow: t.timeWindow,
      mode: t.mode,
      frequencyHours: t.frequencyHours,
      watchUntil: toMs(t.watchUntil),
      status: t.status,
      nextScanAt: toMs(t.nextScanAt),
      lastYoutubeScanAt: toMs(t.lastYoutubeScanAt),
      searchNorm: t.searchNorm,
      visibility: t.visibility,
      communityHidden: t.communityHiddenAt !== null,
      createdAt: t.createdAt?.getTime(),
      updatedAt: t.updatedAt?.getTime(),
      documents: topicDocs
        .filter((td) => td.topicId === t.id)
        .map((td) => ({
          documentCanonicalUrl: td.canonicalUrl,
          refNo: td.refNo,
          firstSeenAt: td.firstSeenAt?.getTime(),
          snapshotContentHash: topicDocSnapshotByDoc.get(td.documentId)
            ?.contentHash,
        })),
      seenUrls: seenUrls
        .filter((su) => su.topicId === t.id)
        .map((su) => ({
          canonicalUrl: su.canonicalUrl,
          firstSeenAt: su.firstSeenAt?.getTime(),
        })),
    })),
    documents: exportedDocs,
    snapshots: exportedSnapshots,
    savedSources: savedSources.flatMap((s) => {
      const doc = docById.get(s.documentId);
      const snapshot = snapshots.find((sn) => sn.id === s.snapshotId);
      if (!doc || !snapshot) return [];
      return [
        {
          id: s.id,
          documentCanonicalUrl: doc.canonicalUrl,
          snapshotContentHash: snapshot.contentHash,
          sharedTopicOldId: s.sharedTopicId,
          note: s.note,
          visibility: s.visibility,
          communityHidden: s.communityHiddenAt !== null,
          origin: s.origin,
          originId: s.originId,
          createdAt: s.createdAt?.getTime(),
          updatedAt: s.updatedAt?.getTime(),
          deletedAt: toMs(s.deletedAt),
        },
      ];
    }),
    annotations: annotations.flatMap((a) => {
      const doc = docById.get(a.documentId);
      const snapshot = snapshots.find((sn) => sn.id === a.snapshotId);
      if (!doc || !snapshot) return [];
      return [
        {
          id: a.id,
          savedSourceOldId: a.savedSourceId,
          documentCanonicalUrl: doc.canonicalUrl,
          snapshotContentHash: snapshot.contentHash,
          kind: a.kind,
          body: a.body,
          quote: a.quote,
          charStart: a.charStart,
          charEnd: a.charEnd,
          searchNorm: a.searchNorm,
          createdAt: a.createdAt?.getTime(),
          updatedAt: a.updatedAt?.getTime(),
        },
      ];
    }),
    relatedWatches: watches.map((w) => ({
      id: w.id,
      subjectKind: w.subjectKind,
      subjectId: w.subjectId,
      topicOldId: w.topicId,
      savedSourceOldId: w.savedSourceId,
      bookmarkOldId: w.bookmarkId,
      bookmarkUrl: w.bookmarkId
        ? (bookmarkUrlById.get(w.bookmarkId) ?? null)
        : null,
      enabled: w.enabled,
      frequencyHours: w.frequencyHours,
      lookbackDays: w.lookbackDays,
      seedJson: w.seedJson,
      seedUpdatedAt: toMs(w.seedUpdatedAt),
      nextRunAt: toMs(w.nextRunAt),
      lastRunAt: toMs(w.lastRunAt),
      lastStatus: w.lastStatus,
      lastError: w.lastError,
      createdAt: w.createdAt?.getTime(),
      updatedAt: w.updatedAt?.getTime(),
    })),
    relatedItems: relatedItems.map(
      ({ item, documentCanonicalUrl, snapshotContentHash }) => ({
        watchOldId: item.watchId,
        documentCanonicalUrl,
        snapshotContentHash,
        canonicalUrl: item.canonicalUrl,
        title: item.title,
        domain: item.domain,
        source: item.source,
        author: item.author,
        publishedAt: toMs(item.publishedAt),
        relevance: item.relevance,
        reason: item.reason,
        evidenceQuote: item.evidenceQuote,
        matchedOn: item.matchedOn,
        contentHash: item.contentHash,
        refNo: item.refNo,
        status: item.status,
        savedSourceOldId: item.savedSourceId,
        firstSeenAt: item.firstSeenAt?.getTime(),
        createdAt: item.createdAt?.getTime(),
      }),
    ),
    notifications: notifications.map((n) => ({
      topicOldId: n.topicId,
      kind: n.kind,
      payload: n.payload,
      dedupeKey: n.dedupeKey,
      readAt: toMs(n.readAt),
      createdAt: n.createdAt?.getTime(),
    })),
  };
}

export interface RestoreTopicScannerCounts {
  topics: number;
  documents: number;
  snapshots: number;
  savedSources: number;
  annotations: number;
  relatedWatches: number;
  relatedItems: number;
  notifications: number;
  skippedRelatedWatches: number;
}

export class TopicScannerRestoreError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "TopicScannerRestoreError";
  }
}

/**
 * Restores a TopicScanner backup export into the given user's account.
 * Restore is idempotent for active library entries, annotations, watches and
 * notification dedupe keys; unknown referenced documents fail loudly rather
 * than silently dropping user data.
 */
export function restoreTopicScannerDataSync(
  db: DB,
  userId: string,
  data: ZExportTsData,
): RestoreTopicScannerCounts {
  return db.transaction((tx) => restoreInternal(tx, userId, data));
}

function restoreInternal(
  db: SyncDb,
  userId: string,
  data: ZExportTsData,
): RestoreTopicScannerCounts {
  const counts: RestoreTopicScannerCounts = {
    topics: 0,
    documents: 0,
    snapshots: 0,
    savedSources: 0,
    annotations: 0,
    relatedWatches: 0,
    relatedItems: 0,
    notifications: 0,
    skippedRelatedWatches: 0,
  };
  const docExports = new Map(
    (data.documents ?? []).map((d) => [d.canonicalUrl, d]),
  );
  const snapshotExports = new Map(
    (data.snapshots ?? []).map((s) => [
      `${s.documentCanonicalUrl}\u0000${s.contentHash}`,
      s,
    ]),
  );
  const documentIdByUrl = new Map<string, number>();
  const snapshotIdByKey = new Map<string, number>();
  const topicIdMap = new Map<number, number>();
  const savedSourceIdMap = new Map<number, number>();
  const watchIdMap = new Map<number, number>();

  const ensureDocument = (canonicalUrl: string): number => {
    const cached = documentIdByUrl.get(canonicalUrl);
    if (cached !== undefined) return cached;
    const existing = db
      .select({ id: schema.tsDocuments.id })
      .from(schema.tsDocuments)
      .where(eq(schema.tsDocuments.canonicalUrl, canonicalUrl))
      .get();
    if (existing) {
      documentIdByUrl.set(canonicalUrl, existing.id);
      return existing.id;
    }
    const doc = docExports.get(canonicalUrl);
    if (!doc) {
      throw new TopicScannerRestoreError(
        `Không thể khôi phục dữ liệu chủ đề: thiếu tài liệu ${canonicalUrl} trong bản sao lưu.`,
      );
    }
    const now = new Date();
    const inserted = db
      .insert(schema.tsDocuments)
      .values({
        canonicalUrl: doc.canonicalUrl,
        url: doc.url,
        source: doc.source,
        domain: doc.domain,
        title: doc.title,
        text: doc.text ?? "",
        publishedAt: toDate(doc.publishedAt),
        publishedDateOnly: doc.publishedDateOnly ?? false,
        author: doc.author ?? null,
        contentHash: doc.contentHash,
        fullText: doc.fullText ?? false,
        etag: doc.etag ?? null,
        lastModified: doc.lastModified ?? null,
        fetchedAt: toDate(doc.fetchedAt, now)!,
        searchNorm: doc.searchNorm ?? "",
        createdAt: toDate(doc.createdAt, now),
      })
      .returning({ id: schema.tsDocuments.id })
      .get();
    documentIdByUrl.set(canonicalUrl, inserted.id);
    counts.documents++;
    return inserted.id;
  };

  const ensureSnapshot = (
    documentId: number,
    documentCanonicalUrl: string,
    contentHash: string,
  ): number => {
    const key = `${documentCanonicalUrl}\u0000${contentHash}`;
    const cached = snapshotIdByKey.get(key);
    if (cached !== undefined) return cached;
    const existing = db
      .select({ id: schema.tsDocumentSnapshots.id })
      .from(schema.tsDocumentSnapshots)
      .where(
        and(
          eq(schema.tsDocumentSnapshots.documentId, documentId),
          eq(schema.tsDocumentSnapshots.contentHash, contentHash),
        ),
      )
      .get();
    if (existing) {
      snapshotIdByKey.set(key, existing.id);
      return existing.id;
    }
    const snap = snapshotExports.get(key);
    if (!snap) {
      throw new TopicScannerRestoreError(
        `Không thể khôi phục dữ liệu chủ đề: thiếu bản lưu ${contentHash} của ${documentCanonicalUrl}.`,
      );
    }
    const maxVersion = db
      .select({
        max: sql<number>`coalesce(max(${schema.tsDocumentSnapshots.version}), 0)`,
      })
      .from(schema.tsDocumentSnapshots)
      .where(eq(schema.tsDocumentSnapshots.documentId, documentId))
      .get();
    const version = Number(maxVersion?.max ?? 0) + 1;
    const now = new Date();
    const inserted = db
      .insert(schema.tsDocumentSnapshots)
      .values({
        documentId,
        version,
        contentHash: snap.contentHash,
        url: snap.url,
        source: snap.source,
        domain: snap.domain,
        title: snap.title,
        author: snap.author ?? null,
        publishedAt: toDate(snap.publishedAt),
        publishedDateOnly: snap.publishedDateOnly ?? false,
        text: snap.text ?? "",
        fullText: snap.fullText ?? false,
        fetchedAt: toDate(snap.fetchedAt, now)!,
        createdAt: toDate(snap.createdAt, now),
      })
      .returning({ id: schema.tsDocumentSnapshots.id })
      .get();
    snapshotIdByKey.set(key, inserted.id);
    counts.snapshots++;
    return inserted.id;
  };

  for (const topic of data.topics ?? []) {
    const now = new Date();
    const createdAt = toDate(topic.createdAt, now)!;
    const existingTopic = db
      .select({ id: schema.tsTopics.id })
      .from(schema.tsTopics)
      .where(
        and(
          eq(schema.tsTopics.ownerId, userId),
          eq(schema.tsTopics.title, topic.title),
          eq(schema.tsTopics.createdAt, createdAt),
        ),
      )
      .get();
    if (existingTopic) {
      topicIdMap.set(topic.id, existingTopic.id);
      continue;
    }
    const inserted = db
      .insert(schema.tsTopics)
      .values({
        ownerId: userId,
        title: topic.title,
        rawInput: topic.rawInput ?? null,
        brief: topic.brief ?? {},
        queries: topic.queries ?? [],
        timeWindow: topic.timeWindow ?? "7d",
        mode: topic.mode ?? "once",
        frequencyHours: topic.frequencyHours ?? null,
        watchUntil: toDate(topic.watchUntil),
        status: topic.status ?? "stopped",
        nextScanAt: toDate(topic.nextScanAt),
        lastYoutubeScanAt: toDate(topic.lastYoutubeScanAt),
        searchNorm: topic.searchNorm ?? "",
        visibility: topic.visibility ?? "private",
        communityHiddenAt: topic.communityHidden ? new Date() : null,
        communityHiddenBy: null,
        communityHiddenReason: null,
        createdAt,
        updatedAt: toDate(topic.updatedAt, now),
      })
      .returning({ id: schema.tsTopics.id })
      .get();
    topicIdMap.set(topic.id, inserted.id);
    counts.topics++;

    for (const td of topic.documents ?? []) {
      const documentId = ensureDocument(td.documentCanonicalUrl);
      if (td.snapshotContentHash) {
        ensureSnapshot(
          documentId,
          td.documentCanonicalUrl,
          td.snapshotContentHash,
        );
      }
      db.insert(schema.tsTopicDocuments)
        .values({
          topicId: inserted.id,
          documentId,
          refNo: td.refNo,
          firstSeenAt: toDate(td.firstSeenAt),
        })
        .onConflictDoNothing()
        .run();
    }
    for (const su of topic.seenUrls ?? []) {
      db.insert(schema.tsTopicSeenUrls)
        .values({
          topicId: inserted.id,
          canonicalUrl: su.canonicalUrl,
          firstSeenAt: toDate(su.firstSeenAt),
        })
        .onConflictDoNothing()
        .run();
    }
    // A restored topic must not be scanned automatically until the user
    // explicitly resumes it.
    if (topic.mode === "watch" && topic.status === "active") {
      db.update(schema.tsTopics)
        .set({ status: "stopped", nextScanAt: null })
        .where(eq(schema.tsTopics.id, inserted.id))
        .run();
    }
  }

  for (const source of data.savedSources ?? []) {
    const documentId = ensureDocument(source.documentCanonicalUrl);
    const snapshotId = ensureSnapshot(
      documentId,
      source.documentCanonicalUrl,
      source.snapshotContentHash,
    );
    if (source.deletedAt === null || source.deletedAt === undefined) {
      const existing = db
        .select({ id: schema.tsSavedSources.id })
        .from(schema.tsSavedSources)
        .where(
          and(
            eq(schema.tsSavedSources.ownerId, userId),
            eq(schema.tsSavedSources.documentId, documentId),
            isNull(schema.tsSavedSources.deletedAt),
          ),
        )
        .get();
      if (existing) {
        savedSourceIdMap.set(source.id, existing.id);
        continue;
      }
    }
    const now = new Date();
    const inserted = db
      .insert(schema.tsSavedSources)
      .values({
        ownerId: userId,
        documentId,
        snapshotId,
        sharedTopicId:
          source.sharedTopicOldId !== null &&
          source.sharedTopicOldId !== undefined
            ? (topicIdMap.get(source.sharedTopicOldId) ?? null)
            : null,
        note: source.note ?? "",
        visibility: source.visibility ?? "private",
        communityHiddenAt: source.communityHidden ? new Date() : null,
        communityHiddenBy: null,
        communityHiddenReason: null,
        origin: source.origin ?? null,
        originId: source.originId ?? null,
        createdAt: toDate(source.createdAt, now),
        updatedAt: toDate(source.updatedAt, now),
        deletedAt: toDate(source.deletedAt),
      })
      .returning({ id: schema.tsSavedSources.id })
      .get();
    savedSourceIdMap.set(source.id, inserted.id);
    counts.savedSources++;
  }

  for (const annotation of data.annotations ?? []) {
    const documentId = ensureDocument(annotation.documentCanonicalUrl);
    const snapshotId = ensureSnapshot(
      documentId,
      annotation.documentCanonicalUrl,
      annotation.snapshotContentHash,
    );
    const existing = db
      .select({ id: schema.tsAnnotations.id })
      .from(schema.tsAnnotations)
      .where(
        and(
          eq(schema.tsAnnotations.ownerId, userId),
          eq(schema.tsAnnotations.documentId, documentId),
          eq(schema.tsAnnotations.snapshotId, snapshotId),
          eq(schema.tsAnnotations.kind, annotation.kind),
          eq(schema.tsAnnotations.body, annotation.body ?? ""),
          annotation.quote === null || annotation.quote === undefined
            ? isNull(schema.tsAnnotations.quote)
            : eq(schema.tsAnnotations.quote, annotation.quote),
          annotation.charStart === null || annotation.charStart === undefined
            ? isNull(schema.tsAnnotations.charStart)
            : eq(schema.tsAnnotations.charStart, annotation.charStart),
          annotation.charEnd === null || annotation.charEnd === undefined
            ? isNull(schema.tsAnnotations.charEnd)
            : eq(schema.tsAnnotations.charEnd, annotation.charEnd),
        ),
      )
      .get();
    if (existing) continue;
    const now = new Date();
    db.insert(schema.tsAnnotations)
      .values({
        ownerId: userId,
        savedSourceId:
          annotation.savedSourceOldId !== null &&
          annotation.savedSourceOldId !== undefined
            ? (savedSourceIdMap.get(annotation.savedSourceOldId) ?? null)
            : null,
        documentId,
        snapshotId,
        kind: annotation.kind,
        body: annotation.body ?? "",
        quote: annotation.quote ?? null,
        charStart: annotation.charStart ?? null,
        charEnd: annotation.charEnd ?? null,
        searchNorm: annotation.searchNorm ?? "",
        createdAt: toDate(annotation.createdAt, now),
        updatedAt: toDate(annotation.updatedAt, now),
      })
      .run();
    counts.annotations++;
  }

  for (const watch of data.relatedWatches ?? []) {
    let subjectId: string;
    let topicId: number | null = null;
    let savedSourceId: number | null = null;
    let bookmarkId: string | null = null;
    if (watch.subjectKind === "topic") {
      const oldTopicId = watch.topicOldId ?? Number(watch.subjectId);
      const mapped = topicIdMap.get(oldTopicId);
      if (mapped === undefined) {
        counts.skippedRelatedWatches++;
        continue;
      }
      topicId = mapped;
      subjectId = String(mapped);
    } else if (watch.subjectKind === "saved_source") {
      const oldSavedId = watch.savedSourceOldId ?? Number(watch.subjectId);
      const mapped = savedSourceIdMap.get(oldSavedId);
      if (mapped === undefined) {
        counts.skippedRelatedWatches++;
        continue;
      }
      savedSourceId = mapped;
      subjectId = String(mapped);
    } else {
      let found: { id: string } | undefined;
      if (watch.bookmarkUrl) {
        found = db
          .select({ id: schema.bookmarks.id })
          .from(schema.bookmarks)
          .innerJoin(
            schema.bookmarkLinks,
            eq(schema.bookmarkLinks.id, schema.bookmarks.id),
          )
          .where(
            and(
              eq(schema.bookmarks.userId, userId),
              eq(schema.bookmarkLinks.url, watch.bookmarkUrl),
            ),
          )
          .get();
      }
      if (!found && watch.bookmarkOldId) {
        found = db
          .select({ id: schema.bookmarks.id })
          .from(schema.bookmarks)
          .where(
            and(
              eq(schema.bookmarks.userId, userId),
              eq(schema.bookmarks.id, watch.bookmarkOldId),
            ),
          )
          .get();
      }
      if (!found) {
        counts.skippedRelatedWatches++;
        continue;
      }
      bookmarkId = found.id;
      subjectId = found.id;
    }

    const existing = db
      .select({ id: schema.tsRelatedWatches.id })
      .from(schema.tsRelatedWatches)
      .where(
        and(
          eq(schema.tsRelatedWatches.ownerId, userId),
          eq(schema.tsRelatedWatches.subjectKind, watch.subjectKind),
          eq(schema.tsRelatedWatches.subjectId, subjectId),
        ),
      )
      .get();
    if (existing) {
      watchIdMap.set(watch.id, existing.id);
      continue;
    }
    const now = new Date();
    const inserted = db
      .insert(schema.tsRelatedWatches)
      .values({
        ownerId: userId,
        subjectKind: watch.subjectKind,
        subjectId,
        topicId,
        savedSourceId,
        bookmarkId,
        // Restored watches start paused so a restore never triggers scans or
        // spending until the user explicitly resumes them.
        enabled: false,
        frequencyHours: watch.frequencyHours ?? 24,
        lookbackDays: watch.lookbackDays ?? 7,
        seedJson: watch.seedJson ?? {},
        seedUpdatedAt: toDate(watch.seedUpdatedAt),
        nextRunAt: null,
        lastRunAt: toDate(watch.lastRunAt),
        lastStatus: watch.lastStatus ?? null,
        lastError: watch.lastError ?? null,
        createdAt: toDate(watch.createdAt, now),
        updatedAt: toDate(watch.updatedAt, now),
      })
      .returning({ id: schema.tsRelatedWatches.id })
      .get();
    watchIdMap.set(watch.id, inserted.id);
    counts.relatedWatches++;
  }

  for (const item of data.relatedItems ?? []) {
    const watchId = watchIdMap.get(item.watchOldId);
    if (watchId === undefined) continue;
    const documentId = ensureDocument(item.documentCanonicalUrl);
    const snapshotId = ensureSnapshot(
      documentId,
      item.documentCanonicalUrl,
      item.snapshotContentHash,
    );
    const now = new Date();
    const inserted = db
      .insert(schema.tsRelatedItems)
      .values({
        watchId,
        runId: null,
        documentId,
        snapshotId,
        canonicalUrl: item.canonicalUrl,
        title: item.title,
        domain: item.domain,
        source: item.source,
        author: item.author ?? null,
        publishedAt: toDate(item.publishedAt),
        relevance: item.relevance ?? 0,
        reason: item.reason,
        evidenceQuote: item.evidenceQuote ?? null,
        matchedOn: item.matchedOn ?? {},
        contentHash: item.contentHash,
        refNo: item.refNo,
        status: item.status ?? "new",
        savedSourceId:
          item.savedSourceOldId !== null && item.savedSourceOldId !== undefined
            ? (savedSourceIdMap.get(item.savedSourceOldId) ?? null)
            : null,
        firstSeenAt: toDate(item.firstSeenAt, now)!,
        createdAt: toDate(item.createdAt, now),
      })
      .onConflictDoNothing()
      .returning({ id: schema.tsRelatedItems.id })
      .get();
    if (inserted) counts.relatedItems++;
  }

  for (const notification of data.notifications ?? []) {
    if (notification.kind === "budget_alert") {
      // Budget alerts are operational notices regenerated by the live budget
      // monitor; restoring stale alerts would misrepresent current spend.
      continue;
    }
    const inserted = db
      .insert(schema.tsNotifications)
      .values({
        userId,
        topicId:
          notification.topicOldId !== null &&
          notification.topicOldId !== undefined
            ? (topicIdMap.get(notification.topicOldId) ?? null)
            : null,
        scanId: null,
        kind: notification.kind,
        payload: notification.payload ?? {},
        dedupeKey: notification.dedupeKey ?? null,
        readAt: toDate(notification.readAt),
        createdAt: toDate(notification.createdAt, new Date()),
      })
      .onConflictDoNothing()
      .returning({ id: schema.tsNotifications.id })
      .get();
    if (inserted) counts.notifications++;
  }

  return counts;
}

import { and, desc, eq } from "drizzle-orm";

import type { DB } from "@karakeep/db";
import { schema } from "@karakeep/db";

import { sha256Hex } from "./text";

export interface DocumentFields {
  canonicalUrl: string;
  url: string;
  source: string;
  domain: string;
  title: string;
  text: string;
  author?: string | null;
  publishedAt?: Date | null;
  publishedDateOnly?: boolean;
  contentHash?: string;
  fullText?: boolean;
  etag?: string | null;
  lastModified?: string | null;
  fetchedAt?: Date;
}

export function computeContentHash(title: string, text: string): string {
  return sha256Hex(
    `${title.trim().toLowerCase()}\n${text.replace(/\s+/g, " ").trim()}`,
  );
}

interface SnapshotFields {
  documentId: number;
  contentHash: string;
  url: string;
  source: string;
  domain: string;
  title: string;
  author: string | null;
  publishedAt: Date | null;
  publishedDateOnly: boolean;
  text: string;
  fullText: boolean;
  fetchedAt: Date;
}

/** Create an immutable snapshot for this document content, or return the existing one. */
export function ensureSnapshotSync(
  db: DB,
  doc: {
    id: number;
    contentHash: string;
    url: string;
    source: string;
    domain: string;
    title: string;
    author: string | null;
    publishedAt: Date | null;
    publishedDateOnly: boolean;
    text: string;
    fullText: boolean;
    fetchedAt: Date;
  },
): { id: number; version: number; contentHash: string } {
  const existing = db
    .select()
    .from(schema.tsDocumentSnapshots)
    .where(
      and(
        eq(schema.tsDocumentSnapshots.documentId, doc.id),
        eq(schema.tsDocumentSnapshots.contentHash, doc.contentHash),
      ),
    )
    .get();
  if (existing)
    return {
      id: existing.id,
      version: existing.version,
      contentHash: existing.contentHash,
    };
  return db.transaction((tx) => {
    const again = tx
      .select()
      .from(schema.tsDocumentSnapshots)
      .where(
        and(
          eq(schema.tsDocumentSnapshots.documentId, doc.id),
          eq(schema.tsDocumentSnapshots.contentHash, doc.contentHash),
        ),
      )
      .get();
    if (again)
      return {
        id: again.id,
        version: again.version,
        contentHash: again.contentHash,
      };
    const latest = tx
      .select({ version: schema.tsDocumentSnapshots.version })
      .from(schema.tsDocumentSnapshots)
      .where(eq(schema.tsDocumentSnapshots.documentId, doc.id))
      .orderBy(desc(schema.tsDocumentSnapshots.version))
      .limit(1)
      .get();
    const version = (latest?.version ?? 0) + 1;
    const fields: SnapshotFields = {
      documentId: doc.id,
      contentHash: doc.contentHash,
      url: doc.url,
      source: doc.source,
      domain: doc.domain,
      title: doc.title,
      author: doc.author,
      publishedAt: doc.publishedAt,
      publishedDateOnly: doc.publishedDateOnly,
      text: doc.text,
      fullText: doc.fullText,
      fetchedAt: doc.fetchedAt,
    };
    const inserted = tx
      .insert(schema.tsDocumentSnapshots)
      .values({ ...fields, version, createdAt: new Date() })
      .returning({ id: schema.tsDocumentSnapshots.id })
      .get();
    return { id: inserted.id, version, contentHash: doc.contentHash };
  });
}

export function latestSnapshotForDocument(db: DB, documentId: number) {
  return db
    .select()
    .from(schema.tsDocumentSnapshots)
    .where(eq(schema.tsDocumentSnapshots.documentId, documentId))
    .orderBy(desc(schema.tsDocumentSnapshots.version))
    .limit(1)
    .get();
}

export function latestSnapshotForTopicDocument(
  db: DB,
  topicId: number,
  documentId: number,
) {
  const row = db
    .select({ snapshotId: schema.tsScanDocuments.snapshotId })
    .from(schema.tsScanDocuments)
    .innerJoin(
      schema.tsScans,
      eq(schema.tsScans.id, schema.tsScanDocuments.scanId),
    )
    .where(
      and(
        eq(schema.tsScans.topicId, topicId),
        eq(schema.tsScanDocuments.documentId, documentId),
      ),
    )
    .orderBy(desc(schema.tsScans.createdAt))
    .limit(1)
    .get();
  if (row?.snapshotId) {
    return db
      .select()
      .from(schema.tsDocumentSnapshots)
      .where(eq(schema.tsDocumentSnapshots.id, row.snapshotId))
      .get();
  }
  return latestSnapshotForDocument(db, documentId);
}

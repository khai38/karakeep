import { and, eq } from "drizzle-orm";

import type { DB } from "@karakeep/db";
import { schema } from "@karakeep/db";

import { safeFetchText } from "./net";
import { ensureSnapshotSync, computeContentHash } from "./snapshots";
import {
  canonicalUrl,
  domainOf,
  extractReadableHtml,
  searchNorm,
} from "./text";
import type { ExtractedHtml } from "./text";

export function isDomainBlocked(db: DB, domain: string): boolean {
  if (!domain) return false;
  const host = domain.toLowerCase().replace(/^www\./, "");
  const rows = db
    .select({ domain: schema.tsDomainBlocks.domain })
    .from(schema.tsDomainBlocks)
    .all();
  return rows.some((r) => {
    const d = r.domain.toLowerCase().replace(/^www\./, "");
    return host === d || host.endsWith(`.${d}`);
  });
}

export async function fetchArticlePage(
  url: string,
  deps: {
    fetchImpl?: typeof fetch;
    isBlockedHost?: (host: string) => boolean;
    conditional?: { etag?: string | null; lastModified?: string | null };
  } = {},
): Promise<{
  finalUrl: string;
  html: ExtractedHtml;
  fullText: boolean;
  contentType: string;
  status: number;
  notModified: boolean;
  etag: string | null;
  lastModified: string | null;
}> {
  const headers: Record<string, string> = {};
  if (deps.conditional?.etag) {
    headers["if-none-match"] = deps.conditional.etag;
  }
  if (deps.conditional?.lastModified) {
    headers["if-modified-since"] = deps.conditional.lastModified;
  }
  const fetched = await safeFetchText(url, {
    fetchImpl: deps.fetchImpl,
    maxBytes: 4_000_000,
    isBlockedHost: deps.isBlockedHost,
    headers,
  });
  if (fetched.status === 304) {
    return {
      finalUrl: fetched.finalUrl,
      html: { title: "", text: "" },
      fullText: false,
      contentType: fetched.contentType,
      status: 304,
      notModified: true,
      etag: fetched.etag,
      lastModified: fetched.lastModified,
    };
  }
  if (fetched.status >= 400)
    throw new Error(`Trang trả về HTTP ${fetched.status}`);
  const ct = fetched.contentType.toLowerCase();
  if (ct.includes("application/json")) {
    let title = fetched.finalUrl;
    let text = fetched.body;
    try {
      const json = JSON.parse(fetched.body) as Record<string, unknown>;
      const post = (json.data ?? json) as Record<string, unknown>;
      if (typeof post.title === "string") title = post.title;
      if (typeof post.selftext === "string") text = post.selftext;
    } catch {
      // keep raw body
    }
    return {
      finalUrl: fetched.finalUrl,
      html: { title, text: text.slice(0, 50_000) },
      fullText: false,
      contentType: fetched.contentType,
      status: fetched.status,
      notModified: false,
      etag: fetched.etag,
      lastModified: fetched.lastModified,
    };
  }
  if (ct.includes("text/plain")) {
    return {
      finalUrl: fetched.finalUrl,
      html: { title: fetched.finalUrl, text: fetched.body.slice(0, 50_000) },
      fullText: true,
      contentType: fetched.contentType,
      status: fetched.status,
      notModified: false,
      etag: fetched.etag,
      lastModified: fetched.lastModified,
    };
  }
  const extracted = extractReadableHtml(fetched.body);
  return {
    finalUrl: fetched.finalUrl,
    html: extracted,
    fullText: extracted.text.length > 800,
    contentType: fetched.contentType,
    status: fetched.status,
    notModified: false,
    etag: fetched.etag,
    lastModified: fetched.lastModified,
  };
}

export interface UpsertDocInput {
  url: string;
  canonicalUrl?: string;
  source: string;
  title: string;
  text: string;
  author?: string | null;
  publishedAt?: Date | null;
  publishedDateOnly?: boolean;
  fullText?: boolean;
  fetchedAt?: Date;
  etag?: string | null;
  lastModified?: string | null;
}

export function upsertDocument(
  db: DB,
  input: UpsertDocInput,
): {
  document: typeof schema.tsDocuments.$inferSelect;
  snapshot: { id: number; version: number; contentHash: string };
} {
  const canonical = input.canonicalUrl ?? canonicalUrl(input.url);
  const domain = domainOf(canonical || input.url);
  const fetchedAt = input.fetchedAt ?? new Date();
  const contentHash = computeContentHash(input.title, input.text);
  const norm = searchNorm(`${input.title} ${input.text}`).slice(0, 240_000);
  const existing = db
    .select()
    .from(schema.tsDocuments)
    .where(eq(schema.tsDocuments.canonicalUrl, canonical))
    .get();
  let document: typeof schema.tsDocuments.$inferSelect;
  if (existing) {
    document = db
      .update(schema.tsDocuments)
      .set({
        url: input.url,
        source: input.source,
        domain,
        title: input.title,
        text: input.text,
        author: input.author ?? existing.author,
        publishedAt: input.publishedAt ?? existing.publishedAt,
        publishedDateOnly:
          input.publishedDateOnly ?? existing.publishedDateOnly,
        contentHash,
        fullText: input.fullText ?? existing.fullText,
        fetchedAt,
        searchNorm: norm,
        etag: input.etag ?? existing.etag,
        lastModified: input.lastModified ?? existing.lastModified,
      })
      .where(eq(schema.tsDocuments.id, existing.id))
      .returning()
      .get();
  } else {
    document = db
      .insert(schema.tsDocuments)
      .values({
        canonicalUrl: canonical,
        url: input.url,
        source: input.source,
        domain,
        title: input.title || domain || input.url,
        text: input.text,
        author: input.author ?? null,
        publishedAt: input.publishedAt ?? null,
        publishedDateOnly: input.publishedDateOnly ?? false,
        contentHash,
        fullText: input.fullText ?? false,
        fetchedAt,
        searchNorm: norm,
        etag: input.etag ?? null,
        lastModified: input.lastModified ?? null,
        createdAt: new Date(),
      })
      .returning()
      .get();
  }
  const snapshot = ensureSnapshotSync(db, {
    id: document.id,
    contentHash: document.contentHash,
    url: document.url,
    source: document.source,
    domain: document.domain,
    title: document.title,
    author: document.author,
    publishedAt: document.publishedAt,
    publishedDateOnly: document.publishedDateOnly,
    text: document.text,
    fullText: document.fullText,
    fetchedAt: document.fetchedAt,
  });
  return { document, snapshot };
}

export function getDocumentSnapshot(
  db: DB,
  documentId: number,
  snapshotId?: number | null,
) {
  if (snapshotId) {
    return db
      .select()
      .from(schema.tsDocumentSnapshots)
      .where(
        and(
          eq(schema.tsDocumentSnapshots.id, snapshotId),
          eq(schema.tsDocumentSnapshots.documentId, documentId),
        ),
      )
      .get();
  }
  const rows = db
    .select()
    .from(schema.tsDocumentSnapshots)
    .where(eq(schema.tsDocumentSnapshots.documentId, documentId))
    .orderBy(schema.tsDocumentSnapshots.version)
    .all();
  return rows[rows.length - 1];
}

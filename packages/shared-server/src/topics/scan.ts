import { and, desc, eq, ne, sql } from "drizzle-orm";

import type { DB } from "@karakeep/db";
import { schema } from "@karakeep/db";
import logger from "@karakeep/shared/logger";

import { auditLog, trackEvent } from "./audit";
import {
  BUDGET_EXHAUSTED,
  BudgetExhaustedError,
  requireBudgetSync,
} from "./budget";
import { fetchArticlePage, isDomainBlocked, upsertDocument } from "./documents";
import { callLlmJson } from "./llm";
import type { LlmDeps } from "./llm";
import { createNotification } from "./notifications";
import {
  BROADEN_SYSTEM,
  MAP_SYSTEM,
  PROMPT_VERSION,
  SCORE_SYSTEM,
} from "./prompts";
import { computeContentHash } from "./snapshots";
import { summarizeAndVerify } from "./summarize";
import {
  fetchApifySocial,
  fetchGoogleNews,
  fetchMedium,
  fetchReddit,
  fetchSearxng,
  fetchSocialSearxng,
  filterCandidates,
  fetchYoutubeChannels,
  fetchYoutubeSearch,
  recordSourceUsage,
  sourceEnabled,
} from "./sources";
import type { Candidate, SourceDeps, SourceOutcome } from "./sources";
import {
  makeUntrustedDelimiters,
  sanitizeUntrustedText,
  searchNorm,
  stripDelimiters,
  unsupportedNumbers,
} from "./text";
import type { Brief, Claim, RefInfo } from "./types";
import { cleanQueries } from "./topics";
import { fetchYoutubeVideoDetails, resolveYtdlpPath } from "./youtube";

export interface RunScanDeps extends SourceDeps {
  llmDeps?: LlmDeps;
  now?: () => Date;
  maxDocuments?: number;
  skipBroaden?: boolean;
}

export interface RunScanOutcome {
  scanId: number;
  status: "done" | "partial" | "failed" | "insufficient_data";
  error?: string;
  counts: Record<string, unknown>;
}

function finishScan(
  db: DB,
  scanId: number,
  status: "done" | "partial" | "failed" | "insufficient_data",
  updates: {
    counts?: Record<string, unknown>;
    error?: string | null;
    progress?: Record<string, unknown>;
  },
  now: Date,
): void {
  db.update(schema.tsScans)
    .set({
      status,
      counts: updates.counts ?? {},
      progress: updates.progress ?? {},
      error: updates.error ?? null,
      finishedAt: now,
    })
    .where(eq(schema.tsScans.id, scanId))
    .run();
}

function notifyScan(
  db: DB,
  userId: string,
  topicId: number,
  scanId: number,
  kind: "scan_done" | "scan_partial" | "scan_failed",
  payload: Record<string, unknown>,
): void {
  try {
    createNotification(db, {
      userId,
      topicId,
      scanId,
      kind,
      payload,
      dedupeKey: `scan:${scanId}:${kind}`,
    });
  } catch (err) {
    logger.warn(
      `Failed to create scan notification: ${err instanceof Error ? err.message : String(err)}`,
    );
  }
}

async function scoreWithLlm(
  db: DB,
  brief: Brief,
  candidates: Candidate[],
  ctx: { userId: string; topicId: number; scanId: number },
  deps: RunScanDeps,
): Promise<Map<string, { score: number; label: string }>> {
  const result = new Map<string, { score: number; label: string }>();
  for (let start = 0; start < candidates.length; start += 15) {
    const batch = candidates.slice(start, start + 15);
    const numbered = batch.map((c, idx) => ({
      i: start + idx,
      title: stripDelimiters(c.title).slice(0, 200),
      snippet: stripDelimiters(c.snippet).slice(0, 300),
      source: c.source,
    }));
    const delims = makeUntrustedDelimiters();
    const user = [
      `Topic brief: ${JSON.stringify({ title: brief.title, summary: brief.summary, entities: brief.entities, exclude_terms: brief.exclude_terms })}`,
      "Candidates:",
      delims.open,
      JSON.stringify(numbered),
      delims.close,
    ].join("\n");
    const res = await callLlmJson<{
      scores?: { i?: number; score?: number; label?: string }[];
    }>(db, "score", SCORE_SYSTEM, user, {
      ctx,
      deps: deps.llmDeps,
      maxTokens: 3000,
      route: "scan",
    });
    const rows = Array.isArray(res.data?.scores) ? res.data.scores : [];
    for (const row of rows) {
      if (typeof row?.i !== "number") continue;
      const idx = row.i;
      if (idx < start || idx >= start + batch.length) continue;
      const score =
        typeof row.score === "number" ? Math.max(0, Math.min(3, row.score)) : 0;
      const label =
        typeof row.label === "string"
          ? row.label
          : score >= 2
            ? "relevant"
            : "irrelevant";
      result.set(batch[idx - start].canonical, { score, label });
    }
  }
  return result;
}

export const REQUIRED_SOURCES = new Set(["google_news", "searxng"]);

async function gatherCandidates(
  db: DB,
  queries: string[],
  deps: RunScanDeps,
  ctx: { userId: string; topicId: number; scanId: number },
): Promise<{
  candidates: Candidate[];
  errors: string[];
  sourceErrors: Record<string, string[]>;
  sourcesUsed: string[];
}> {
  const outcomes: Promise<SourceOutcome | null>[] = [];
  const sourcesUsed: string[] = [];
  const add = (name: string, fn: () => Promise<SourceOutcome>) => {
    if (!sourceEnabled(db, name)) return;
    sourcesUsed.push(name);
    outcomes.push(
      fn().catch((err): SourceOutcome => {
        if (err instanceof BudgetExhaustedError) {
          return {
            source: name,
            candidates: [],
            errors: [],
            budgetBlocked: true,
          };
        }
        return {
          source: name,
          candidates: [],
          errors: [
            `${name}: ${err instanceof Error ? err.message : String(err)}`,
          ],
        };
      }),
    );
  };
  add("google_news", () => fetchGoogleNews(queries, deps));
  add("searxng", () => fetchSearxng(queries, deps));
  add("reddit", () => fetchReddit(queries, deps));
  add("medium", () => fetchMedium(queries, deps));
  add("youtube", async () => {
    const topicRow = db
      .select({ last: schema.tsTopics.lastYoutubeScanAt })
      .from(schema.tsTopics)
      .where(eq(schema.tsTopics.id, ctx.topicId))
      .get();
    if (
      topicRow?.last &&
      Date.now() - topicRow.last.getTime() < 24 * 3_600_000
    ) {
      return { source: "youtube", candidates: [], errors: [] };
    }
    const channels = await fetchYoutubeChannels(db, deps, queries);
    const search = await fetchYoutubeSearch(queries, deps);
    db.update(schema.tsTopics)
      .set({ lastYoutubeScanAt: new Date() })
      .where(eq(schema.tsTopics.id, ctx.topicId))
      .run();
    return {
      source: "youtube",
      candidates: [...channels.candidates, ...search.candidates],
      errors: [...channels.errors, ...search.errors],
    };
  });
  add("social", () => fetchSocialSearxng(queries, deps));
  const apifyPriceConfigured = db
    .select()
    .from(schema.tsSourcePrices)
    .where(eq(schema.tsSourcePrices.source, "apify"))
    .get();
  if (
    process.env.APIFY_ACTOR_ID &&
    apifyPriceConfigured &&
    apifyPriceConfigured.unitCostUsd > 0
  ) {
    add("apify", () => fetchApifySocial(db, queries, deps));
  }
  const settled = await Promise.all(outcomes);
  const candidates: Candidate[] = [];
  const errors: string[] = [];
  const sourceErrors: Record<string, string[]> = {};
  for (const outcome of settled) {
    if (!outcome) continue;
    candidates.push(...outcome.candidates);
    if (outcome.errors.length > 0) {
      sourceErrors[outcome.source] = [
        ...(sourceErrors[outcome.source] ?? []),
        ...outcome.errors,
      ];
      // Only required news sources can degrade a scan to partial. Optional
      // sources (social/reddit/medium/youtube/apify) record their failures
      // separately so a flaky optional source doesn't mark a healthy scan partial.
      if (REQUIRED_SOURCES.has(outcome.source)) {
        errors.push(...outcome.errors);
      }
    }
    if (outcome.source === "apify" && (outcome.units ?? 0) > 0) {
      recordSourceUsage(db, "apify", outcome.units ?? 0, ctx);
    }
  }
  if (settled.some((outcome) => outcome?.budgetBlocked)) {
    throw new BudgetExhaustedError();
  }
  return { candidates, errors, sourceErrors, sourcesUsed };
}

function validateClaims(
  raw: unknown,
  docText: string,
): { claims: Claim[]; dropped: number } {
  if (!Array.isArray(raw)) return { claims: [], dropped: 0 };
  const claims: Claim[] = [];
  let dropped = 0;
  const normalizedText = docText.replace(/\s+/g, " ").trim();
  for (const item of raw.slice(0, 12)) {
    if (!item || typeof item !== "object") {
      dropped++;
      continue;
    }
    const rec = item as Record<string, unknown>;
    const text = typeof rec.text === "string" ? rec.text.trim() : "";
    const evidenceRaw = Array.isArray(rec.evidence) ? rec.evidence : [];
    const evidence = evidenceRaw
      .filter((q): q is string => typeof q === "string" && q.trim().length > 0)
      .map((q) => q.trim());
    if (!text || evidence.length === 0) {
      dropped++;
      continue;
    }
    const verbatim = evidence.every((q) => {
      const norm = q.replace(/\s+/g, " ").trim();
      return docText.includes(q) || normalizedText.includes(norm);
    });
    if (!verbatim) {
      dropped++;
      continue;
    }
    if (unsupportedNumbers(text, evidence).length > 0) {
      dropped++;
      continue;
    }
    const kind = rec.kind === "opinion" ? "opinion" : "fact";
    const eventDate =
      typeof rec.event_date === "string" &&
      /^\d{4}-\d{2}-\d{2}$/.test(rec.event_date)
        ? rec.event_date
        : null;
    const numbers = Array.isArray(rec.numbers)
      ? rec.numbers.filter((n): n is string => typeof n === "string")
      : [];
    claims.push({ text, evidence, numbers, event_date: eventDate, kind });
    if (claims.length >= 8) break;
  }
  return { claims, dropped };
}

function getOrAssignRefNo(
  db: DB,
  topicId: number,
  documentId: number,
  firstSeenAt: Date,
): { refNo: number; isNew: boolean } {
  const existing = db
    .select()
    .from(schema.tsTopicDocuments)
    .where(
      and(
        eq(schema.tsTopicDocuments.topicId, topicId),
        eq(schema.tsTopicDocuments.documentId, documentId),
      ),
    )
    .get();
  if (existing) return { refNo: existing.refNo, isNew: false };
  return db.transaction((tx) => {
    const again = tx
      .select()
      .from(schema.tsTopicDocuments)
      .where(
        and(
          eq(schema.tsTopicDocuments.topicId, topicId),
          eq(schema.tsTopicDocuments.documentId, documentId),
        ),
      )
      .get();
    if (again) return { refNo: again.refNo, isNew: false };
    const top = tx
      .select({ max: sql<number>`max(${schema.tsTopicDocuments.refNo})` })
      .from(schema.tsTopicDocuments)
      .where(eq(schema.tsTopicDocuments.topicId, topicId))
      .get();
    const refNo = Number(top?.max ?? 0) + 1;
    tx.insert(schema.tsTopicDocuments)
      .values({ topicId, documentId, refNo, firstSeenAt })
      .run();
    return { refNo, isNew: true };
  });
}

function buildSourceRefCandidate(
  doc: typeof schema.tsDocuments.$inferSelect,
  refNo: number,
  firstSeenAt: Date,
  claims: Claim[],
): RefInfo {
  const domain = doc.domain.toLowerCase();
  return {
    refNo,
    domain,
    isSocial:
      ["reddit", "social", "apify"].includes(doc.source) ||
      /(^|\.)(facebook|tiktok|threads|reddit)\.com$/.test(domain),
    isVideo:
      doc.source === "youtube" ||
      domain.endsWith("youtube.com") ||
      domain.endsWith("youtu.be"),
    evidence: claims.flatMap((c) => c.evidence),
    publishedAt: doc.publishedAt,
    firstSeenAt,
    dateOnly: doc.publishedDateOnly,
  };
}

const REVALIDATE_WITHIN_MS = 48 * 60 * 60 * 1000;
const MAX_REVALIDATIONS_PER_SCAN = 10;
const REVALIDATE_EXCLUDED_SOURCES = new Set([
  "reddit",
  "youtube",
  "social",
  "apify",
  "facebook",
  "tiktok",
  "threads",
  "medium",
]);

function topicWindowMs(timeWindow: string): number | null {
  return timeWindow === "24h"
    ? 24 * 60 * 60 * 1000
    : timeWindow === "7d"
      ? 7 * 24 * 60 * 60 * 1000
      : timeWindow === "30d"
        ? 30 * 24 * 60 * 60 * 1000
        : null;
}

function revalidationAcceptable(
  prev: typeof schema.tsDocuments.$inferSelect,
  title: string,
  text: string,
  fullText: boolean,
): boolean {
  if (!text.trim()) return false;
  const hash = computeContentHash(title || prev.title, text);
  if (hash === prev.contentHash) return false;
  if (prev.fullText && !fullText) return false;
  return text.length >= (prev.text?.length ?? 0) / 2;
}

async function revalidateRecentDocuments(opts: {
  db: DB;
  topic: typeof schema.tsTopics.$inferSelect;
  scanId: number;
  nowFn: () => Date;
  fetchOpts: {
    fetchImpl?: typeof fetch;
    isBlockedHost: (host: string) => boolean;
  };
  counts: Record<string, unknown>;
  fetchedDocs: {
    doc: typeof schema.tsDocuments.$inferSelect;
    refNo: number;
    isNew: boolean;
    firstSeenAt: Date;
  }[];
  alreadyDocIds: Set<number>;
}): Promise<void> {
  const { db, topic, scanId, nowFn, fetchOpts, counts, fetchedDocs } = opts;
  const windowMs = topicWindowMs(topic.timeWindow);
  const withinMs = Math.min(
    REVALIDATE_WITHIN_MS,
    windowMs ?? REVALIDATE_WITHIN_MS,
  );
  const cutoff = nowFn().getTime() - withinMs;
  const rows = db
    .select({
      doc: schema.tsDocuments,
      refNo: schema.tsTopicDocuments.refNo,
      firstSeenAt: schema.tsTopicDocuments.firstSeenAt,
    })
    .from(schema.tsTopicDocuments)
    .innerJoin(
      schema.tsDocuments,
      eq(schema.tsDocuments.id, schema.tsTopicDocuments.documentId),
    )
    .where(eq(schema.tsTopicDocuments.topicId, topic.id))
    .all();
  const targets = rows
    .filter(
      (r) =>
        !REVALIDATE_EXCLUDED_SOURCES.has(r.doc.source) &&
        !opts.alreadyDocIds.has(r.doc.id) &&
        r.doc.publishedAt !== null &&
        r.doc.publishedAt.getTime() >= cutoff,
    )
    .sort((a, b) => a.refNo - b.refNo)
    .slice(0, MAX_REVALIDATIONS_PER_SCAN);
  let updatedCount = 0;
  for (const target of targets) {
    const prev = target.doc;
    let page;
    try {
      page = await fetchArticlePage(prev.url || prev.canonicalUrl, {
        ...fetchOpts,
        conditional: { etag: prev.etag, lastModified: prev.lastModified },
      });
    } catch {
      counts.revalidation_failed = Number(counts.revalidation_failed ?? 0) + 1;
      continue;
    }
    if (page.notModified) {
      counts.revalidation_not_modified =
        Number(counts.revalidation_not_modified ?? 0) + 1;
      continue;
    }
    const title = page.html.title || prev.title;
    const text = page.html.text;
    if (!revalidationAcceptable(prev, title, text, page.fullText)) {
      counts.revalidation_rejected =
        Number(counts.revalidation_rejected ?? 0) + 1;
      continue;
    }
    const now = nowFn();
    const { document, snapshot } = upsertDocument(db, {
      url: prev.url,
      canonicalUrl: prev.canonicalUrl,
      source: prev.source,
      title,
      text: text.slice(0, 200_000),
      author: page.html.author ?? prev.author,
      publishedAt: page.html.publishedAt ?? prev.publishedAt,
      publishedDateOnly: page.html.publishedAt ? false : prev.publishedDateOnly,
      fullText: page.fullText,
      fetchedAt: now,
      etag: page.etag,
      lastModified: page.lastModified,
    });
    const lastRel = db
      .select({ relevance: schema.tsScanDocuments.relevance })
      .from(schema.tsScanDocuments)
      .innerJoin(
        schema.tsScans,
        eq(schema.tsScans.id, schema.tsScanDocuments.scanId),
      )
      .where(
        and(
          eq(schema.tsScans.topicId, topic.id),
          eq(schema.tsScanDocuments.documentId, document.id),
        ),
      )
      .orderBy(desc(schema.tsScans.id))
      .limit(1)
      .get();
    db.insert(schema.tsScanDocuments)
      .values({
        scanId,
        documentId: document.id,
        relevance: lastRel?.relevance ?? 2,
        readFull: page.fullText,
        contentHash: document.contentHash,
        changeKind: "updated",
        dateVerified: Boolean(
          page.html.publishedAt ?? prev.publishedAt ?? document.publishedAt,
        ),
        snapshotId: snapshot.id,
      })
      .onConflictDoNothing()
      .run();
    fetchedDocs.push({
      doc: document,
      refNo: target.refNo,
      isNew: false,
      firstSeenAt: target.firstSeenAt ?? nowFn(),
    });
    updatedCount++;
  }
  if (updatedCount > 0) counts.revalidated_updated = updatedCount;
}

export async function runScan(
  db: DB,
  scanId: number,
  deps: RunScanDeps = {},
): Promise<RunScanOutcome> {
  const nowFn = deps.now ?? (() => new Date());
  const scan = db
    .select()
    .from(schema.tsScans)
    .where(eq(schema.tsScans.id, scanId))
    .get();
  if (!scan)
    return {
      scanId,
      status: "failed",
      error: "Không tìm thấy lần quét",
      counts: {},
    };
  if (!["queued", "running"].includes(scan.status)) {
    return {
      scanId,
      status: scan.status as RunScanOutcome["status"],
      counts: scan.counts,
    };
  }
  const topic = db
    .select()
    .from(schema.tsTopics)
    .where(eq(schema.tsTopics.id, scan.topicId))
    .get();
  if (!topic) {
    finishScan(
      db,
      scanId,
      "failed",
      { error: "Không tìm thấy chủ đề" },
      nowFn(),
    );
    return {
      scanId,
      status: "failed",
      error: "Không tìm thấy chủ đề",
      counts: {},
    };
  }
  const owner = db
    .select()
    .from(schema.users)
    .where(eq(schema.users.id, topic.ownerId))
    .get();
  if (!owner) {
    finishScan(
      db,
      scanId,
      "failed",
      { error: "Không tìm thấy chủ sở hữu chủ đề" },
      nowFn(),
    );
    return {
      scanId,
      status: "failed",
      error: "Không tìm thấy chủ sở hữu chủ đề",
      counts: {},
    };
  }
  const startedAt = nowFn();
  db.update(schema.tsScans)
    .set({
      status: "running",
      startedAt,
      progress: { step: "searching" },
      error: null,
    })
    .where(eq(schema.tsScans.id, scanId))
    .run();
  auditLog(db, {
    actorUserId: scan.requestedBy,
    action: "scan.start",
    resourceType: "scan",
    resourceId: scanId,
    metadata: { topic_id: topic.id },
  });
  trackEvent(db, "scan_started", { status: "running" }, topic.ownerId);
  const brief = topic.brief as unknown as Brief;
  const counts: Record<string, unknown> = {};
  const errors: string[] = [];
  try {
    requireBudgetSync(db, "scan");
    const queries =
      cleanQueries(topic.queries ?? []).length > 0
        ? cleanQueries(topic.queries ?? [])
        : [`vi:${topic.title}`];
    const first = await gatherCandidates(db, queries, deps, {
      userId: owner.id,
      topicId: topic.id,
      scanId,
    });
    errors.push(...first.errors);
    if (Object.keys(first.sourceErrors).length > 0) {
      counts.source_errors = first.sourceErrors;
    }
    const seenRows = db
      .select({ canonicalUrl: schema.tsTopicSeenUrls.canonicalUrl })
      .from(schema.tsTopicSeenUrls)
      .where(eq(schema.tsTopicSeenUrls.topicId, topic.id))
      .all();
    const seen = new Set(seenRows.map((r) => r.canonicalUrl));
    const windowDays =
      topic.timeWindow === "24h"
        ? 1
        : topic.timeWindow === "7d"
          ? 7
          : topic.timeWindow === "30d"
            ? 30
            : null;
    const windowCutoffMs = windowDays
      ? startedAt.getTime() - windowDays * 86_400_000
      : null;
    const withinWindow = (c: { publishedAt: Date | null }) =>
      !windowCutoffMs ||
      !c.publishedAt ||
      c.publishedAt.getTime() >= windowCutoffMs;
    const allCandidates = filterCandidates(db, first.candidates);
    const fresh = allCandidates.filter(
      (c) => !seen.has(c.canonical) && withinWindow(c),
    );
    counts.candidates = allCandidates.length;
    counts.errors = errors.length;
    const scores =
      fresh.length > 0
        ? await scoreWithLlm(
            db,
            brief,
            fresh,
            { userId: owner.id, topicId: topic.id, scanId },
            deps,
          )
        : new Map<string, { score: number; label: string }>();
    const recordSeen = (items: Candidate[]) => {
      for (const c of items) {
        db.insert(schema.tsTopicSeenUrls)
          .values({
            topicId: topic.id,
            canonicalUrl: c.canonical,
            firstSeenAt: nowFn(),
          })
          .onConflictDoNothing()
          .run();
      }
    };
    recordSeen(fresh);
    let selected = fresh.filter(
      (c) => (scores.get(c.canonical)?.score ?? 0) >= 2,
    );
    counts.scored = fresh.length;
    if (selected.length < 3 && !deps.skipBroaden) {
      db.update(schema.tsScans)
        .set({ progress: { step: "broadening" } })
        .where(eq(schema.tsScans.id, scanId))
        .run();
      try {
        const broadenUser = [
          `Topic brief: ${JSON.stringify({ title: brief.title, summary: brief.summary, entities: brief.entities, exclude_terms: brief.exclude_terms })}`,
          `Queries already used: ${JSON.stringify(queries)}`,
        ].join("\n");
        const broad = await callLlmJson<{ queries?: unknown }>(
          db,
          "broaden",
          BROADEN_SYSTEM,
          broadenUser,
          {
            ctx: { userId: owner.id, topicId: topic.id, scanId },
            deps: deps.llmDeps,
            maxTokens: 1500,
            route: "scan",
          },
        );
        const rawQueries = Array.isArray(broad.data?.queries)
          ? broad.data.queries
          : [];
        const newQueries = cleanQueries(
          rawQueries.filter((q): q is string => typeof q === "string"),
        ).filter((q) => !queries.includes(q));
        if (newQueries.length > 0) {
          const second = await gatherCandidates(db, newQueries, deps, {
            userId: owner.id,
            topicId: topic.id,
            scanId,
          });
          errors.push(...second.errors);
          if (Object.keys(second.sourceErrors).length > 0) {
            const merged: Record<string, string[]> = {};
            if (counts.source_errors) {
              Object.assign(
                merged,
                counts.source_errors as Record<string, string[]>,
              );
            }
            for (const [source, list] of Object.entries(second.sourceErrors)) {
              merged[source] = [...(merged[source] ?? []), ...list];
            }
            counts.source_errors = merged;
          }
          const previously = new Set([
            ...seen,
            ...fresh.map((c) => c.canonical),
          ]);
          const extra = filterCandidates(db, second.candidates).filter(
            (c) => !previously.has(c.canonical) && withinWindow(c),
          );
          counts.broadened_candidates = extra.length;
          if (extra.length > 0) {
            const extraScores = await scoreWithLlm(
              db,
              brief,
              extra,
              { userId: owner.id, topicId: topic.id, scanId },
              deps,
            );
            recordSeen(extra);
            selected.push(
              ...extra.filter(
                (c) => (extraScores.get(c.canonical)?.score ?? 0) >= 2,
              ),
            );
          }
        }
      } catch (err) {
        if (
          err instanceof BudgetExhaustedError ||
          (err instanceof Error && err.message.includes("Ngân sách"))
        )
          throw err;
        errors.push(
          `broaden: ${err instanceof Error ? err.message : String(err)}`,
        );
      }
    }
    const dedupSelected = filterCandidates(db, selected).sort(
      (a, b) =>
        (b.publishedAt?.getTime() ?? 0) - (a.publishedAt?.getTime() ?? 0),
    );
    const maxDocs = deps.maxDocuments ?? 15;
    const toFetch = dedupSelected.slice(0, maxDocs);
    counts.selected = selected.length;
    counts.documents_attempted = toFetch.length;
    counts.errors = errors.length;
    const fetchedDocs: {
      doc: typeof schema.tsDocuments.$inferSelect;
      refNo: number;
      isNew: boolean;
      firstSeenAt: Date;
    }[] = [];
    let failedFetches = 0;
    const detailed = toFetch.map((c, idx) => ({ c, idx }));
    const fetchOpts = {
      fetchImpl: deps.fetchImpl,
      isBlockedHost: (host: string) => isDomainBlocked(db, host),
    };
    if (toFetch.length === 0) {
      await revalidateRecentDocuments({
        db,
        topic,
        scanId,
        nowFn,
        fetchOpts,
        counts,
        fetchedDocs,
        alreadyDocIds: new Set(),
      });
      if (fetchedDocs.length === 0) {
        const finishedAt = nowFn();
        finishScan(
          db,
          scanId,
          "insufficient_data",
          { counts, progress: {} },
          finishedAt,
        );
        notifyScan(db, owner.id, topic.id, scanId, "scan_partial", {
          status: "insufficient_data",
          topic_id: topic.id,
          topic_title: topic.title,
          counts,
        });
        trackEvent(
          db,
          "scan_finished",
          { status: "insufficient_data", result_count: 0 },
          owner.id,
        );
        scheduleNextScan(db, topic, finishedAt);
        return { scanId, status: "insufficient_data", counts };
      }
    }
    db.update(schema.tsScans)
      .set({
        progress: {
          step: "fetching",
          total: toFetch.length + fetchedDocs.length,
          done: 0,
        },
      })
      .where(eq(schema.tsScans.id, scanId))
      .run();
    for (const { c, idx } of detailed) {
      let title = c.title;
      let text = c.snippet;
      let author = c.author ?? null;
      let publishedAt = c.publishedAt ?? null;
      let fullText = false;
      let prefix = "";
      let etag: string | null = null;
      let lastModified: string | null = null;
      try {
        if (c.isVideo) {
          let got = false;
          const ytdlp = resolveYtdlpPath(deps.ytdlpPath);
          if (ytdlp) {
            try {
              const video = await fetchYoutubeVideoDetails(c.url, {
                ytdlpPath: ytdlp,
                timeoutMs: Math.min(deps.timeoutMs ?? 20_000, 20_000),
              });
              if (video.text.trim()) {
                title = video.title || title;
                text = video.text;
                author = video.author ?? author;
                publishedAt = video.publishedAt ?? publishedAt;
                fullText = video.fromSubtitles;
                got = true;
                prefix = "(Theo video) ";
              }
            } catch {
              got = false;
            }
          }
          if (!got) {
            try {
              const page = await fetchArticlePage(c.url, fetchOpts);
              title = page.html.title || title;
              text = page.html.text || text;
              fullText = page.fullText;
              etag = page.etag;
              lastModified = page.lastModified;
              prefix = "(Theo video) ";
            } catch {
              text = `${c.title}\n${c.snippet}`;
            }
          }
        } else {
          const page = await fetchArticlePage(c.url, fetchOpts);
          title = page.html.title || title;
          text = page.html.text || c.snippet;
          author = page.html.author ?? author;
          publishedAt = page.html.publishedAt ?? publishedAt;
          fullText = page.fullText;
          etag = page.etag;
          lastModified = page.lastModified;
        }
      } catch (err) {
        failedFetches++;
        errors.push(
          `fetch ${c.domain}: ${err instanceof Error ? err.message : String(err)}`,
        );
        text = `${c.title}\n${c.snippet}`.trim();
        fullText = false;
      }
      if (!text.trim()) {
        failedFetches++;
        errors.push(`fetch ${c.domain}: trang rỗng`);
        continue;
      }
      if (
        windowCutoffMs &&
        publishedAt &&
        publishedAt.getTime() < windowCutoffMs
      ) {
        counts.window_filtered_fetched =
          Number(counts.window_filtered_fetched ?? 0) + 1;
        continue;
      }
      if (prefix) text = prefix + text;
      const now = nowFn();
      const slicedText = text.slice(0, 200_000);
      const nextHash = computeContentHash(title || c.title, slicedText);
      const duplicate = db
        .select({ id: schema.tsDocuments.id })
        .from(schema.tsTopicDocuments)
        .innerJoin(
          schema.tsDocuments,
          eq(schema.tsDocuments.id, schema.tsTopicDocuments.documentId),
        )
        .where(
          and(
            eq(schema.tsTopicDocuments.topicId, topic.id),
            eq(schema.tsDocuments.contentHash, nextHash),
            ne(schema.tsDocuments.canonicalUrl, c.canonical),
          ),
        )
        .get();
      const duplicateInBatch = fetchedDocs.some(
        (d) => d.doc.contentHash === nextHash,
      );
      if (duplicate || duplicateInBatch) {
        counts.content_hash_duplicates =
          Number(counts.content_hash_duplicates ?? 0) + 1;
        continue;
      }
      const prevDoc = db
        .select({ contentHash: schema.tsDocuments.contentHash })
        .from(schema.tsDocuments)
        .where(eq(schema.tsDocuments.canonicalUrl, c.canonical))
        .get();
      const { document, snapshot } = upsertDocument(db, {
        url: c.url,
        canonicalUrl: c.canonical,
        source: c.source,
        title: title || c.title,
        text: slicedText,
        author,
        publishedAt,
        fullText,
        fetchedAt: now,
        etag,
        lastModified,
      });
      const link = getOrAssignRefNo(db, topic.id, document.id, now);
      const changeKind = link.isNew
        ? "new"
        : prevDoc && prevDoc.contentHash !== document.contentHash
          ? "updated"
          : "earlier";
      db.insert(schema.tsScanDocuments)
        .values({
          scanId,
          documentId: document.id,
          relevance: scores.get(c.canonical)?.score ?? 2,
          readFull: fullText,
          contentHash: document.contentHash,
          changeKind,
          dateVerified: Boolean(publishedAt),
          snapshotId: snapshot.id,
        })
        .onConflictDoNothing()
        .run();
      fetchedDocs.push({
        doc: document,
        refNo: link.refNo,
        isNew: link.isNew,
        firstSeenAt: link.isNew ? now : (topic.createdAt ?? now),
      });
      db.update(schema.tsScans)
        .set({
          progress: { step: "fetching", total: toFetch.length, done: idx + 1 },
        })
        .where(eq(schema.tsScans.id, scanId))
        .run();
    }
    if (toFetch.length > 0) {
      await revalidateRecentDocuments({
        db,
        topic,
        scanId,
        nowFn,
        fetchOpts,
        counts,
        fetchedDocs,
        alreadyDocIds: new Set(fetchedDocs.map((d) => d.doc.id)),
      });
    }
    counts.fetched = fetchedDocs.length;
    counts.failed_fetches = failedFetches;
    if (fetchedDocs.length === 0) {
      const finishedAt = nowFn();
      finishScan(
        db,
        scanId,
        "failed",
        { counts, error: "Không tải được nguồn nào", progress: {} },
        finishedAt,
      );
      notifyScan(db, owner.id, topic.id, scanId, "scan_failed", {
        status: "failed",
        topic_id: topic.id,
        topic_title: topic.title,
      });
      trackEvent(db, "scan_failed", { status: "failed" }, owner.id);
      scheduleNextScan(db, topic, finishedAt);
      return {
        scanId,
        status: "failed",
        error: "Không tải được nguồn nào",
        counts,
      };
    }
    db.update(schema.tsScans)
      .set({
        progress: { step: "extracting", total: fetchedDocs.length, done: 0 },
      })
      .where(eq(schema.tsScans.id, scanId))
      .run();
    const refs: Record<number, RefInfo> = {};
    const claimsByRef: Record<number, Claim[]> = {};
    const newRefs = new Set<number>();
    let failedExtractions = 0;
    let droppedClaims = 0;
    for (const [idx, item] of fetchedDocs.entries()) {
      const doc = item.doc;
      const cachedRows = db
        .select()
        .from(schema.tsExtractions)
        .where(eq(schema.tsExtractions.contentHash, doc.contentHash))
        .all();
      const cached = cachedRows
        .filter((r) => ["v3", "v2", "v1"].includes(r.promptVersion))
        .sort(
          (a, b) =>
            ["v3", "v2", "v1"].indexOf(a.promptVersion) -
            ["v3", "v2", "v1"].indexOf(b.promptVersion),
        )[0];
      let claims: Claim[];
      if (cached) {
        claims = cached.claims as unknown as Claim[];
      } else {
        try {
          const delims = makeUntrustedDelimiters();
          const user = [
            `Topic brief: ${JSON.stringify({ title: brief.title, summary: brief.summary, entities: brief.entities, exclude_terms: brief.exclude_terms })}`,
            `Article title: ${stripDelimiters(doc.title)}`,
            doc.publishedAt
              ? `Published: ${doc.publishedAt.toISOString().slice(0, 10)}`
              : "Published: unknown",
            "Article:",
            delims.open,
            sanitizeUntrustedText(doc.text).slice(0, 24_000),
            delims.close,
          ].join("\n");
          const res = await callLlmJson<{ claims?: unknown }>(
            db,
            "map",
            MAP_SYSTEM,
            user,
            {
              ctx: { userId: owner.id, topicId: topic.id, scanId },
              deps: deps.llmDeps,
              maxTokens: 4500,
              route: "scan",
              salvageKey: "claims",
            },
          );
          const validated = validateClaims(res.data?.claims, doc.text);
          droppedClaims += validated.dropped;
          claims = validated.claims;
          db.insert(schema.tsExtractions)
            .values({
              contentHash: doc.contentHash,
              promptVersion: PROMPT_VERSION,
              model: res.model,
              claims: claims as unknown as Record<string, unknown>[],
            })
            .onConflictDoNothing()
            .run();
        } catch (err) {
          if (
            err instanceof BudgetExhaustedError ||
            (err instanceof Error && err.message.includes("Ngân sách"))
          )
            throw err;
          failedExtractions++;
          errors.push(
            `extract ${doc.domain}: ${err instanceof Error ? err.message : String(err)}`,
          );
          db.insert(schema.tsExtractionAttempts)
            .values({
              contentHash: doc.contentHash,
              promptVersion: PROMPT_VERSION,
              model: "unknown",
              attempts: 1,
              lastError:
                err instanceof Error ? err.message.slice(0, 500) : String(err),
              updatedAt: nowFn(),
            })
            .onConflictDoUpdate({
              target: [
                schema.tsExtractionAttempts.contentHash,
                schema.tsExtractionAttempts.promptVersion,
                schema.tsExtractionAttempts.model,
              ],
              set: {
                attempts: sql`${schema.tsExtractionAttempts.attempts} + 1`,
                lastError:
                  err instanceof Error
                    ? err.message.slice(0, 500)
                    : String(err),
                updatedAt: nowFn(),
              },
            })
            .run();
          claims = [];
        }
      }
      if (claims.length > 0) {
        claimsByRef[item.refNo] = claims;
        refs[item.refNo] = buildSourceRefCandidate(
          doc,
          item.refNo,
          item.firstSeenAt,
          claims,
        );
        if (item.isNew) newRefs.add(item.refNo);
      }
      db.update(schema.tsScans)
        .set({
          progress: {
            step: "extracting",
            total: fetchedDocs.length,
            done: idx + 1,
          },
        })
        .where(eq(schema.tsScans.id, scanId))
        .run();
    }
    counts.failed_extractions = failedExtractions;
    counts.dropped_claims = droppedClaims;
    counts.refs_with_claims = Object.keys(claimsByRef).length;
    if (Object.keys(claimsByRef).length === 0) {
      const finishedAt = nowFn();
      if (fetchedDocs.length > failedExtractions) {
        finishScan(
          db,
          scanId,
          "insufficient_data",
          { counts, progress: {} },
          finishedAt,
        );
        notifyScan(db, owner.id, topic.id, scanId, "scan_partial", {
          status: "insufficient_data",
          topic_id: topic.id,
          topic_title: topic.title,
          counts,
        });
        trackEvent(
          db,
          "scan_finished",
          { status: "insufficient_data", result_count: 0 },
          owner.id,
        );
        scheduleNextScan(db, topic, finishedAt);
        return { scanId, status: "insufficient_data", counts };
      }
      finishScan(
        db,
        scanId,
        "failed",
        {
          counts,
          error: "Không trích xuất được thông tin nào từ nguồn",
          progress: {},
        },
        finishedAt,
      );
      notifyScan(db, owner.id, topic.id, scanId, "scan_failed", {
        status: "failed",
        topic_id: topic.id,
        topic_title: topic.title,
      });
      trackEvent(db, "scan_failed", { status: "failed" }, owner.id);
      scheduleNextScan(db, topic, finishedAt);
      return {
        scanId,
        status: "failed",
        error: "Không trích xuất được thông tin nào từ nguồn",
        counts,
      };
    }
    db.update(schema.tsScans)
      .set({ progress: { step: "summarizing" } })
      .where(eq(schema.tsScans.id, scanId))
      .run();
    const summary = await summarizeAndVerify(db, brief, claimsByRef, refs, {
      window: topic.timeWindow,
      ctx: { userId: owner.id, topicId: topic.id, scanId },
      deps: deps.llmDeps,
      newRefs,
    });
    const searchable = summary.bullets
      .map((b) => `${b.section} ${b.head} ${b.text} ${b.labels.join(" ")}`)
      .join(" ");
    db.insert(schema.tsSummaries)
      .values({
        scanId,
        format: "key_points",
        content: summary.content,
        verifyReport: { problems: summary.problems, model: summary.model },
        model: summary.model,
        createdBy: scan.requestedBy ?? owner.id,
        searchNorm: searchNorm(searchable).slice(0, 200_000),
        createdAt: nowFn(),
      })
      .onConflictDoNothing()
      .run();
    const finishedAt = nowFn();
    const status: "done" | "partial" =
      failedFetches === 0 && failedExtractions === 0 && errors.length === 0
        ? "done"
        : "partial";
    counts.bullets = summary.bullets.length;
    counts.new_refs = [...newRefs];
    counts.verified_problems = summary.problems.length;
    finishScan(
      db,
      scanId,
      status,
      {
        counts,
        error: errors.length > 0 ? errors.slice(0, 5).join("; ") : null,
        progress: {},
      },
      finishedAt,
    );
    notifyScan(
      db,
      owner.id,
      topic.id,
      scanId,
      status === "done" ? "scan_done" : "scan_partial",
      {
        status,
        topic_id: topic.id,
        topic_title: topic.title,
        new_count: summary.bullets.filter((b) =>
          b.refs.some((r) => newRefs.has(r)),
        ).length,
        bullet_count: summary.bullets.length,
      },
    );
    auditLog(db, {
      actorUserId: scan.requestedBy,
      action: "scan.finish",
      resourceType: "scan",
      resourceId: scanId,
      metadata: { status, counts },
    });
    trackEvent(
      db,
      "scan_finished",
      { status, result_count: summary.bullets.length },
      owner.id,
    );
    scheduleNextScan(db, topic, finishedAt);
    return { scanId, status, counts };
  } catch (err) {
    const finishedAt = nowFn();
    const isBudget =
      err instanceof BudgetExhaustedError ||
      (err instanceof Error && err.message.toLowerCase().includes("ngân sách"));
    const message = isBudget
      ? BUDGET_EXHAUSTED
      : err instanceof Error
        ? err.message
        : String(err);
    counts.errors = errors.length;
    finishScan(
      db,
      scanId,
      "failed",
      { counts, error: message, progress: {} },
      finishedAt,
    );
    if (isBudget) trackEvent(db, "budget_blocked", { route: "scan" }, owner.id);
    notifyScan(db, owner.id, topic.id, scanId, "scan_failed", {
      status: "failed",
      topic_id: topic.id,
      topic_title: topic.title,
      error_kind: isBudget ? "budget" : "other",
    });
    auditLog(db, {
      actorUserId: scan.requestedBy,
      action: "scan.fail",
      resourceType: "scan",
      resourceId: scanId,
      metadata: { budget: isBudget },
    });
    trackEvent(db, "scan_failed", { status: "failed" }, owner.id);
    scheduleNextScan(db, topic, finishedAt);
    logger.warn(`Scan ${scanId} failed: ${message}`);
    return { scanId, status: "failed", error: message, counts };
  }
}

function scheduleNextScan(
  db: DB,
  topic: typeof schema.tsTopics.$inferSelect,
  now: Date,
): void {
  if (topic.mode !== "watch" || topic.status !== "active") return;
  if (topic.watchUntil && topic.watchUntil.getTime() <= now.getTime()) {
    db.update(schema.tsTopics)
      .set({ status: "stopped", nextScanAt: null, updatedAt: now })
      .where(eq(schema.tsTopics.id, topic.id))
      .run();
    return;
  }
  const hours = topic.frequencyHours ?? 6;
  db.update(schema.tsTopics)
    .set({
      nextScanAt: new Date(now.getTime() + hours * 3_600_000),
      updatedAt: now,
    })
    .where(eq(schema.tsTopics.id, topic.id))
    .run();
}

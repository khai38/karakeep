import { and, desc, eq, gte, isNull, lt, sql } from "drizzle-orm";

import type { DB } from "@karakeep/db";
import { schema } from "@karakeep/db";
import logger from "@karakeep/shared/logger";

import { TopicRelatedQueue } from "../queues";
import { auditLog, trackEvent } from "./audit";
import {
  BUDGET_EXHAUSTED,
  BudgetExhaustedError,
  UnknownModelPriceError,
  requireBudgetSync,
} from "./budget";
import { fetchArticlePage, isDomainBlocked, upsertDocument } from "./documents";
import { getSavedSource, LibraryError } from "./library";
import { callLlmJson } from "./llm";
import type { LlmDeps } from "./llm";
import { createNotification } from "./notifications";
import { RELATED_SCORE_SYSTEM, RELATED_SEED_SYSTEM } from "./prompts";
import { computeContentHash } from "./snapshots";
import {
  fetchGoogleNews,
  fetchSearxng,
  filterCandidates,
  sourceEnabled,
} from "./sources";
import type { Candidate, SourceDeps } from "./sources";
import {
  canonicalUrl,
  domainOf,
  makeUntrustedDelimiters,
  sanitizeUntrustedText,
  searchNorm,
  sha256Hex,
  stripDelimiters,
  unsupportedNumbers,
} from "./text";
import type { Brief } from "./types";
import { cleanQueries, requireTopicAccess, topicAccess } from "./topics";

export class RelatedError extends Error {
  constructor(
    message: string,
    public code:
      | "NOT_FOUND"
      | "FORBIDDEN"
      | "BAD_REQUEST"
      | "CONFLICT"
      | "RATE_LIMIT" = "NOT_FOUND",
  ) {
    super(message);
    this.name = "RelatedError";
  }
}

export type RelatedSubjectKind = "topic" | "saved_source" | "bookmark";

export const RELATED_FREQUENCIES = [6, 24, 72] as const;
export const RELATED_LOOKBACK_DAYS = [1, 7, 30] as const;
export const RELATED_MANUAL_DAILY_LIMIT = 10;
export const RELATED_MAX_WATCHES = 30;
const MAX_SEED_QUERIES = 3;
const MAX_SCORE_CANDIDATES = 12;
const MAX_FETCH = 3;
const MAX_ITEMS = 5;
const SEED_TTL_MS = 30 * 86_400_000;

export interface RelatedDeps extends SourceDeps {
  llmDeps?: LlmDeps;
  now?: () => Date;
  maxFetch?: number;
}

interface RelatedSubject {
  title: string;
  summary: string;
  text: string;
  url: string | null;
  author: string | null;
  publishedAt: Date | null;
  domain: string | null;
  entities: string[];
  queries: string[];
  excludeTerms: string[];
}

interface RelatedSeed {
  entities: string[];
  keywords: string[];
  subtopics: string[];
  queries: string[];
  excludeTerms: string[];
  sourceHash: string;
}

interface ScoredCandidate {
  score: number;
  reason: string;
  quote: string;
}

function relatedNow(deps: RelatedDeps): Date {
  return (deps.now ?? (() => new Date()))();
}

function startOfDay(now: Date): Date {
  return new Date(now.getFullYear(), now.getMonth(), now.getDate());
}

function normalizeKind(raw: string): RelatedSubjectKind {
  if (raw === "topic" || raw === "saved_source" || raw === "bookmark")
    return raw;
  throw new RelatedError("Loại đối tượng theo dõi không hợp lệ", "BAD_REQUEST");
}

function normalizeSubjectId(kind: RelatedSubjectKind, raw: string | number) {
  const value = String(raw).trim();
  if (!value) throw new RelatedError("Thiếu mã đối tượng", "BAD_REQUEST");
  if (kind === "bookmark") return value;
  const n = Number(value);
  if (!Number.isInteger(n) || n <= 0)
    throw new RelatedError("Mã đối tượng không hợp lệ", "BAD_REQUEST");
  return String(n);
}

function topicSubject(db: DB, topicId: number): RelatedSubject | null {
  const topic = db
    .select()
    .from(schema.tsTopics)
    .where(eq(schema.tsTopics.id, topicId))
    .get();
  if (!topic) return null;
  const brief = topic.brief as Partial<Brief>;
  const summary = typeof brief.summary === "string" ? brief.summary : "";
  const entities = Array.isArray(brief.entities)
    ? brief.entities.filter((x): x is string => typeof x === "string")
    : [];
  const excludeTerms = Array.isArray(brief.exclude_terms)
    ? brief.exclude_terms.filter((x): x is string => typeof x === "string")
    : [];
  return {
    title: topic.title,
    summary,
    text: `${topic.title}\n${summary}`.trim(),
    url: null,
    author: null,
    publishedAt: null,
    domain: null,
    entities,
    queries: cleanQueries(topic.queries ?? []),
    excludeTerms,
  };
}

function savedSourceSubject(db: DB, savedSourceId: number) {
  const saved = db
    .select()
    .from(schema.tsSavedSources)
    .where(
      and(
        eq(schema.tsSavedSources.id, savedSourceId),
        isNull(schema.tsSavedSources.deletedAt),
      ),
    )
    .get();
  if (!saved) return null;
  const snap = db
    .select()
    .from(schema.tsDocumentSnapshots)
    .where(eq(schema.tsDocumentSnapshots.id, saved.snapshotId))
    .get();
  if (!snap) return null;
  return {
    saved,
    subject: {
      title: snap.title,
      summary: `${snap.domain} · ${snap.source}`,
      text: snap.text.slice(0, 12_000),
      url: snap.url,
      author: snap.author,
      publishedAt: snap.publishedAt,
      domain: snap.domain,
      entities: [],
      queries: [],
      excludeTerms: [],
    } satisfies RelatedSubject,
  };
}

function bookmarkSubjectData(db: DB, bookmarkId: string) {
  const bookmark = db
    .select()
    .from(schema.bookmarks)
    .where(eq(schema.bookmarks.id, bookmarkId))
    .get();
  if (!bookmark) return null;
  const link = db
    .select()
    .from(schema.bookmarkLinks)
    .where(eq(schema.bookmarkLinks.id, bookmarkId))
    .get();
  const textRow = db
    .select()
    .from(schema.bookmarkTexts)
    .where(eq(schema.bookmarkTexts.id, bookmarkId))
    .get();
  const asset = db
    .select()
    .from(schema.bookmarkAssets)
    .where(eq(schema.bookmarkAssets.id, bookmarkId))
    .get();
  const url = link?.url ?? textRow?.sourceUrl ?? asset?.sourceUrl ?? "";
  const title =
    bookmark.title?.trim() ||
    link?.title?.trim() ||
    asset?.fileName?.trim() ||
    (url ? domainOf(url) : "") ||
    "Bookmark";
  const summary = [bookmark.summary, link?.description]
    .filter((x): x is string => typeof x === "string" && x.trim().length > 0)
    .join("\n")
    .trim();
  const body = [summary, textRow?.text, asset?.content]
    .filter((x): x is string => typeof x === "string" && x.trim().length > 0)
    .join("\n\n")
    .slice(0, 12_000);
  return {
    bookmark,
    subject: {
      title,
      summary,
      text: body || title,
      url: url || null,
      author: link?.author ?? null,
      publishedAt: link?.datePublished ?? null,
      domain: url ? domainOf(url) : null,
      entities: [],
      queries: [],
      excludeTerms: [],
    } satisfies RelatedSubject,
  };
}

function subjectFromWatch(
  db: DB,
  watch: typeof schema.tsRelatedWatches.$inferSelect,
): RelatedSubject | null {
  if (watch.subjectKind === "topic" && watch.topicId) {
    return topicSubject(db, watch.topicId);
  }
  if (watch.subjectKind === "saved_source" && watch.savedSourceId) {
    return savedSourceSubject(db, watch.savedSourceId)?.subject ?? null;
  }
  if (watch.subjectKind === "bookmark" && watch.bookmarkId) {
    return bookmarkSubjectData(db, watch.bookmarkId)?.subject ?? null;
  }
  return null;
}

function findWatch(
  db: DB,
  ownerId: string,
  kind: RelatedSubjectKind,
  subjectId: string,
) {
  return (
    db
      .select()
      .from(schema.tsRelatedWatches)
      .where(
        and(
          eq(schema.tsRelatedWatches.ownerId, ownerId),
          eq(schema.tsRelatedWatches.subjectKind, kind),
          eq(schema.tsRelatedWatches.subjectId, subjectId),
        ),
      )
      .get() ?? null
  );
}

export function requireRelatedWatchAccess(
  db: DB,
  user: { id: string },
  watchId: number,
): {
  watch: typeof schema.tsRelatedWatches.$inferSelect;
  isOwner: boolean;
  canWrite: boolean;
} {
  const watch = db
    .select()
    .from(schema.tsRelatedWatches)
    .where(eq(schema.tsRelatedWatches.id, watchId))
    .get();
  if (!watch)
    throw new RelatedError(
      "Không tìm thấy theo dõi tin liên quan",
      "NOT_FOUND",
    );
  if (watch.ownerId === user.id)
    return { watch, isOwner: true, canWrite: true };
  if (watch.topicId) {
    const access = topicAccess(db, watch.topicId, user.id);
    if (access) return { watch, isOwner: false, canWrite: false };
  }
  if (watch.savedSourceId) {
    try {
      getSavedSource(db, user, watch.savedSourceId);
      return { watch, isOwner: false, canWrite: false };
    } catch (err) {
      if (err instanceof LibraryError)
        throw new RelatedError(err.message, "NOT_FOUND");
      throw err;
    }
  }
  throw new RelatedError("Không tìm thấy theo dõi tin liên quan", "NOT_FOUND");
}

function relatedItemDto(
  item: typeof schema.tsRelatedItems.$inferSelect,
  canWrite: boolean,
) {
  return {
    id: item.id,
    watchId: item.watchId,
    runId: item.runId,
    documentId: item.documentId,
    snapshotId: item.snapshotId,
    ref: `R${item.refNo}`,
    refNo: item.refNo,
    title: item.title,
    url: item.canonicalUrl,
    domain: item.domain,
    source: item.source,
    author: item.author,
    publishedAt: item.publishedAt,
    relevance: item.relevance,
    reason: item.reason,
    evidenceQuote: item.evidenceQuote,
    matchedOn: item.matchedOn,
    status: item.status,
    savedSourceId: item.savedSourceId,
    firstSeenAt: item.firstSeenAt,
    createdAt: item.createdAt,
    canDismiss: canWrite,
  };
}

export function getRelatedWatchForSubject(
  db: DB,
  user: { id: string },
  input: { subjectKind: string; subjectId: string | number },
) {
  const kind = normalizeKind(input.subjectKind);
  const subjectId = normalizeSubjectId(kind, input.subjectId);
  let ownerId: string;
  let canWrite: boolean;
  let title: string;
  let topicId: number | null = null;
  let savedSourceId: number | null = null;
  let bookmarkId: string | null = null;
  if (kind === "topic") {
    const id = Number(subjectId);
    let access;
    try {
      access = requireTopicAccess(db, id, user.id);
    } catch {
      throw new RelatedError("Không tìm thấy chủ đề", "NOT_FOUND");
    }
    ownerId = access.topic.ownerId;
    canWrite = access.isOwner;
    title = access.topic.title;
    topicId = id;
  } else if (kind === "saved_source") {
    const id = Number(subjectId);
    const saved = db
      .select()
      .from(schema.tsSavedSources)
      .where(
        and(
          eq(schema.tsSavedSources.id, id),
          isNull(schema.tsSavedSources.deletedAt),
        ),
      )
      .get();
    if (!saved)
      throw new RelatedError("Không tìm thấy nguồn đã lưu", "NOT_FOUND");
    if (saved.ownerId === user.id) {
      canWrite = true;
    } else {
      try {
        getSavedSource(db, user, id);
      } catch {
        throw new RelatedError("Không tìm thấy nguồn đã lưu", "NOT_FOUND");
      }
      canWrite = false;
    }
    ownerId = saved.ownerId;
    title =
      db
        .select({ title: schema.tsDocumentSnapshots.title })
        .from(schema.tsDocumentSnapshots)
        .where(eq(schema.tsDocumentSnapshots.id, saved.snapshotId))
        .get()?.title ?? "Nguồn đã lưu";
    savedSourceId = id;
  } else {
    const data = bookmarkSubjectData(db, subjectId);
    if (!data || data.bookmark.userId !== user.id)
      throw new RelatedError("Không tìm thấy bookmark", "NOT_FOUND");
    ownerId = user.id;
    canWrite = true;
    title = data.subject.title;
    bookmarkId = subjectId;
  }
  const watch = findWatch(db, ownerId, kind, subjectId);
  if (!watch) {
    return {
      watch: null,
      canWrite,
      isOwner: canWrite,
      subject: {
        kind,
        id: subjectId,
        title,
        topicId,
        savedSourceId,
        bookmarkId,
      },
      items: [],
      latestRun: null,
    };
  }
  const { canWrite: accessWrite } = requireRelatedWatchAccess(
    db,
    user,
    watch.id,
  );
  const rows = db
    .select()
    .from(schema.tsRelatedItems)
    .where(
      and(
        eq(schema.tsRelatedItems.watchId, watch.id),
        sql`${schema.tsRelatedItems.status} <> 'dismissed'`,
      ),
    )
    .orderBy(
      desc(schema.tsRelatedItems.createdAt),
      desc(schema.tsRelatedItems.id),
    )
    .limit(50)
    .all();
  const run = db
    .select()
    .from(schema.tsRelatedRuns)
    .where(eq(schema.tsRelatedRuns.watchId, watch.id))
    .orderBy(desc(schema.tsRelatedRuns.id))
    .limit(1)
    .get();
  const latestRun = run
    ? {
        id: run.id,
        trigger: run.trigger,
        status: run.status,
        counts: run.counts,
        createdAt: run.createdAt,
        startedAt: run.startedAt,
        finishedAt: run.finishedAt,
        error: accessWrite ? run.error : null,
      }
    : null;
  return {
    watch: {
      ...watch,
      seedJson: undefined,
    },
    canWrite: accessWrite,
    isOwner: accessWrite,
    subject: { kind, id: subjectId, title, topicId, savedSourceId, bookmarkId },
    items: rows.map((item) => relatedItemDto(item, accessWrite)),
    latestRun,
  };
}

function resolveOwnedSubject(
  db: DB,
  user: { id: string },
  kind: RelatedSubjectKind,
  subjectId: string,
): {
  ownerId: string;
  topicId: number | null;
  savedSourceId: number | null;
  bookmarkId: string | null;
} {
  if (kind === "topic") {
    const id = Number(subjectId);
    const access = topicAccess(db, id, user.id);
    if (!access) throw new RelatedError("Không tìm thấy chủ đề", "NOT_FOUND");
    if (!access.isOwner)
      throw new RelatedError("Bạn chỉ có quyền đọc chủ đề này", "FORBIDDEN");
    return {
      ownerId: access.topic.ownerId,
      topicId: id,
      savedSourceId: null,
      bookmarkId: null,
    };
  }
  if (kind === "saved_source") {
    const id = Number(subjectId);
    const saved = db
      .select()
      .from(schema.tsSavedSources)
      .where(
        and(
          eq(schema.tsSavedSources.id, id),
          isNull(schema.tsSavedSources.deletedAt),
        ),
      )
      .get();
    if (!saved || saved.ownerId !== user.id)
      throw new RelatedError("Không tìm thấy nguồn đã lưu", "NOT_FOUND");
    return {
      ownerId: user.id,
      topicId: null,
      savedSourceId: id,
      bookmarkId: null,
    };
  }
  const data = bookmarkSubjectData(db, subjectId);
  if (!data || data.bookmark.userId !== user.id)
    throw new RelatedError("Không tìm thấy bookmark", "NOT_FOUND");
  return {
    ownerId: user.id,
    topicId: null,
    savedSourceId: null,
    bookmarkId: subjectId,
  };
}

export function upsertRelatedWatch(
  db: DB,
  user: { id: string },
  input: {
    subjectKind: string;
    subjectId: string | number;
    enabled?: boolean;
    frequencyHours?: number;
    lookbackDays?: number;
  },
): typeof schema.tsRelatedWatches.$inferSelect {
  const kind = normalizeKind(input.subjectKind);
  const subjectId = normalizeSubjectId(kind, input.subjectId);
  const target = resolveOwnedSubject(db, user, kind, subjectId);
  const frequencyHours = input.frequencyHours ?? 24;
  if (!(RELATED_FREQUENCIES as readonly number[]).includes(frequencyHours))
    throw new RelatedError(
      "Tần suất tin liên quan không hợp lệ",
      "BAD_REQUEST",
    );
  const lookbackDays = input.lookbackDays ?? 7;
  if (!(RELATED_LOOKBACK_DAYS as readonly number[]).includes(lookbackDays))
    throw new RelatedError(
      "Khoảng thời gian tin liên quan không hợp lệ",
      "BAD_REQUEST",
    );
  const now = new Date();
  const existing = findWatch(db, user.id, kind, subjectId);
  let watch: typeof schema.tsRelatedWatches.$inferSelect;
  if (!existing) {
    const countRow = db
      .select({ count: sql<number>`count(*)` })
      .from(schema.tsRelatedWatches)
      .where(eq(schema.tsRelatedWatches.ownerId, user.id))
      .get();
    if (Number(countRow?.count ?? 0) >= RELATED_MAX_WATCHES)
      throw new RelatedError(
        "Bạn đã theo dõi quá nhiều chủ đề tin liên quan. Hãy tắt bớt trước khi thêm mới.",
        "RATE_LIMIT",
      );
    const enabled = input.enabled ?? false;
    watch = db
      .insert(schema.tsRelatedWatches)
      .values({
        ownerId: user.id,
        subjectKind: kind,
        subjectId,
        topicId: target.topicId,
        savedSourceId: target.savedSourceId,
        bookmarkId: target.bookmarkId,
        enabled,
        frequencyHours,
        lookbackDays,
        seedJson: {},
        nextRunAt: enabled ? now : null,
        createdAt: now,
        updatedAt: now,
      })
      .returning()
      .get();
  } else {
    const enabled = input.enabled ?? existing.enabled;
    const values: Partial<typeof schema.tsRelatedWatches.$inferInsert> = {
      enabled,
      frequencyHours,
      lookbackDays,
      updatedAt: now,
    };
    if (!enabled) values.nextRunAt = null;
    else if (!existing.enabled || !existing.nextRunAt) values.nextRunAt = now;
    watch = db
      .update(schema.tsRelatedWatches)
      .set(values)
      .where(eq(schema.tsRelatedWatches.id, existing.id))
      .returning()
      .get();
  }
  auditLog(db, {
    actorUserId: user.id,
    action: "related.watch_update",
    resourceType: "related_watch",
    resourceId: watch.id,
    metadata: {
      subject_kind: kind,
      enabled: watch.enabled,
      frequency_hours: watch.frequencyHours,
      lookback_days: watch.lookbackDays,
    },
  });
  trackEvent(
    db,
    "related_watch_updated",
    { subject_kind: kind, kind: "watch" },
    user.id,
  );
  return watch;
}

function manualRunsToday(db: DB, userId: string, now: Date): number {
  const row = db
    .select({ count: sql<number>`count(*)` })
    .from(schema.tsRelatedRuns)
    .where(
      and(
        eq(schema.tsRelatedRuns.requestedBy, userId),
        eq(schema.tsRelatedRuns.trigger, "manual"),
        gte(schema.tsRelatedRuns.createdAt, startOfDay(now)),
      ),
    )
    .get();
  return Number(row?.count ?? 0);
}

export async function enqueueRelatedRun(
  db: DB,
  user: { id: string },
  input: { watchId: number; trigger?: "manual" },
): Promise<typeof schema.tsRelatedRuns.$inferSelect> {
  const watch = db
    .select()
    .from(schema.tsRelatedWatches)
    .where(eq(schema.tsRelatedWatches.id, input.watchId))
    .get();
  if (!watch)
    throw new RelatedError(
      "Không tìm thấy theo dõi tin liên quan",
      "NOT_FOUND",
    );
  if (watch.ownerId !== user.id) {
    requireRelatedWatchAccess(db, user, watch.id);
    throw new RelatedError(
      "Bạn chỉ có quyền đọc tin liên quan này",
      "FORBIDDEN",
    );
  }
  const now = new Date();
  if (manualRunsToday(db, user.id, now) >= RELATED_MANUAL_DAILY_LIMIT)
    throw new RelatedError(
      "Bạn đã chạy tin liên quan quá nhiều lần hôm nay. Vui lòng thử lại vào ngày mai.",
      "RATE_LIMIT",
    );
  requireBudgetSync(db, "related", now);
  const run = db
    .insert(schema.tsRelatedRuns)
    .values({
      watchId: watch.id,
      trigger: "manual",
      requestedBy: user.id,
      status: "queued",
      createdAt: now,
    })
    .returning()
    .get();
  try {
    await TopicRelatedQueue.enqueue(
      { runId: run.id },
      { idempotencyKey: `topic-related-${run.id}` },
    );
  } catch (err) {
    db.update(schema.tsRelatedRuns)
      .set({
        status: "failed",
        error: "Không xếp được hàng đợi tin liên quan",
        finishedAt: new Date(),
      })
      .where(eq(schema.tsRelatedRuns.id, run.id))
      .run();
    logger.warn(
      `Failed to enqueue related run ${run.id}: ${err instanceof Error ? err.message : String(err)}`,
    );
    throw new RelatedError(
      "Không xếp được hàng đợi tin liên quan, vui lòng thử lại.",
      "CONFLICT",
    );
  }
  auditLog(db, {
    actorUserId: user.id,
    action: "related.run_enqueue",
    resourceType: "related_run",
    resourceId: run.id,
    metadata: { watch_id: watch.id, subject_kind: watch.subjectKind },
  });
  return run;
}

export function listRelatedRuns(
  db: DB,
  user: { id: string },
  watchId: number,
  limit = 20,
) {
  const { canWrite } = requireRelatedWatchAccess(db, user, watchId);
  const bounded = Math.min(Math.max(limit, 1), 50);
  return db
    .select()
    .from(schema.tsRelatedRuns)
    .where(eq(schema.tsRelatedRuns.watchId, watchId))
    .orderBy(desc(schema.tsRelatedRuns.id))
    .limit(bounded)
    .all()
    .map((run) => ({
      id: run.id,
      trigger: run.trigger,
      status: run.status,
      counts: run.counts,
      queryPlan: canWrite ? run.queryPlan : {},
      createdAt: run.createdAt,
      startedAt: run.startedAt,
      finishedAt: run.finishedAt,
      error: canWrite ? run.error : null,
    }));
}

const STOP_WORDS = new Set([
  "và",
  "của",
  "các",
  "những",
  "cho",
  "với",
  "trong",
  "trên",
  "dưới",
  "khi",
  "đã",
  "đang",
  "sẽ",
  "là",
  "có",
  "không",
  "một",
  "này",
  "được",
  "theo",
  "từ",
  "đến",
  "về",
  "tại",
  "bị",
  "để",
  "hoặc",
  "như",
  "nhưng",
  "vì",
  "nên",
  "hôm",
  "nay",
  "ngày",
  "the",
  "and",
  "for",
  "with",
  "from",
  "that",
  "this",
  "are",
  "was",
  "were",
  "will",
  "have",
  "has",
  "had",
  "not",
  "but",
  "about",
  "into",
  "over",
  "after",
  "before",
]);

function extractKeywords(text: string, limit = 8): string[] {
  const tokens = searchNorm(text)
    .split(/\s+/)
    .map((t) => t.replace(/[^a-z0-9]/g, ""))
    .filter((t) => t.length >= 3 && !STOP_WORDS.has(t));
  const counts = new Map<string, number>();
  for (const tok of tokens) counts.set(tok, (counts.get(tok) ?? 0) + 1);
  return [...counts.entries()]
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .slice(0, limit)
    .map(([tok]) => tok);
}

function wordList(text: string, maxWords = 6): string {
  return text
    .replace(/["'“”]/g, "")
    .replace(/\s+/g, " ")
    .trim()
    .split(" ")
    .filter(Boolean)
    .slice(0, maxWords)
    .join(" ");
}

function normalizeSeedQuery(raw: string): string | null {
  const cleaned = raw.replace(/\s+/g, " ").trim();
  if (!cleaned) return null;
  const withPrefix = /^(vi|en)\s*:/i.test(cleaned) ? cleaned : `vi:${cleaned}`;
  const valid = cleanQueries([withPrefix]);
  return valid[0] ?? null;
}

function deterministicQueries(
  subject: RelatedSubject,
  keywords: string[],
): string[] {
  const out: string[] = [];
  const push = (raw: string) => {
    const q = normalizeSeedQuery(wordList(raw, 6));
    if (q) out.push(q);
  };
  push(subject.title);
  for (const entity of subject.entities.slice(0, 2)) push(entity);
  if (keywords.length >= 2) push(keywords.slice(0, 3).join(" "));
  for (const q of subject.queries.slice(0, 2)) push(q);
  return cleanQueries(out).slice(0, MAX_SEED_QUERIES);
}

async function ensureSeed(
  db: DB,
  watch: typeof schema.tsRelatedWatches.$inferSelect,
  subject: RelatedSubject,
  deps: RelatedDeps,
  now: Date,
): Promise<RelatedSeed> {
  const sourceHash = sha256Hex(
    [
      watch.subjectKind,
      watch.subjectId,
      subject.title,
      subject.summary,
      subject.entities.join("|"),
      subject.queries.join("|"),
      subject.url ?? "",
      subject.text.slice(0, 4000),
    ].join("\n"),
  );
  const cached = watch.seedJson as Partial<RelatedSeed> & {
    sourceHash?: string;
  };
  if (
    cached.sourceHash === sourceHash &&
    Array.isArray(cached.queries) &&
    cached.queries.length > 0 &&
    watch.seedUpdatedAt &&
    now.getTime() - watch.seedUpdatedAt.getTime() < SEED_TTL_MS
  ) {
    return {
      entities: Array.isArray(cached.entities) ? cached.entities : [],
      keywords: Array.isArray(cached.keywords) ? cached.keywords : [],
      subtopics: Array.isArray(cached.subtopics) ? cached.subtopics : [],
      queries: cleanQueries(cached.queries).slice(0, MAX_SEED_QUERIES),
      excludeTerms: Array.isArray(cached.excludeTerms)
        ? cached.excludeTerms
        : subject.excludeTerms,
      sourceHash,
    };
  }
  const baseKeywords = extractKeywords(
    `${subject.title} ${subject.summary} ${subject.text.slice(0, 2000)}`,
  );
  let llmQueries: string[] = [];
  let entities = [...subject.entities];
  let keywords = [...baseKeywords];
  let subtopics: string[] = [];
  let excludeTerms = [...subject.excludeTerms];
  const delims = makeUntrustedDelimiters();
  const user = [
    `Subject: ${JSON.stringify({
      kind: watch.subjectKind,
      title: stripDelimiters(subject.title),
      summary: stripDelimiters(subject.summary).slice(0, 800),
      entities: subject.entities,
      url: subject.url,
      existing_queries: subject.queries,
    })}`,
    "Excerpt:",
    delims.open,
    sanitizeUntrustedText(subject.text.slice(0, 4000)),
    delims.close,
  ].join("\n");
  try {
    const res = await callLlmJson<{
      subtopics?: unknown;
      entities?: unknown;
      keywords?: unknown;
      queries?: unknown;
    }>(db, "related_seed", RELATED_SEED_SYSTEM, user, {
      ctx: {
        userId: watch.ownerId,
        topicId: watch.topicId,
        relatedWatchId: watch.id,
      },
      deps: deps.llmDeps,
      maxTokens: 1000,
      route: "related",
    });
    const pick = (raw: unknown, limit: number, maxLen: number) =>
      Array.isArray(raw)
        ? raw
            .filter((x): x is string => typeof x === "string")
            .map((x) => x.replace(/\s+/g, " ").trim())
            .filter((x) => x.length > 0)
            .map((x) => x.slice(0, maxLen))
            .slice(0, limit)
        : [];
    const llmEntities = pick(res.data?.entities, 10, 100);
    const llmKeywords = pick(res.data?.keywords, 10, 80);
    subtopics = pick(res.data?.subtopics, 6, 120);
    const rawQueries = pick(res.data?.queries, 8, 160);
    llmQueries = cleanQueries(
      rawQueries.map(normalizeSeedQuery).filter((q): q is string => Boolean(q)),
    );
    if (llmEntities.length > 0)
      entities = [...new Set([...entities, ...llmEntities])];
    if (llmKeywords.length > 0)
      keywords = [...new Set([...llmKeywords, ...keywords])].slice(0, 10);
  } catch (err) {
    if (
      err instanceof BudgetExhaustedError ||
      err instanceof UnknownModelPriceError
    )
      throw err;
    logger.warn(
      `Related seed fallback for watch ${watch.id}: ${err instanceof Error ? err.message : String(err)}`,
    );
  }
  const deterministic = deterministicQueries(subject, baseKeywords);
  const queries = cleanQueries([
    ...llmQueries,
    ...subject.queries,
    ...deterministic,
  ]).slice(0, MAX_SEED_QUERIES);
  const seed: RelatedSeed = {
    entities,
    keywords,
    subtopics,
    queries:
      queries.length > 0
        ? queries
        : [`vi:${wordList(subject.title, 6) || "tin tức"}`],
    excludeTerms,
    sourceHash,
  };
  db.update(schema.tsRelatedWatches)
    .set({
      seedJson: { ...seed } as Record<string, unknown>,
      seedUpdatedAt: now,
      updatedAt: now,
    })
    .where(eq(schema.tsRelatedWatches.id, watch.id))
    .run();
  return seed;
}

async function scoreCandidates(
  db: DB,
  watch: typeof schema.tsRelatedWatches.$inferSelect,
  subjectTitle: string,
  seed: RelatedSeed,
  batch: Candidate[],
  deps: RelatedDeps,
): Promise<Map<string, ScoredCandidate>> {
  const result = new Map<string, ScoredCandidate>();
  if (batch.length === 0) return result;
  const numbered = batch.map((c, i) => ({
    i,
    title: stripDelimiters(c.title).slice(0, 200),
    snippet: stripDelimiters(c.snippet).slice(0, 300),
    source: c.source,
  }));
  const delims = makeUntrustedDelimiters();
  const user = [
    `Subject seed: ${JSON.stringify({
      title: stripDelimiters(subjectTitle),
      keywords: seed.keywords,
      subtopics: seed.subtopics,
      exclude_terms: seed.excludeTerms,
    })}`,
    "Candidates:",
    delims.open,
    JSON.stringify(numbered),
    delims.close,
  ].join("\n");
  const res = await callLlmJson<{
    scores?: {
      i?: number;
      score?: number;
      reason?: string;
      evidence_quote?: unknown;
    }[];
  }>(db, "related_score", RELATED_SCORE_SYSTEM, user, {
    ctx: {
      userId: watch.ownerId,
      topicId: watch.topicId,
      relatedWatchId: watch.id,
    },
    deps: deps.llmDeps,
    maxTokens: 2500,
    route: "related",
  });
  const rows = Array.isArray(res.data?.scores) ? res.data.scores : [];
  for (const row of rows) {
    if (typeof row?.i !== "number" || !Number.isInteger(row.i)) continue;
    if (row.i < 0 || row.i >= batch.length) continue;
    const score =
      typeof row.score === "number"
        ? Math.max(0, Math.min(3, Math.round(row.score)))
        : 0;
    const reason =
      typeof row.reason === "string"
        ? row.reason.replace(/\s+/g, " ").trim().slice(0, 240)
        : "";
    const quote =
      typeof row.evidence_quote === "string"
        ? row.evidence_quote.replace(/\s+/g, " ").trim().slice(0, 300)
        : "";
    result.set(batch[row.i].canonical, { score, reason, quote });
  }
  return result;
}

function quoteGrounded(quote: string, haystacks: string[]): boolean {
  if (!quote) return true;
  const q = quote.replace(/\s+/g, " ").trim();
  return haystacks.some((text) => {
    if (!text) return false;
    return text.includes(quote) || text.replace(/\s+/g, " ").includes(q);
  });
}

function finishRun(
  db: DB,
  runId: number,
  status: "done" | "partial" | "failed" | "budget_blocked" | "empty",
  updates: {
    counts?: Record<string, unknown>;
    error?: string | null;
    queryPlan?: Record<string, unknown>;
  },
  now: Date,
): void {
  const patch: Partial<typeof schema.tsRelatedRuns.$inferInsert> = {
    status,
    counts: updates.counts ?? {},
    error: updates.error ?? null,
    finishedAt: now,
  };
  if (updates.queryPlan !== undefined) patch.queryPlan = updates.queryPlan;
  db.update(schema.tsRelatedRuns)
    .set(patch)
    .where(eq(schema.tsRelatedRuns.id, runId))
    .run();
}

function scheduleWatchNext(
  db: DB,
  watch: typeof schema.tsRelatedWatches.$inferSelect,
  status: string,
  error: string | null,
  now: Date,
): void {
  const stillExists = Boolean(subjectFromWatch(db, watch));
  const nextRunAt =
    watch.enabled && stillExists
      ? new Date(now.getTime() + watch.frequencyHours * 3_600_000)
      : null;
  db.update(schema.tsRelatedWatches)
    .set({
      lastRunAt: now,
      lastStatus: status,
      lastError: error ? error.slice(0, 500) : null,
      nextRunAt,
      updatedAt: now,
    })
    .where(eq(schema.tsRelatedWatches.id, watch.id))
    .run();
}

export interface RunRelatedOutcome {
  runId: number;
  status: "done" | "partial" | "failed" | "budget_blocked" | "empty";
  error?: string;
  counts: Record<string, unknown>;
}

export async function runRelatedExpansion(
  db: DB,
  runId: number,
  deps: RelatedDeps = {},
): Promise<RunRelatedOutcome> {
  const nowFn = () => relatedNow(deps);
  const run = db
    .select()
    .from(schema.tsRelatedRuns)
    .where(eq(schema.tsRelatedRuns.id, runId))
    .get();
  if (!run)
    return {
      runId,
      status: "failed",
      error: "Không tìm thấy lần chạy tin liên quan",
      counts: {},
    };
  if (!["queued", "running"].includes(run.status))
    return {
      runId,
      status: run.status as RunRelatedOutcome["status"],
      counts: run.counts,
    };
  const watch = db
    .select()
    .from(schema.tsRelatedWatches)
    .where(eq(schema.tsRelatedWatches.id, run.watchId))
    .get();
  if (!watch) {
    finishRun(
      db,
      runId,
      "failed",
      { error: "Không tìm thấy theo dõi tin liên quan" },
      nowFn(),
    );
    return {
      runId,
      status: "failed",
      error: "Không tìm thấy theo dõi tin liên quan",
      counts: {},
    };
  }
  const owner = db
    .select()
    .from(schema.users)
    .where(eq(schema.users.id, watch.ownerId))
    .get();
  const subject = subjectFromWatch(db, watch);
  if (!owner || !subject) {
    const error = !subject
      ? "Không tìm thấy đối tượng theo dõi"
      : "Không tìm thấy chủ sở hữu theo dõi";
    finishRun(db, runId, "failed", { error }, nowFn());
    scheduleWatchNext(db, watch, "failed", error, nowFn());
    return { runId, status: "failed", error, counts: {} };
  }
  const startedAt = nowFn();
  db.update(schema.tsRelatedRuns)
    .set({ status: "running", startedAt, error: null })
    .where(eq(schema.tsRelatedRuns.id, runId))
    .run();
  auditLog(db, {
    actorUserId: run.requestedBy,
    action: "related.run_start",
    resourceType: "related_run",
    resourceId: runId,
    metadata: { watch_id: watch.id, subject_kind: watch.subjectKind },
  });
  trackEvent(
    db,
    "related_run_started",
    { trigger: run.trigger, subject_kind: watch.subjectKind },
    watch.ownerId,
  );
  const counts: Record<string, unknown> = {
    candidates: 0,
    fresh_candidates: 0,
    scored: 0,
    relevant: 0,
    fetched: 0,
    failed_fetches: 0,
    duplicates_hash: 0,
    ungrounded: 0,
    out_of_lookback: 0,
    items: 0,
  };
  const errors: string[] = [];
  let queryPlan: Record<string, unknown> = {};
  try {
    requireBudgetSync(db, "related", startedAt);
    const seed = await ensureSeed(db, watch, subject, deps, startedAt);
    const queries = seed.queries.slice(0, MAX_SEED_QUERIES);
    queryPlan = {
      queries,
      keywords: seed.keywords,
      subtopics: seed.subtopics,
    };
    db.update(schema.tsRelatedRuns)
      .set({ queryPlan })
      .where(eq(schema.tsRelatedRuns.id, runId))
      .run();
    const sourceDeps: SourceDeps = {
      fetchImpl: deps.fetchImpl,
      searxngUrl: deps.searxngUrl,
      timeoutMs: deps.timeoutMs,
    };
    const tasks: {
      name: string;
      promise: Promise<{
        source: string;
        candidates: Candidate[];
        errors: string[];
        budgetBlocked?: boolean;
      }>;
    }[] = [];
    if (sourceEnabled(db, "google_news"))
      tasks.push({
        name: "google_news",
        promise: fetchGoogleNews(queries, sourceDeps),
      });
    if (sourceEnabled(db, "searxng"))
      tasks.push({
        name: "searxng",
        promise: fetchSearxng(queries, sourceDeps),
      });
    const settled = await Promise.allSettled(tasks.map((t) => t.promise));
    const allCandidates: Candidate[] = [];
    const sourceErrors: Record<string, string[]> = {};
    const queryByCanonical = new Map<string, string>();
    for (const [idx, outcome] of settled.entries()) {
      const name = tasks[idx].name;
      if (outcome.status === "rejected") {
        const err = outcome.reason;
        if (
          err instanceof BudgetExhaustedError ||
          (err instanceof Error && err.message.includes("Ngân sách"))
        )
          throw new BudgetExhaustedError();
        sourceErrors[name] = [err instanceof Error ? err.message : String(err)];
        errors.push(...sourceErrors[name]);
        continue;
      }
      const value = outcome.value;
      if (value.budgetBlocked) throw new BudgetExhaustedError();
      if (value.errors.length > 0) {
        sourceErrors[name] = [...(sourceErrors[name] ?? []), ...value.errors];
      }
      for (const c of value.candidates) {
        if (!queryByCanonical.has(c.canonical))
          queryByCanonical.set(c.canonical, name);
        allCandidates.push(c);
      }
    }
    if (Object.keys(sourceErrors).length > 0)
      counts.source_errors = sourceErrors;
    const deduped = filterCandidates(db, allCandidates);
    counts.candidates = deduped.length;
    const seenRows = db
      .select({
        canonicalUrl: schema.tsRelatedSeenUrls.canonicalUrl,
        contentHash: schema.tsRelatedSeenUrls.contentHash,
      })
      .from(schema.tsRelatedSeenUrls)
      .where(eq(schema.tsRelatedSeenUrls.watchId, watch.id))
      .all();
    const seenUrls = new Set(seenRows.map((r) => r.canonicalUrl));
    const seenHashes = new Set(
      seenRows
        .map((r) => r.contentHash)
        .filter((h): h is string => typeof h === "string" && h.length > 0),
    );
    const itemRows = db
      .select({
        canonicalUrl: schema.tsRelatedItems.canonicalUrl,
        contentHash: schema.tsRelatedItems.contentHash,
      })
      .from(schema.tsRelatedItems)
      .where(eq(schema.tsRelatedItems.watchId, watch.id))
      .all();
    for (const item of itemRows) {
      seenUrls.add(item.canonicalUrl);
      seenHashes.add(item.contentHash);
    }
    const subjectCanonicals = new Set<string>();
    const subjectHashes = new Set<string>();
    if (watch.subjectKind === "topic" && watch.topicId) {
      const rows = db
        .select({
          canonicalUrl: schema.tsDocuments.canonicalUrl,
          contentHash: schema.tsDocuments.contentHash,
        })
        .from(schema.tsTopicDocuments)
        .innerJoin(
          schema.tsDocuments,
          eq(schema.tsDocuments.id, schema.tsTopicDocuments.documentId),
        )
        .where(eq(schema.tsTopicDocuments.topicId, watch.topicId))
        .all();
      for (const row of rows) {
        subjectCanonicals.add(row.canonicalUrl);
        subjectHashes.add(row.contentHash);
      }
    } else if (watch.subjectKind === "saved_source" && watch.savedSourceId) {
      const saved = db
        .select()
        .from(schema.tsSavedSources)
        .where(eq(schema.tsSavedSources.id, watch.savedSourceId))
        .get();
      if (saved) {
        const doc = db
          .select()
          .from(schema.tsDocuments)
          .where(eq(schema.tsDocuments.id, saved.documentId))
          .get();
        if (doc) {
          subjectCanonicals.add(doc.canonicalUrl);
          subjectHashes.add(doc.contentHash);
        }
        const snap = db
          .select()
          .from(schema.tsDocumentSnapshots)
          .where(eq(schema.tsDocumentSnapshots.id, saved.snapshotId))
          .get();
        if (snap) subjectHashes.add(snap.contentHash);
      }
    } else if (watch.subjectKind === "bookmark" && subject.url) {
      subjectCanonicals.add(canonicalUrl(subject.url));
    }
    const cutoff = new Date(
      startedAt.getTime() - watch.lookbackDays * 86_400_000,
    );
    const fresh = deduped.filter((c) => {
      if (seenUrls.has(c.canonical) || subjectCanonicals.has(c.canonical))
        return false;
      if (c.publishedAt && c.publishedAt.getTime() < cutoff.getTime())
        return false;
      return true;
    });
    counts.fresh_candidates = fresh.length;
    const batch = fresh.slice(0, MAX_SCORE_CANDIDATES);
    const recordSeen = (items: Candidate[], hash?: string) => {
      for (const c of items) {
        db.insert(schema.tsRelatedSeenUrls)
          .values({
            watchId: watch.id,
            canonicalUrl: c.canonical,
            contentHash: hash ?? null,
            firstSeenAt: nowFn(),
          })
          .onConflictDoNothing()
          .run();
      }
    };
    let status: RunRelatedOutcome["status"] = "empty";
    if (batch.length === 0) {
      finishRun(db, runId, "empty", { counts, queryPlan }, nowFn());
      scheduleWatchNext(db, watch, "empty", null, nowFn());
      auditLog(db, {
        actorUserId: run.requestedBy,
        action: "related.run_finish",
        resourceType: "related_run",
        resourceId: runId,
        metadata: { status: "empty", counts },
      });
      trackEvent(
        db,
        "related_run_finished",
        { status: "empty", result_count: 0, subject_kind: watch.subjectKind },
        watch.ownerId,
      );
      return { runId, status: "empty", counts };
    }
    const scores = await scoreCandidates(
      db,
      watch,
      subject.title,
      seed,
      batch,
      deps,
    );
    recordSeen(batch);
    counts.scored = batch.length;
    const selected = batch
      .map((c) => ({ candidate: c, scored: scores.get(c.canonical) }))
      .filter(
        (entry): entry is { candidate: Candidate; scored: ScoredCandidate } =>
          Boolean(entry.scored && entry.scored.score >= 2),
      )
      .sort(
        (a, b) =>
          b.scored.score - a.scored.score ||
          (b.candidate.publishedAt?.getTime() ?? 0) -
            (a.candidate.publishedAt?.getTime() ?? 0),
      );
    counts.relevant = selected.length;
    const toFetch = selected.slice(0, deps.maxFetch ?? MAX_FETCH);
    counts.fetch_attempted = toFetch.length;
    const fetchOpts = {
      fetchImpl: deps.fetchImpl,
      isBlockedHost: (host: string) => isDomainBlocked(db, host),
    };
    const itemHashes = new Set<string>();
    let failedFetches = 0;
    let itemsCreated = 0;
    for (const { candidate, scored } of toFetch) {
      if (itemsCreated >= MAX_ITEMS) break;
      let title = candidate.title;
      let text = candidate.snippet;
      let author = candidate.author ?? null;
      let publishedAt = candidate.publishedAt ?? null;
      let fullText = false;
      try {
        const page = await fetchArticlePage(candidate.url, fetchOpts);
        title = page.html.title || title;
        text = page.html.text || candidate.snippet;
        author = page.html.author ?? author;
        publishedAt = page.html.publishedAt ?? publishedAt;
        fullText = page.fullText;
      } catch (err) {
        failedFetches++;
        errors.push(
          `fetch ${candidate.domain}: ${err instanceof Error ? err.message : String(err)}`,
        );
        continue;
      }
      if (!text.trim()) {
        failedFetches++;
        errors.push(`fetch ${candidate.domain}: trang rỗng`);
        continue;
      }
      if (publishedAt && publishedAt.getTime() < cutoff.getTime()) {
        counts.out_of_lookback = Number(counts.out_of_lookback ?? 0) + 1;
        continue;
      }
      const slicedText = text.slice(0, 200_000);
      const contentHash = computeContentHash(title, slicedText);
      if (
        itemHashes.has(contentHash) ||
        seenHashes.has(contentHash) ||
        subjectHashes.has(contentHash)
      ) {
        counts.duplicates_hash = Number(counts.duplicates_hash ?? 0) + 1;
        continue;
      }
      const existingItemHash = db
        .select({ id: schema.tsRelatedItems.id })
        .from(schema.tsRelatedItems)
        .where(
          and(
            eq(schema.tsRelatedItems.watchId, watch.id),
            eq(schema.tsRelatedItems.contentHash, contentHash),
          ),
        )
        .get();
      if (existingItemHash) {
        counts.duplicates_hash = Number(counts.duplicates_hash ?? 0) + 1;
        continue;
      }
      const quote = scored.quote;
      const grounded = quoteGrounded(quote, [
        slicedText,
        title,
        candidate.title,
        candidate.snippet,
      ]);
      if (!grounded) {
        counts.ungrounded = Number(counts.ungrounded ?? 0) + 1;
        continue;
      }
      const reason =
        scored.reason || "Nội dung liên quan trực tiếp đến chủ đề.";
      if (
        unsupportedNumbers(reason, [
          quote,
          title,
          candidate.snippet,
          slicedText.slice(0, 8000),
        ]).length > 0
      ) {
        counts.ungrounded = Number(counts.ungrounded ?? 0) + 1;
        continue;
      }
      const fetchedAt = nowFn();
      const { document, snapshot } = upsertDocument(db, {
        url: candidate.url,
        canonicalUrl: candidate.canonical,
        source: candidate.source,
        title,
        text: slicedText,
        author,
        publishedAt,
        fullText,
        fetchedAt,
      });
      const snap = db
        .select()
        .from(schema.tsDocumentSnapshots)
        .where(eq(schema.tsDocumentSnapshots.id, snapshot.id))
        .get();
      db.update(schema.tsRelatedSeenUrls)
        .set({ contentHash })
        .where(
          and(
            eq(schema.tsRelatedSeenUrls.watchId, watch.id),
            eq(schema.tsRelatedSeenUrls.canonicalUrl, candidate.canonical),
          ),
        )
        .run();
      const top = db
        .select({ max: sql<number>`max(${schema.tsRelatedItems.refNo})` })
        .from(schema.tsRelatedItems)
        .where(eq(schema.tsRelatedItems.watchId, watch.id))
        .get();
      const refNo = Number(top?.max ?? 0) + 1;
      const normHaystack = searchNorm(`${title} ${slicedText.slice(0, 8000)}`);
      const matchedKeywords = seed.keywords.filter((k) =>
        normHaystack.includes(searchNorm(k)),
      );
      const inserted = db
        .insert(schema.tsRelatedItems)
        .values({
          watchId: watch.id,
          runId,
          documentId: document.id,
          snapshotId: snapshot.id,
          canonicalUrl: candidate.canonical,
          title: snap?.title ?? document.title,
          domain: snap?.domain ?? document.domain,
          source: snap?.source ?? document.source,
          author: snap?.author ?? document.author,
          publishedAt: snap?.publishedAt ?? document.publishedAt,
          relevance: scored.score,
          reason,
          evidenceQuote: quote || null,
          matchedOn: {
            keywords: matchedKeywords.slice(0, 5),
            query: queryByCanonical.get(candidate.canonical) ?? null,
          },
          contentHash,
          refNo,
          status: "new",
          firstSeenAt: fetchedAt,
          createdAt: fetchedAt,
        })
        .onConflictDoNothing()
        .returning({ id: schema.tsRelatedItems.id })
        .get();
      if (inserted) {
        itemsCreated++;
        itemHashes.add(contentHash);
      }
    }
    counts.fetched = toFetch.length - failedFetches;
    counts.failed_fetches = failedFetches;
    counts.items = itemsCreated;
    counts.errors = errors.length;
    if (
      itemsCreated === 0 &&
      failedFetches > 0 &&
      failedFetches === toFetch.length
    ) {
      status = "failed";
      finishRun(
        db,
        runId,
        "failed",
        { counts, error: "Không tải được nguồn liên quan nào", queryPlan },
        nowFn(),
      );
      scheduleWatchNext(
        db,
        watch,
        "failed",
        "Không tải được nguồn liên quan nào",
        nowFn(),
      );
      auditLog(db, {
        actorUserId: run.requestedBy,
        action: "related.run_finish",
        resourceType: "related_run",
        resourceId: runId,
        metadata: { status: "failed", counts },
      });
      trackEvent(
        db,
        "related_run_finished",
        { status: "failed", result_count: 0, subject_kind: watch.subjectKind },
        watch.ownerId,
      );
      return {
        runId,
        status: "failed",
        error: "Không tải được nguồn liên quan nào",
        counts,
      };
    }
    status =
      itemsCreated > 0
        ? errors.length > 0 || failedFetches > 0
          ? "partial"
          : "done"
        : "empty";
    const finishedAt = nowFn();
    finishRun(db, runId, status, { counts, queryPlan }, finishedAt);
    scheduleWatchNext(db, watch, status, null, finishedAt);
    if (itemsCreated > 0) {
      try {
        createNotification(db, {
          userId: watch.ownerId,
          topicId: watch.topicId,
          kind: "new_points",
          payload: {
            related_count: itemsCreated,
            watch_id: watch.id,
            subject_kind: watch.subjectKind,
            topic_id: watch.topicId,
            saved_source_id: watch.savedSourceId,
            bookmark_id: watch.bookmarkId,
          },
          dedupeKey: `related:${runId}`,
        });
      } catch (err) {
        logger.warn(
          `Failed to create related notification: ${err instanceof Error ? err.message : String(err)}`,
        );
      }
    }
    auditLog(db, {
      actorUserId: run.requestedBy,
      action: "related.run_finish",
      resourceType: "related_run",
      resourceId: runId,
      metadata: { status, counts },
    });
    trackEvent(
      db,
      "related_run_finished",
      {
        status,
        result_count: itemsCreated,
        subject_kind: watch.subjectKind,
      },
      watch.ownerId,
    );
    return { runId, status, counts };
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
    finishRun(
      db,
      runId,
      isBudget ? "budget_blocked" : "failed",
      { counts, error: message, queryPlan },
      finishedAt,
    );
    scheduleWatchNext(
      db,
      watch,
      isBudget ? "budget_blocked" : "failed",
      message,
      finishedAt,
    );
    if (isBudget)
      trackEvent(db, "budget_blocked", { route: "related" }, watch.ownerId);
    auditLog(db, {
      actorUserId: run.requestedBy,
      action: "related.run_finish",
      resourceType: "related_run",
      resourceId: runId,
      metadata: { status: isBudget ? "budget_blocked" : "failed", counts },
    });
    logger.warn(`Related run ${runId} failed: ${message}`);
    return {
      runId,
      status: isBudget ? "budget_blocked" : "failed",
      error: message,
      counts,
    };
  }
}

export function createSavedSourceFromRelated(
  db: DB,
  user: { id: string },
  itemId: number,
  visibility: "private" | "community" = "community",
): {
  saved: typeof schema.tsSavedSources.$inferSelect;
  created: boolean;
  itemId: number;
} {
  const item = db
    .select()
    .from(schema.tsRelatedItems)
    .where(eq(schema.tsRelatedItems.id, itemId))
    .get();
  if (!item)
    throw new RelatedError("Không tìm thấy tin liên quan", "NOT_FOUND");
  const access = requireRelatedWatchAccess(db, user, item.watchId);
  if (item.status === "dismissed" && !access.canWrite)
    throw new RelatedError("Không tìm thấy tin liên quan", "NOT_FOUND");
  const snap = db
    .select()
    .from(schema.tsDocumentSnapshots)
    .where(eq(schema.tsDocumentSnapshots.id, item.snapshotId))
    .get();
  if (!snap) throw new RelatedError("Không tìm thấy bản lưu", "NOT_FOUND");
  const existing = db
    .select()
    .from(schema.tsSavedSources)
    .where(
      and(
        eq(schema.tsSavedSources.ownerId, user.id),
        eq(schema.tsSavedSources.documentId, item.documentId),
        isNull(schema.tsSavedSources.deletedAt),
      ),
    )
    .get();
  if (existing) return { saved: existing, created: false, itemId: item.id };
  let sharedTopicId: number | null = null;
  if (access.watch.topicId) {
    const topic = db
      .select({ ownerId: schema.tsTopics.ownerId })
      .from(schema.tsTopics)
      .where(eq(schema.tsTopics.id, access.watch.topicId))
      .get();
    if (topic && topic.ownerId !== user.id)
      sharedTopicId = access.watch.topicId;
  }
  const now = new Date();
  const inserted = db
    .insert(schema.tsSavedSources)
    .values({
      ownerId: user.id,
      documentId: item.documentId,
      snapshotId: item.snapshotId,
      sharedTopicId,
      note: "",
      visibility,
      origin: "related",
      originId: item.id,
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
          eq(schema.tsSavedSources.documentId, item.documentId),
          isNull(schema.tsSavedSources.deletedAt),
        ),
      )
      .get();
  if (!saved)
    throw new RelatedError(
      "Không thể lưu nguồn liên quan, hãy thử lại.",
      "CONFLICT",
    );
  if (inserted) {
    auditLog(db, {
      actorUserId: user.id,
      action: "saved_source.create",
      resourceType: "saved_source",
      resourceId: saved.id,
      metadata: {
        document_id: item.documentId,
        origin: "related",
        related_item_id: item.id,
        visibility: saved.visibility,
      },
    });
    trackEvent(db, "saved_source_created", { source: item.source }, user.id);
  }
  if (access.canWrite) {
    db.update(schema.tsRelatedItems)
      .set({ status: "saved", savedSourceId: saved.id })
      .where(eq(schema.tsRelatedItems.id, item.id))
      .run();
  }
  auditLog(db, {
    actorUserId: user.id,
    action: "related.item_save",
    resourceType: "related_item",
    resourceId: item.id,
    metadata: { saved_source_id: saved.id, created: Boolean(inserted) },
  });
  trackEvent(
    db,
    "related_item_saved",
    { subject_kind: access.watch.subjectKind, source: item.source },
    user.id,
  );
  return { saved, created: Boolean(inserted), itemId: item.id };
}

export function dismissRelatedItem(
  db: DB,
  user: { id: string },
  itemId: number,
): typeof schema.tsRelatedItems.$inferSelect {
  const item = db
    .select()
    .from(schema.tsRelatedItems)
    .where(eq(schema.tsRelatedItems.id, itemId))
    .get();
  if (!item)
    throw new RelatedError("Không tìm thấy tin liên quan", "NOT_FOUND");
  const access = requireRelatedWatchAccess(db, user, item.watchId);
  if (!access.canWrite)
    throw new RelatedError(
      "Bạn chỉ có quyền đọc tin liên quan này",
      "FORBIDDEN",
    );
  const updated = db
    .update(schema.tsRelatedItems)
    .set({ status: "dismissed" })
    .where(eq(schema.tsRelatedItems.id, itemId))
    .returning()
    .get();
  auditLog(db, {
    actorUserId: user.id,
    action: "related.item_dismiss",
    resourceType: "related_item",
    resourceId: itemId,
    metadata: { watch_id: item.watchId },
  });
  return updated;
}

export function countRelatedWatches(db: DB, ownerId: string): number {
  const row = db
    .select({ count: sql<number>`count(*)` })
    .from(schema.tsRelatedWatches)
    .where(eq(schema.tsRelatedWatches.ownerId, ownerId))
    .get();
  return Number(row?.count ?? 0);
}

export function countRecentRelatedRuns(
  db: DB,
  userId: string,
  now = new Date(),
): number {
  return manualRunsToday(db, userId, now);
}

export function relatedWatchSchedulerTick(
  db: DB,
  now = new Date(),
): { watchId: number; runId: number }[] {
  const due = db
    .select()
    .from(schema.tsRelatedWatches)
    .where(
      and(
        eq(schema.tsRelatedWatches.enabled, true),
        sql`${schema.tsRelatedWatches.nextRunAt} IS NOT NULL`,
        lt(schema.tsRelatedWatches.nextRunAt, new Date(now.getTime() + 1)),
      ),
    )
    .all();
  const created: { watchId: number; runId: number }[] = [];
  for (const watch of due) {
    const row = db.transaction((tx) => {
      const fresh = tx
        .select()
        .from(schema.tsRelatedWatches)
        .where(eq(schema.tsRelatedWatches.id, watch.id))
        .get();
      if (
        !fresh ||
        !fresh.enabled ||
        !fresh.nextRunAt ||
        fresh.nextRunAt.getTime() > now.getTime()
      )
        return null;
      if (!subjectFromWatch(db, fresh)) {
        tx.update(schema.tsRelatedWatches)
          .set({ enabled: false, nextRunAt: null, updatedAt: now })
          .where(eq(schema.tsRelatedWatches.id, fresh.id))
          .run();
        return null;
      }
      const run = tx
        .insert(schema.tsRelatedRuns)
        .values({
          watchId: fresh.id,
          trigger: "schedule",
          requestedBy: fresh.ownerId,
          status: "queued",
          createdAt: now,
        })
        .returning()
        .get();
      tx.update(schema.tsRelatedWatches)
        .set({ nextRunAt: new Date(now.getTime() + 15 * 60_000) })
        .where(eq(schema.tsRelatedWatches.id, fresh.id))
        .run();
      return run;
    });
    if (row) created.push({ watchId: watch.id, runId: row.id });
  }
  return created;
}

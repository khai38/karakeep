import { and, desc, eq, inArray, sql } from "drizzle-orm";
import { z } from "zod";

import type { DB } from "@karakeep/db";
import { schema } from "@karakeep/db";
import serverConfig from "@karakeep/shared/config";

import { auditLog, trackEvent } from "./audit";
import { requireBudgetSync, BudgetExhaustedError } from "./budget";
import { isDomainBlocked } from "./documents";
import { callLlmJson } from "./llm";
import type { LlmDeps } from "./llm";
import { safeFetchText } from "./net";
import { UNDERSTAND_SYSTEM } from "./prompts";
import {
  briefSchema,
  frequencySchema,
  timeWindowSchema,
  watchDaysSchema,
} from "./types";
import type { Brief } from "./types";
import {
  extractReadableHtml,
  isUrlLike,
  searchNorm,
  makeUntrustedDelimiters,
  sanitizeUntrustedText,
  stripDelimiters,
} from "./text";

export class TopicError extends Error {
  constructor(
    message: string,
    public code:
      | "BAD_REQUEST"
      | "NOT_FOUND"
      | "FORBIDDEN"
      | "CONFLICT"
      | "BUDGET"
      | "RATE_LIMIT" = "BAD_REQUEST",
  ) {
    super(message);
    this.name = "TopicError";
  }
}

export const MAX_RAW_INPUT = 200_000;

export function splitUrlAndNote(
  raw: string,
): { url: string; note: string | null } | null {
  const trimmed = raw.trim();
  if (isUrlLike(trimmed)) return { url: trimmed, note: null };
  const match = trimmed.match(/^(https?:\/\/\S+)\s+([\s\S]+)$/);
  if (!match) return null;
  const url = match[1];
  const note = match[2].trim();
  if (!isUrlLike(url) || !note || note.length > 500) return null;
  return { url, note };
}

export function cleanQueries(queries: string[]): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  for (const raw of queries) {
    let q = raw.trim().replace(/\s+/g, " ");
    if (!q) continue;
    const m = q.match(/^(vi|en)\s*:\s*(.+)$/i);
    if (!m) continue;
    const lang = m[1].toLowerCase();
    const body = m[2]
      .replace(/["'“”]/g, "")
      .replace(/\s+/g, " ")
      .trim();
    if (!body) continue;
    q = `${lang}:${body}`;
    const key = q.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(q);
    if (out.length >= 8) break;
  }
  return out;
}

export function normalizeBrief(input: unknown): Brief {
  const parsed = briefSchema.parse(input);
  const queries = cleanQueries(parsed.queries);
  if (queries.length === 0)
    throw new TopicError(
      "Cần ít nhất một truy vấn bắt đầu bằng 'vi:' hoặc 'en:'",
    );
  return {
    title: parsed.title.trim().slice(0, 200),
    summary: (parsed.summary ?? "").trim().slice(0, 2000),
    entities: (parsed.entities ?? [])
      .map((x) => x.trim())
      .filter(Boolean)
      .slice(0, 20),
    queries,
    exclude_terms: (parsed.exclude_terms ?? [])
      .map((x) => x.trim())
      .filter(Boolean)
      .slice(0, 20),
    input_fetch_failed: Boolean(parsed.input_fetch_failed),
  };
}

function snippetText(input: string, max = 60_000): string {
  return input.length > max ? `${input.slice(0, max)}\n…` : input;
}

export async function previewTopic(
  db: DB,
  rawInput: string,
  ctx: { userId: string },
  deps: { fetchImpl?: typeof fetch; llmDeps?: LlmDeps } = {},
): Promise<{
  brief: Brief;
  input_fetch_failed: boolean;
  input_kind: "url" | "text";
}> {
  const raw = rawInput.trim();
  if (!raw) throw new TopicError("Nội dung chủ đề đang trống");
  if (raw.length > MAX_RAW_INPUT)
    throw new TopicError("Nội dung chủ đề quá dài (tối đa 200.000 ký tự)");
  let userMessage: string;
  let inputFetchFailed = false;
  let inputKind: "url" | "text" = "text";
  const urlInfo = splitUrlAndNote(raw);
  if (urlInfo) {
    inputKind = "url";
    const noteLine = urlInfo.note
      ? `User note: ${stripDelimiters(urlInfo.note)}`
      : null;
    try {
      const fetched = await safeFetchText(urlInfo.url, {
        fetchImpl: deps.fetchImpl,
        maxBytes: 2_000_000,
        isBlockedHost: (host) => isDomainBlocked(db, host),
      });
      if (fetched.status >= 400) throw new Error(`HTTP ${fetched.status}`);
      const page = extractReadableHtml(fetched.body);
      const title = page.title || fetched.finalUrl;
      const delims = makeUntrustedDelimiters();
      userMessage = [
        `Input: a URL the user pasted (${fetched.finalUrl}).`,
        ...(noteLine ? [noteLine] : []),
        `Page title: ${stripDelimiters(title)}`,
        "Article:",
        delims.open,
        sanitizeUntrustedText(snippetText(page.text || title)),
        delims.close,
      ].join("\n");
    } catch {
      inputFetchFailed = true;
      const title = decodeURIComponent(
        new URL(urlInfo.url).pathname.split("/").filter(Boolean).pop() ??
          urlInfo.url,
      ).replace(/[-_]+/g, " ");
      userMessage = [
        "Input: a URL the user pasted; the page could not be read.",
        ...(noteLine ? [noteLine] : []),
        `Guessed title from URL: ${stripDelimiters(title)}`,
        "Keep the brief cautious; do not invent details about the article.",
      ].join("\n");
    }
  } else {
    const delims = makeUntrustedDelimiters();
    userMessage = [
      "Input: typed text from the user (topic phrase or pasted passage):",
      delims.open,
      sanitizeUntrustedText(snippetText(raw)),
      delims.close,
    ].join("\n");
  }
  const result = await callLlmJson<Record<string, unknown>>(
    db,
    "preview",
    UNDERSTAND_SYSTEM,
    userMessage,
    {
      ctx: { userId: ctx.userId },
      deps: deps.llmDeps,
      route: "preview",
    },
  );
  const rawBrief: Record<string, unknown> = {
    ...result.data,
    input_fetch_failed: inputFetchFailed,
  };
  const brief = normalizeBrief({
    title:
      typeof rawBrief.title === "string" && rawBrief.title.trim()
        ? rawBrief.title
        : "Chủ đề mới",
    summary: typeof rawBrief.summary === "string" ? rawBrief.summary : "",
    entities: Array.isArray(rawBrief.entities) ? rawBrief.entities : [],
    queries: Array.isArray(rawBrief.queries) ? rawBrief.queries : [],
    exclude_terms: Array.isArray(rawBrief.exclude_terms)
      ? rawBrief.exclude_terms
      : [],
    input_fetch_failed: inputFetchFailed,
  });
  trackEvent(db, "topic_previewed", { route: "preview" }, ctx.userId);
  return { brief, input_fetch_failed: inputFetchFailed, input_kind: inputKind };
}

export interface CreateTopicInput {
  raw_input: string;
  brief: unknown;
  time_window?: string;
  mode?: string;
  frequency_hours?: number | null;
  watch_days?: number | null;
  visibility?: "private" | "community";
}

export async function createTopic(
  db: DB,
  user: { id: string },
  input: CreateTopicInput,
  _deps: { fetchImpl?: typeof fetch } = {},
): Promise<typeof schema.tsTopics.$inferSelect> {
  const raw = input.raw_input.trim();
  if (!raw) throw new TopicError("Nội dung chủ đề đang trống");
  if (raw.length > MAX_RAW_INPUT)
    throw new TopicError("Nội dung chủ đề quá dài");
  const brief = normalizeBrief(input.brief);
  const timeWindow = timeWindowSchema.parse(input.time_window ?? "7d");
  const mode = z.enum(["once", "watch"]).parse(input.mode ?? "once");
  const frequency =
    mode === "watch" ? frequencySchema.parse(input.frequency_hours ?? 6) : null;
  const watchDays =
    mode === "watch" ? watchDaysSchema.parse(input.watch_days ?? 7) : null;
  const now = new Date();
  const watchUntil =
    mode === "watch" && watchDays
      ? new Date(now.getTime() + watchDays * 86_400_000)
      : null;
  const nextScanAt = now;
  const visibility = input.visibility ?? "community";
  const topic = db
    .insert(schema.tsTopics)
    .values({
      ownerId: user.id,
      visibility,
      title: brief.title,
      rawInput: raw,
      brief: brief as unknown as Record<string, unknown>,
      queries: brief.queries,
      timeWindow,
      mode,
      frequencyHours: frequency,
      watchUntil,
      status: "active",
      nextScanAt,
      searchNorm: searchNorm(`${brief.title} ${brief.summary}`).slice(0, 4000),
      createdAt: now,
      updatedAt: now,
    })
    .returning()
    .get();
  const archiveUrl = splitUrlAndNote(raw);
  if (archiveUrl) {
    db.insert(schema.tsInputArchives)
      .values({
        topicId: topic.id,
        position: 0,
        inputUrl: raw,
        url: archiveUrl.url,
        platform: null,
        kind: "url",
        status: "pending",
        attempts: 0,
        text: "",
        createdAt: now,
      })
      .run();
  }
  auditLog(db, {
    actorUserId: user.id,
    action: "topic.create",
    resourceType: "topic",
    resourceId: topic.id,
    metadata: { mode: topic.mode, time_window: topic.timeWindow },
  });
  trackEvent(db, "topic_created", { mode: topic.mode }, user.id);
  return topic;
}

export function listPendingTopicArchives(
  db: DB,
  topicId: number,
): (typeof schema.tsInputArchives.$inferSelect)[] {
  return db
    .select()
    .from(schema.tsInputArchives)
    .where(
      and(
        eq(schema.tsInputArchives.topicId, topicId),
        eq(schema.tsInputArchives.status, "pending"),
      ),
    )
    .all();
}

export async function processTopicArchive(
  db: DB,
  archiveId: number,
  deps: { fetchImpl?: typeof fetch } = {},
): Promise<"done" | "failed" | "skipped"> {
  const archive = db
    .select()
    .from(schema.tsInputArchives)
    .where(eq(schema.tsInputArchives.id, archiveId))
    .get();
  if (!archive) return "skipped";
  if (archive.status === "done") return "done";
  const attempts = archive.attempts + 1;
  const now = new Date();
  try {
    const fetched = await safeFetchText(archive.url, {
      fetchImpl: deps.fetchImpl,
      maxBytes: 2_000_000,
      isBlockedHost: (host) => isDomainBlocked(db, host),
    });
    const page = extractReadableHtml(fetched.body);
    const ok = fetched.status < 400 && page.text.length > 0;
    db.update(schema.tsInputArchives)
      .set({
        url: fetched.finalUrl,
        status: ok ? "done" : "failed",
        error: ok
          ? null
          : fetched.status >= 400
            ? `HTTP ${fetched.status}`
            : "Trang không có nội dung đọc được",
        title: page.title || fetched.finalUrl,
        author: page.author ?? null,
        publishedAt: page.publishedAt ?? null,
        text: page.text.slice(0, 200_000),
        attempts,
        archivedAt: ok ? now : archive.archivedAt,
      })
      .where(eq(schema.tsInputArchives.id, archiveId))
      .run();
    return ok ? "done" : "failed";
  } catch (err) {
    db.update(schema.tsInputArchives)
      .set({
        status: archive.archivedAt ? "partial" : "failed",
        error: err instanceof Error ? err.message : String(err),
        attempts,
      })
      .where(eq(schema.tsInputArchives.id, archiveId))
      .run();
    return "failed";
  }
}

export function prepareTopicArchiveRetry(
  db: DB,
  user: { id: string },
  archiveId: number,
): typeof schema.tsInputArchives.$inferSelect {
  const archive = db
    .select()
    .from(schema.tsInputArchives)
    .where(eq(schema.tsInputArchives.id, archiveId))
    .get();
  if (!archive) throw new TopicError("Không tìm thấy bản lưu", "NOT_FOUND");
  const access = topicAccess(db, archive.topicId, user.id);
  if (!access) throw new TopicError("Không tìm thấy bản lưu", "NOT_FOUND");
  if (!access.isOwner)
    throw new TopicError("Chỉ chủ chủ đề được lưu lại bản gốc", "FORBIDDEN");
  if (archive.status === "pending")
    throw new TopicError("Bản lưu đang được xử lý", "CONFLICT");
  return db
    .update(schema.tsInputArchives)
    .set({ status: "pending", error: null })
    .where(eq(schema.tsInputArchives.id, archiveId))
    .returning()
    .get();
}

export function topicAccess(
  db: DB,
  topicId: number,
  userId: string,
): {
  topic: typeof schema.tsTopics.$inferSelect;
  isOwner: boolean;
  shared: boolean;
} | null {
  const topic = db
    .select()
    .from(schema.tsTopics)
    .where(eq(schema.tsTopics.id, topicId))
    .get();
  if (!topic) return null;
  if (topic.ownerId === userId) return { topic, isOwner: true, shared: false };
  const share = db
    .select()
    .from(schema.tsTopicShares)
    .where(
      and(
        eq(schema.tsTopicShares.topicId, topicId),
        eq(schema.tsTopicShares.userId, userId),
      ),
    )
    .get();
  if (!share) return null;
  return { topic, isOwner: false, shared: true };
}

export function requireTopicAccess(db: DB, topicId: number, userId: string) {
  const access = topicAccess(db, topicId, userId);
  if (!access) throw new TopicError("Không tìm thấy chủ đề", "NOT_FOUND");
  return access;
}

export function visibleTopicIds(db: DB, userId: string): number[] {
  const owned = db
    .select({ id: schema.tsTopics.id })
    .from(schema.tsTopics)
    .where(eq(schema.tsTopics.ownerId, userId))
    .all()
    .map((r) => r.id);
  const shared = db
    .select({ id: schema.tsTopicShares.topicId })
    .from(schema.tsTopicShares)
    .where(eq(schema.tsTopicShares.userId, userId))
    .all()
    .map((r) => r.id);
  return [...new Set([...owned, ...shared])];
}

export function listTopics(db: DB, userId: string) {
  const ids = visibleTopicIds(db, userId);
  if (ids.length === 0) return [];
  const owners = db
    .select({
      id: schema.users.id,
      name: schema.users.name,
      email: schema.users.email,
    })
    .from(schema.users)
    .where(
      inArray(schema.users.id, [
        ...new Set(
          db
            .select({ id: schema.tsTopics.ownerId })
            .from(schema.tsTopics)
            .where(inArray(schema.tsTopics.id, ids))
            .all()
            .map((r) => r.id),
        ),
      ]),
    )
    .all();
  const ownerMap = new Map(owners.map((o) => [o.id, o]));
  const topics = db
    .select()
    .from(schema.tsTopics)
    .where(inArray(schema.tsTopics.id, ids))
    .orderBy(desc(schema.tsTopics.createdAt))
    .all();
  return topics.map((topic) => {
    const lastScan = db
      .select()
      .from(schema.tsScans)
      .where(eq(schema.tsScans.topicId, topic.id))
      .orderBy(desc(schema.tsScans.createdAt))
      .limit(1)
      .get();
    const lastFinished = db
      .select()
      .from(schema.tsScans)
      .where(
        and(
          eq(schema.tsScans.topicId, topic.id),
          inArray(schema.tsScans.status, ["done", "partial"]),
        ),
      )
      .orderBy(desc(schema.tsScans.finishedAt))
      .limit(1)
      .get();
    const view = db
      .select()
      .from(schema.tsTopicViews)
      .where(
        and(
          eq(schema.tsTopicViews.userId, userId),
          eq(schema.tsTopicViews.topicId, topic.id),
        ),
      )
      .get();
    let newCount = 0;
    if (lastFinished) {
      if (view?.lastSeenScanId) {
        const newDocs = db
          .select({ count: sql<number>`count(*)` })
          .from(schema.tsScanDocuments)
          .where(
            and(
              eq(schema.tsScanDocuments.scanId, lastFinished.id),
              eq(schema.tsScanDocuments.changeKind, "new"),
            ),
          )
          .get();
        newCount =
          view.lastSeenScanId === lastFinished.id
            ? 0
            : Number(newDocs?.count ?? 0);
      }
    }
    const owner = ownerMap.get(topic.ownerId);
    return {
      ...topic,
      isOwner: topic.ownerId === userId,
      ownerName: owner?.name ?? null,
      lastScanStatus: lastScan?.status ?? null,
      lastScanAt: lastScan?.createdAt ?? null,
      lastFinishedAt: lastFinished?.finishedAt ?? null,
      progress:
        lastScan?.status === "running" || lastScan?.status === "queued"
          ? lastScan.progress
          : null,
      newCount,
    };
  });
}

export function markTopicSeen(db: DB, userId: string, topicId: number): void {
  const latest = db
    .select({ id: schema.tsScans.id })
    .from(schema.tsScans)
    .where(
      and(
        eq(schema.tsScans.topicId, topicId),
        inArray(schema.tsScans.status, ["done", "partial"]),
      ),
    )
    .orderBy(desc(schema.tsScans.id))
    .limit(1)
    .get();
  const now = new Date();
  db.insert(schema.tsTopicViews)
    .values({
      userId,
      topicId,
      lastSeenScanId: latest?.id ?? null,
      updatedAt: now,
    })
    .onConflictDoUpdate({
      target: [schema.tsTopicViews.userId, schema.tsTopicViews.topicId],
      set: { lastSeenScanId: latest?.id ?? null, updatedAt: now },
    })
    .run();
}

export function updateTopic(
  db: DB,
  user: { id: string },
  topicId: number,
  input: {
    status?: "active" | "stopped";
    frequency_hours?: 1 | 6 | 24 | null;
    watch_days?: 3 | 7 | 30 | null;
    queries?: string[];
    visibility?: "private" | "community";
  },
): typeof schema.tsTopics.$inferSelect {
  const access = requireTopicAccess(db, topicId, user.id);
  if (!access.isOwner)
    throw new TopicError("Bạn chỉ có quyền đọc chủ đề này", "FORBIDDEN");
  const topic = access.topic;
  if (
    topic.mode !== "watch" &&
    (input.frequency_hours !== undefined ||
      input.watch_days !== undefined ||
      input.status === "active")
  ) {
    throw new TopicError(
      "Chủ đề chỉ quét một lần không hỗ trợ cài đặt theo dõi",
      "BAD_REQUEST",
    );
  }
  const now = new Date();
  const updates: Partial<typeof schema.tsTopics.$inferInsert> = {
    updatedAt: now,
  };
  if (input.status) updates.status = input.status;
  if (input.visibility !== undefined) updates.visibility = input.visibility;
  if (input.frequency_hours !== undefined) {
    updates.frequencyHours =
      input.frequency_hours === null
        ? null
        : frequencySchema.parse(input.frequency_hours);
  }
  if (input.queries !== undefined) {
    const cleaned = cleanQueries(input.queries);
    if (cleaned.length === 0)
      throw new TopicError(
        "Cần ít nhất một truy vấn bắt đầu bằng 'vi:' hoặc 'en:'",
      );
    updates.queries = cleaned;
    updates.brief = { ...topic.brief, queries: cleaned };
  }
  if (input.watch_days !== undefined && input.watch_days !== null) {
    const days = watchDaysSchema.parse(input.watch_days);
    updates.watchUntil = new Date(now.getTime() + days * 86_400_000);
  }
  const nextStatus = input.status ?? topic.status;
  if (nextStatus === "stopped") {
    updates.nextScanAt = null;
  } else if (topic.mode === "watch") {
    const freq = input.frequency_hours ?? topic.frequencyHours ?? 6;
    updates.nextScanAt = new Date(now.getTime() + freq * 3_600_000);
  }
  const updated = db
    .update(schema.tsTopics)
    .set(updates)
    .where(eq(schema.tsTopics.id, topicId))
    .returning()
    .get();
  if (updates.title || updates.brief) {
    const b = updated.brief as unknown as Brief;
    db.update(schema.tsTopics)
      .set({
        searchNorm: searchNorm(`${updated.title} ${b.summary ?? ""}`).slice(
          0,
          4000,
        ),
      })
      .where(eq(schema.tsTopics.id, topicId))
      .run();
  }
  auditLog(db, {
    actorUserId: user.id,
    action: "topic.update",
    resourceType: "topic",
    resourceId: topicId,
    metadata: {
      status: updated.status,
      mode: updated.mode,
      ...(input.visibility !== undefined
        ? { visibility_from: topic.visibility, visibility_to: input.visibility }
        : {}),
    },
  });
  return updated;
}

export function deleteTopic(
  db: DB,
  user: { id: string },
  topicId: number,
): void {
  const access = requireTopicAccess(db, topicId, user.id);
  if (!access.isOwner)
    throw new TopicError("Chỉ chủ chủ đề mới được xoá", "FORBIDDEN");
  db.delete(schema.tsTopics).where(eq(schema.tsTopics.id, topicId)).run();
  auditLog(db, {
    actorUserId: user.id,
    action: "topic.delete",
    resourceType: "topic",
    resourceId: topicId,
  });
}

export function listShares(db: DB, topicId: number) {
  return db
    .select({ userId: schema.users.id, name: schema.users.name })
    .from(schema.tsTopicShares)
    .innerJoin(schema.users, eq(schema.users.id, schema.tsTopicShares.userId))
    .where(eq(schema.tsTopicShares.topicId, topicId))
    .all();
}

export function setShares(
  db: DB,
  user: { id: string },
  topicId: number,
  userIds: string[],
) {
  const access = requireTopicAccess(db, topicId, user.id);
  if (!access.isOwner)
    throw new TopicError("Chỉ chủ chủ đề mới được chia sẻ", "FORBIDDEN");
  const wanted = [...new Set(userIds)].filter(
    (id) => id !== access.topic.ownerId,
  );
  if (wanted.length > 0) {
    const found = db
      .select({ id: schema.users.id })
      .from(schema.users)
      .where(inArray(schema.users.id, wanted))
      .all();
    const valid = new Set(found.map((r) => r.id));
    for (const id of wanted) {
      if (!valid.has(id))
        throw new TopicError("Người dùng không hợp lệ", "BAD_REQUEST");
    }
  }
  db.transaction((tx) => {
    const existing = new Set(
      tx
        .select({ userId: schema.tsTopicShares.userId })
        .from(schema.tsTopicShares)
        .where(eq(schema.tsTopicShares.topicId, topicId))
        .all()
        .map((r) => r.userId),
    );
    const wantedSet = new Set(wanted);
    for (const old of existing) {
      if (!wantedSet.has(old)) {
        tx.delete(schema.tsTopicShares)
          .where(
            and(
              eq(schema.tsTopicShares.topicId, topicId),
              eq(schema.tsTopicShares.userId, old),
            ),
          )
          .run();
      }
    }
    const latest = tx
      .select({ id: schema.tsScans.id })
      .from(schema.tsScans)
      .where(
        and(
          eq(schema.tsScans.topicId, topicId),
          inArray(schema.tsScans.status, ["done", "partial"]),
        ),
      )
      .orderBy(desc(schema.tsScans.id))
      .limit(1)
      .get();
    for (const id of wanted) {
      if (existing.has(id)) continue;
      tx.insert(schema.tsTopicShares)
        .values({ topicId, userId: id, createdAt: new Date() })
        .run();
      tx.insert(schema.tsTopicViews)
        .values({
          userId: id,
          topicId,
          lastSeenScanId: latest?.id ?? null,
          updatedAt: new Date(),
        })
        .onConflictDoNothing()
        .run();
    }
  });
  auditLog(db, {
    actorUserId: user.id,
    action: "topic.share_set",
    resourceType: "topic",
    resourceId: topicId,
    metadata: { sharee_count: wanted.length },
  });
  trackEvent(db, "share_set", { sharee_count: wanted.length }, user.id);
  return listShares(db, topicId);
}

export function copyTopic(
  db: DB,
  user: { id: string },
  sourceTopicId: number,
): typeof schema.tsTopics.$inferSelect {
  const source = db
    .select()
    .from(schema.tsTopics)
    .where(eq(schema.tsTopics.id, sourceTopicId))
    .get();
  if (!source) throw new TopicError("Không tìm thấy chủ đề", "NOT_FOUND");
  if (source.ownerId === user.id)
    throw new TopicError("Đây đã là chủ đề của bạn", "CONFLICT");
  const share = db
    .select()
    .from(schema.tsTopicShares)
    .where(
      and(
        eq(schema.tsTopicShares.topicId, sourceTopicId),
        eq(schema.tsTopicShares.userId, user.id),
      ),
    )
    .get();
  if (!share) throw new TopicError("Không tìm thấy chủ đề", "NOT_FOUND");
  try {
    requireBudgetSync(db, "copy");
  } catch (err) {
    if (err instanceof BudgetExhaustedError)
      throw new TopicError(err.message, "BUDGET");
    throw err;
  }
  const now = new Date();
  const topic = db
    .insert(schema.tsTopics)
    .values({
      ownerId: user.id,
      visibility: "community",
      title: source.title,
      rawInput: source.rawInput,
      brief: source.brief,
      queries: source.queries,
      timeWindow: source.timeWindow,
      mode: "once",
      frequencyHours: null,
      watchUntil: null,
      status: "active",
      nextScanAt: now,
      searchNorm: source.searchNorm,
      createdAt: now,
      updatedAt: now,
    })
    .returning()
    .get();
  const archives = db
    .select()
    .from(schema.tsInputArchives)
    .where(eq(schema.tsInputArchives.topicId, sourceTopicId))
    .orderBy(schema.tsInputArchives.position)
    .all();
  for (const archive of archives) {
    db.insert(schema.tsInputArchives)
      .values({
        topicId: topic.id,
        position: archive.position,
        inputUrl: archive.inputUrl,
        url: archive.url,
        platform: archive.platform,
        kind: archive.kind,
        status: archive.status,
        error: archive.error,
        title: archive.title,
        author: archive.author,
        publishedAt: archive.publishedAt,
        text: archive.text,
        attempts: archive.attempts,
        archivedAt: archive.archivedAt,
        createdAt: new Date(),
      })
      .onConflictDoNothing()
      .run();
  }
  auditLog(db, {
    actorUserId: user.id,
    action: "topic.copy",
    resourceType: "topic",
    resourceId: topic.id,
    metadata: { source_topic_id: sourceTopicId },
  });
  return topic;
}

export function databaseHasBudgetLimit(db: DB): boolean {
  if (serverConfig.topics.defaultMonthlyBudgetUsd !== undefined) return true;
  const row = db
    .select()
    .from(schema.tsAppSettings)
    .where(eq(schema.tsAppSettings.key, "monthly_budget_usd"))
    .get();
  return Boolean(row);
}

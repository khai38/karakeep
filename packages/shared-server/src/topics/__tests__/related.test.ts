import { beforeEach, describe, expect, it, vi } from "vitest";
import { eq } from "drizzle-orm";

vi.mock("node:dns/promises", () => ({
  default: {
    lookup: vi.fn(async () => [{ address: "93.184.216.34", family: 4 }]),
  },
}));

import { getInMemoryDB } from "@karakeep/db/drizzle";
import { schema } from "@karakeep/db";

import { BUDGET_KEY, setSetting } from "../settings";
import { upsertDocument } from "../documents";
import { readSnapshot } from "../library";
import * as topicService from "../topics";
import {
  createSavedSourceFromRelated,
  dismissRelatedItem,
  enqueueRelatedRun,
  getRelatedWatchForSubject,
  listRelatedRuns,
  relatedWatchSchedulerTick,
  runRelatedExpansion,
  upsertRelatedWatch,
} from "../related";
import type { RelatedDeps } from "../related";

function freshDb() {
  const db = getInMemoryDB(true);
  for (const u of [
    {
      id: "owner-1",
      name: "Owner",
      email: "owner@example.com",
      role: "user" as const,
    },
    {
      id: "sharee-1",
      name: "Sharee",
      email: "sharee@example.com",
      role: "user" as const,
    },
    {
      id: "other-1",
      name: "Other",
      email: "other@example.com",
      role: "user" as const,
    },
  ]) {
    db.insert(schema.users).values(u).run();
  }
  for (const name of ["searxng", "reddit", "medium", "youtube", "social"]) {
    db.insert(schema.tsSourceConfigs)
      .values({ name, enabled: false, config: {} })
      .run();
  }
  return db;
}

function rssXml(items: { url: string; title: string; desc?: string }[]) {
  const body = items
    .map(
      (it) =>
        `<item><title>${it.title}</title><link>${it.url}</link><description>${it.desc ?? ""}</description><pubDate>${new Date().toUTCString()}</pubDate><source>Báo A</source></item>`,
    )
    .join("");
  return `<?xml version="1.0"?><rss><channel>${body}</channel></rss>`;
}

function htmlPage(title: string, body: string) {
  return `<html><head><title>${title}</title><meta property="article:published_time" content="${new Date().toISOString()}"></head><body><article><h1>${title}</h1><p>${body}</p></article></body></html>`;
}

function jsonResponse(obj: unknown): Response {
  return new Response(JSON.stringify(obj), {
    status: 200,
    headers: { "content-type": "application/json" },
  });
}

function extractCandidates(
  user: string,
): { i: number; title: string; snippet: string }[] {
  const m = user.match(
    /<<<UNTRUSTED_START_[a-f0-9]+>>>([\s\S]*?)<<<UNTRUSTED_END_[a-f0-9]+>>>/,
  );
  if (!m) return [];
  try {
    return JSON.parse(m[1]) as { i: number; title: string; snippet: string }[];
  } catch {
    return [];
  }
}

function llmFetch() {
  return vi.fn(async (_url: string | URL | Request, init?: RequestInit) => {
    const body = JSON.parse(String(init?.body ?? "{}")) as {
      messages?: { role: string; content: string }[];
    };
    const system = body.messages?.[0]?.content ?? "";
    const user = body.messages?.[1]?.content ?? "";
    if (system.includes("discover news RELATED to")) {
      return jsonResponse({
        choices: [
          {
            message: {
              content: JSON.stringify({
                subtopics: ["Lạm phát", "Giá cả"],
                keywords: ["vàng", "lạm phát"],
                queries: ["vi:giá vàng lạm phát", "en:gold inflation"],
              }),
            },
            finish_reason: "stop",
          },
        ],
        usage: { prompt_tokens: 100, completion_tokens: 40 },
        model: "test-model",
      });
    }
    if (system.includes("genuinely RELATED news")) {
      const candidates = extractCandidates(user);
      return jsonResponse({
        choices: [
          {
            message: {
              content: JSON.stringify({
                scores: candidates.map((c) => ({
                  i: c.i,
                  score: 3,
                  reason:
                    "Bài viết phân tích tác động của giá vàng tới lạm phát.",
                  evidence_quote: "Phân tích tác động",
                })),
              }),
            },
            finish_reason: "stop",
          },
        ],
        usage: { prompt_tokens: 120, completion_tokens: 50 },
        model: "test-model",
      });
    }
    return jsonResponse({
      choices: [{ message: { content: "{}" }, finish_reason: "stop" }],
      usage: { prompt_tokens: 10, completion_tokens: 5 },
    });
  });
}

const RELATED_A =
  "Phân tích tác động của giá vàng tới lạm phát trong nước. Chuyên gia dự báo nhiều biến động mới.";

function fetchMock(opts: {
  items: { url: string; title: string; desc?: string; body: string }[];
  llm: ReturnType<typeof llmFetch>;
}) {
  return vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
    const url =
      typeof input === "string"
        ? input
        : input instanceof URL
          ? input.toString()
          : input.url;
    if (url.includes("llm.test")) return opts.llm(url, init);
    if (url.includes("news.google.com/rss/search")) {
      return new Response(
        rssXml(
          opts.items.map((it) => ({
            url: it.url,
            title: it.title,
            desc: it.desc ?? "Phân tích tác động giá vàng",
          })),
        ),
        { status: 200, headers: { "content-type": "application/rss+xml" } },
      );
    }
    const item = opts.items.find((it) => url.includes(it.url));
    if (item) {
      return new Response(htmlPage(item.title, item.body), {
        status: 200,
        headers: { "content-type": "text/html; charset=utf-8" },
      });
    }
    return new Response("not found", { status: 404 });
  });
}

async function seedTopic(db: ReturnType<typeof freshDb>) {
  return topicService.createTopic(
    db,
    { id: "owner-1" },
    {
      raw_input: "Theo dõi giá vàng",
      brief: {
        title: "Giá vàng",
        summary: "Diễn biến giá vàng trong nước",
        entities: ["SJC", "vàng"],
        queries: ["vi:giá vàng SJC"],
        exclude_terms: [],
      },
      time_window: "7d",
      mode: "once",
    },
  );
}

function deps(
  llm: ReturnType<typeof llmFetch>,
  fetchImpl: ReturnType<typeof fetchMock>,
): RelatedDeps {
  return {
    fetchImpl: fetchImpl as unknown as typeof fetch,
    llmDeps: {
      endpoint: "http://llm.test/v1/chat/completions",
      apiKey: "test",
      model: "test-model",
      fetchImpl: llm as unknown as typeof fetch,
    },
  };
}

async function createRun(
  db: ReturnType<typeof freshDb>,
  watchId: number,
  trigger: "manual" | "schedule" = "manual",
) {
  return db
    .insert(schema.tsRelatedRuns)
    .values({
      watchId,
      trigger,
      requestedBy: "owner-1",
      status: "queued",
      createdAt: new Date(),
    })
    .returning()
    .get();
}

describe("related news expansion", () => {
  let db: ReturnType<typeof freshDb>;
  beforeEach(async () => {
    db = freshDb();
    await setSetting(db, BUDGET_KEY, 100);
    db.insert(schema.tsModelPrices)
      .values({ model: "test-model", inputUsdPer1m: 1, outputUsdPer1m: 2 })
      .run();
  });

  it("runs expansion with cached seed, grounded reason, snapshots, notification and dedupe", async () => {
    const topic = await seedTopic(db);
    const watch = upsertRelatedWatch(
      db,
      { id: "owner-1" },
      {
        subjectKind: "topic",
        subjectId: topic.id,
        enabled: true,
        frequencyHours: 6,
        lookbackDays: 7,
      },
    );
    expect(watch.enabled).toBe(true);
    expect(watch.nextRunAt).toBeTruthy();
    const run = await createRun(db, watch.id);
    const llm = llmFetch();
    const fetchImpl = fetchMock({
      llm,
      items: [
        {
          url: "https://news.example.com/related-a",
          title: "Phân tích tác động giá vàng tới lạm phát",
          body: RELATED_A,
        },
      ],
    });
    const outcome = await runRelatedExpansion(db, run.id, deps(llm, fetchImpl));
    expect(outcome.status).toBe("done");
    expect(outcome.counts.items).toBe(1);
    const items = db.select().from(schema.tsRelatedItems).all();
    expect(items.length).toBe(1);
    expect(items[0].refNo).toBe(1);
    expect(items[0].reason).toContain("lạm phát");
    expect(items[0].evidenceQuote).toBe("Phân tích tác động");
    expect(items[0].status).toBe("new");
    const snap = db
      .select()
      .from(schema.tsDocumentSnapshots)
      .where(eq(schema.tsDocumentSnapshots.id, items[0].snapshotId))
      .get()!;
    expect(snap.text).toContain("Phân tích tác động");
    const usage = db.select().from(schema.tsUsage).all();
    const steps = usage.map((u) => u.step);
    expect(steps).toContain("related_seed");
    expect(steps).toContain("related_score");
    expect(usage.every((u) => u.costUsd > 0)).toBe(true);
    const notifications = db
      .select()
      .from(schema.tsNotifications)
      .where(eq(schema.tsNotifications.userId, "owner-1"))
      .all();
    expect(
      notifications.some(
        (n) =>
          n.kind === "new_points" &&
          (n.payload as { related_count?: number }).related_count === 1,
      ),
    ).toBe(true);
    const seedCallsBefore = llm.mock.calls.filter((c) => {
      const body = JSON.parse(String((c[1] as RequestInit).body)) as {
        messages: { content: string }[];
      };
      return body.messages[0].content.includes("discover news RELATED to");
    }).length;
    expect(seedCallsBefore).toBe(1);
    // Second run: sees same URL from seen table, no seed LLM call
    const run2 = await createRun(db, watch.id);
    const outcome2 = await runRelatedExpansion(
      db,
      run2.id,
      deps(llm, fetchImpl),
    );
    expect(outcome2.status).toBe("empty");
    expect(outcome2.counts.fresh_candidates).toBe(0);
    const seedCallsAfter = llm.mock.calls.filter((c) => {
      const body = JSON.parse(String((c[1] as RequestInit).body)) as {
        messages: { content: string }[];
      };
      return body.messages[0].content.includes("discover news RELATED to");
    }).length;
    expect(seedCallsAfter).toBe(1);
  });

  it("deduplicates different URLs with identical content hash", async () => {
    const topic = await seedTopic(db);
    const watch = upsertRelatedWatch(
      db,
      { id: "owner-1" },
      {
        subjectKind: "topic",
        subjectId: topic.id,
        enabled: true,
      },
    );
    const run = await createRun(db, watch.id);
    const llm = llmFetch();
    const fetchImpl = fetchMock({
      llm,
      items: [
        {
          url: "https://news.example.com/related-a",
          title: "Phân tích tác động giá vàng tới lạm phát",
          body: RELATED_A,
        },
        {
          url: "https://news.example.org/related-b",
          title: "Phân tích tác động giá vàng tới lạm phát",
          body: RELATED_A,
        },
      ],
    });
    const outcome = await runRelatedExpansion(db, run.id, deps(llm, fetchImpl));
    expect(outcome.counts.items).toBe(1);
    expect(outcome.counts.duplicates_hash).toBe(1);
    expect(db.select().from(schema.tsRelatedItems).all().length).toBe(1);
  });

  it("drops items whose evidence quote is not verbatim in the fetched page or snippet", async () => {
    const topic = await seedTopic(db);
    const watch = upsertRelatedWatch(
      db,
      { id: "owner-1" },
      {
        subjectKind: "topic",
        subjectId: topic.id,
        enabled: true,
      },
    );
    const run = await createRun(db, watch.id);
    const llm = vi.fn(
      async (_url: string | URL | Request, init?: RequestInit) => {
        const body = JSON.parse(String(init?.body ?? "{}")) as {
          messages: { role: string; content: string }[];
        };
        const system = body.messages[0].content;
        const user = body.messages[1].content;
        if (system.includes("discover news RELATED to")) {
          return jsonResponse({
            choices: [
              {
                message: {
                  content: JSON.stringify({
                    subtopics: [],
                    keywords: ["vàng"],
                    queries: ["vi:giá vàng lạm phát"],
                  }),
                },
                finish_reason: "stop",
              },
            ],
            usage: { prompt_tokens: 50, completion_tokens: 20 },
          });
        }
        if (system.includes("genuinely RELATED news")) {
          return jsonResponse({
            choices: [
              {
                message: {
                  content: JSON.stringify({
                    scores: extractCandidates(user).map((c) => ({
                      i: c.i,
                      score: 3,
                      reason: "Bài liên quan tới giá vàng.",
                      evidence_quote: "câu trích dẫn bịa đặt không có thật",
                    })),
                  }),
                },
                finish_reason: "stop",
              },
            ],
            usage: { prompt_tokens: 50, completion_tokens: 20 },
          });
        }
        return jsonResponse({
          choices: [{ message: { content: "{}" }, finish_reason: "stop" }],
          usage: { prompt_tokens: 10, completion_tokens: 5 },
        });
      },
    );
    const fetchImpl = fetchMock({
      llm: llm as unknown as ReturnType<typeof llmFetch>,
      items: [
        {
          url: "https://news.example.com/related-a",
          title: "Phân tích tác động giá vàng tới lạm phát",
          body: RELATED_A,
        },
      ],
    });
    const outcome = await runRelatedExpansion(
      db,
      run.id,
      deps(llm as unknown as ReturnType<typeof llmFetch>, fetchImpl),
    );
    expect(outcome.counts.ungrounded).toBe(1);
    expect(outcome.status).toBe("empty");
    expect(db.select().from(schema.tsRelatedItems).all().length).toBe(0);
  });

  it("blocks the run before LLM or fetch calls when budget is exhausted", async () => {
    const topic = await seedTopic(db);
    const watch = upsertRelatedWatch(
      db,
      { id: "owner-1" },
      {
        subjectKind: "topic",
        subjectId: topic.id,
        enabled: true,
      },
    );
    await setSetting(db, BUDGET_KEY, 0);
    db.insert(schema.tsUsage)
      .values({
        kind: "llm",
        provider: "test",
        step: "scan",
        costUsd: 0.01,
        createdAt: new Date(),
      })
      .run();
    const run = await createRun(db, watch.id);
    const llm = llmFetch();
    const fetchImpl = fetchMock({ llm, items: [] });
    const outcome = await runRelatedExpansion(db, run.id, deps(llm, fetchImpl));
    expect(outcome.status).toBe("budget_blocked");
    expect(llm).not.toHaveBeenCalled();
    expect(fetchImpl).not.toHaveBeenCalled();
    const updated = db
      .select()
      .from(schema.tsRelatedRuns)
      .where(eq(schema.tsRelatedRuns.id, run.id))
      .get()!;
    expect(updated.status).toBe("budget_blocked");
  });

  it("pins related snapshots as immutable and enforces save/snapshot ACL", async () => {
    const topic = await seedTopic(db);
    topicService.setShares(db, { id: "owner-1" }, topic.id, ["sharee-1"]);
    const watch = upsertRelatedWatch(
      db,
      { id: "owner-1" },
      {
        subjectKind: "topic",
        subjectId: topic.id,
        enabled: true,
      },
    );
    const run = await createRun(db, watch.id);
    const llm = llmFetch();
    const fetchImpl = fetchMock({
      llm,
      items: [
        {
          url: "https://news.example.com/related-a",
          title: "Phân tích tác động giá vàng tới lạm phát",
          body: RELATED_A,
        },
      ],
    });
    await runRelatedExpansion(db, run.id, deps(llm, fetchImpl));
    const item = db.select().from(schema.tsRelatedItems).get()!;
    expect(
      readSnapshot(db, { id: "owner-1" }, item.snapshotId, item.documentId)
        .text,
    ).toContain("Phân tích tác động");
    expect(
      readSnapshot(db, { id: "sharee-1" }, item.snapshotId, item.documentId)
        .text,
    ).toContain("Phân tích tác động");
    expect(() =>
      readSnapshot(db, { id: "other-1" }, item.snapshotId, item.documentId),
    ).toThrow(/Không tìm thấy/);
    const saved = createSavedSourceFromRelated(db, { id: "owner-1" }, item.id);
    expect(saved.created).toBe(true);
    expect(saved.saved.origin).toBe("related");
    expect(saved.saved.originId).toBe(item.id);
    expect(saved.saved.snapshotId).toBe(item.snapshotId);
    const itemAfter = db
      .select()
      .from(schema.tsRelatedItems)
      .where(eq(schema.tsRelatedItems.id, item.id))
      .get()!;
    expect(itemAfter.status).toBe("saved");
    expect(itemAfter.savedSourceId).toBe(saved.saved.id);
    const again = createSavedSourceFromRelated(db, { id: "owner-1" }, item.id);
    expect(again.created).toBe(false);
    const shareeSaved = createSavedSourceFromRelated(
      db,
      { id: "sharee-1" },
      item.id,
    );
    expect(shareeSaved.created).toBe(true);
    expect(shareeSaved.saved.visibility).toBe("community");
    expect(() =>
      createSavedSourceFromRelated(db, { id: "other-1" }, item.id),
    ).toThrow(/Không tìm thấy/);
    // Mutating the live document does not change the pinned snapshot/item text
    upsertDocument(db, {
      url: item.canonicalUrl,
      canonicalUrl: item.canonicalUrl,
      source: item.source,
      title: item.title,
      text: "Nội dung mới hoàn toàn của bài viết.",
    });
    const snapAfter = readSnapshot(
      db,
      { id: "owner-1" },
      item.snapshotId,
      item.documentId,
    );
    expect(snapAfter.text).toContain("Phân tích tác động");
    expect(snapAfter.text).not.toContain("Nội dung mới hoàn toàn");
    const itemUnchanged = db
      .select()
      .from(schema.tsRelatedItems)
      .where(eq(schema.tsRelatedItems.id, item.id))
      .get()!;
    expect(itemUnchanged.reason).toBe(item.reason);
    expect(itemUnchanged.title).toBe(item.title);
  });

  it("enforces watch ACL, dismissal, sharee read-only and scheduler tick", async () => {
    const topic = await seedTopic(db);
    topicService.setShares(db, { id: "owner-1" }, topic.id, ["sharee-1"]);
    const watch = upsertRelatedWatch(
      db,
      { id: "owner-1" },
      {
        subjectKind: "topic",
        subjectId: topic.id,
        enabled: true,
        frequencyHours: 6,
      },
    );
    const ownerView = getRelatedWatchForSubject(
      db,
      { id: "owner-1" },
      { subjectKind: "topic", subjectId: topic.id },
    );
    expect(ownerView.canWrite).toBe(true);
    expect(ownerView.watch?.id).toBe(watch.id);
    const shareeView = getRelatedWatchForSubject(
      db,
      { id: "sharee-1" },
      { subjectKind: "topic", subjectId: topic.id },
    );
    expect(shareeView.canWrite).toBe(false);
    expect(shareeView.watch?.id).toBe(watch.id);
    expect(() =>
      getRelatedWatchForSubject(
        db,
        { id: "other-1" },
        { subjectKind: "topic", subjectId: topic.id },
      ),
    ).toThrow(/Không tìm thấy/);
    expect(() =>
      upsertRelatedWatch(
        db,
        { id: "sharee-1" },
        {
          subjectKind: "topic",
          subjectId: topic.id,
          enabled: false,
        },
      ),
    ).toThrow(/quyền đọc/);
    expect(() =>
      upsertRelatedWatch(
        db,
        { id: "other-1" },
        {
          subjectKind: "topic",
          subjectId: topic.id,
          enabled: true,
        },
      ),
    ).toThrow(/Không tìm thấy/);
    // manual run quota: 10/day
    for (let i = 0; i < 10; i++) {
      db.insert(schema.tsRelatedRuns)
        .values({
          watchId: watch.id,
          trigger: "manual",
          requestedBy: "owner-1",
          status: "empty",
          createdAt: new Date(),
        })
        .run();
    }
    await expect(
      enqueueRelatedRun(db, { id: "owner-1" }, { watchId: watch.id }),
    ).rejects.toMatchObject({ code: "RATE_LIMIT" });
    db.delete(schema.tsRelatedRuns).run();
    // scheduler tick creates lease and updates nextRunAt
    db.update(schema.tsRelatedWatches)
      .set({ nextRunAt: new Date(Date.now() - 1000) })
      .where(eq(schema.tsRelatedWatches.id, watch.id))
      .run();
    const tick = relatedWatchSchedulerTick(db, new Date());
    expect(tick.length).toBe(1);
    const tick2 = relatedWatchSchedulerTick(db, new Date());
    expect(tick2.length).toBe(0);
    const leased = db
      .select()
      .from(schema.tsRelatedWatches)
      .where(eq(schema.tsRelatedWatches.id, watch.id))
      .get()!;
    expect(leased.nextRunAt!.getTime()).toBeGreaterThan(Date.now());
    // dismissed item hidden from view and not dismissable by sharee
    const run = await createRun(db, watch.id);
    const llm = llmFetch();
    const fetchImpl = fetchMock({
      llm,
      items: [
        {
          url: "https://news.example.com/related-a",
          title: "Phân tích tác động giá vàng tới lạm phát",
          body: RELATED_A,
        },
      ],
    });
    await runRelatedExpansion(db, run.id, deps(llm, fetchImpl));
    const item = db.select().from(schema.tsRelatedItems).get()!;
    expect(() => dismissRelatedItem(db, { id: "sharee-1" }, item.id)).toThrow(
      /quyền đọc/,
    );
    dismissRelatedItem(db, { id: "owner-1" }, item.id);
    const afterDismiss = getRelatedWatchForSubject(
      db,
      { id: "owner-1" },
      { subjectKind: "topic", subjectId: topic.id },
    );
    expect(afterDismiss.items.some((x) => x.id === item.id)).toBe(false);
    const historySharee = listRelatedRuns(db, { id: "sharee-1" }, watch.id);
    expect(historySharee.length).toBeGreaterThan(0);
  });
});

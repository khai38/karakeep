import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { eq } from "drizzle-orm";

vi.mock("node:dns/promises", () => ({
  default: {
    lookup: vi.fn(async (host: string) =>
      host === "evil.example"
        ? [{ address: "10.0.0.5", family: 4 }]
        : [{ address: "93.184.216.34", family: 4 }],
    ),
  },
}));

import { getInMemoryDB } from "@karakeep/db/drizzle";
import { schema } from "@karakeep/db";

import {
  ANALYTICS_EVENTS,
  sanitizeAnalyticsProps,
} from "../analyticsAllowlist";
import { trackEvent } from "../audit";
import {
  BudgetExhaustedError,
  UnknownModelPriceError,
  assertKnownModelPriceSync,
  modelCostSync,
  resolveModelPriceSync,
  UNKNOWN_MODEL_FALLBACK_PRICE,
  recordUsageSync,
} from "../budget";
import { isDomainBlocked } from "../documents";
import { fetchApifySocial } from "../sources";
import { callLlmJson } from "../llm";
import {
  createAnnotation,
  createSavedSource,
  getSavedSource,
  listSavedSources,
  readSnapshot,
} from "../library";
import {
  BlockedUrlError,
  assertPublicUrl,
  resolvePublicUrl,
  safeFetchText,
} from "../net";
import {
  createNotification,
  listNotifications,
  markNotificationRead,
  unreadCount,
} from "../notifications";
import { searchTopicScanner } from "../search";
import { BUDGET_KEY, setSetting } from "../settings";
import { ensureSnapshotSync } from "../snapshots";
import * as topicService from "../topics";

function freshDb() {
  const db = getInMemoryDB(true);
  db.insert(schema.users)
    .values({
      id: "admin-1",
      name: "Admin",
      email: "admin@example.com",
      role: "admin",
    })
    .run();
  db.insert(schema.users)
    .values({
      id: "owner-1",
      name: "Owner",
      email: "owner@example.com",
      role: "user",
    })
    .run();
  db.insert(schema.users)
    .values({
      id: "sharee-1",
      name: "Sharee",
      email: "sharee@example.com",
      role: "user",
    })
    .run();
  db.insert(schema.users)
    .values({
      id: "other-1",
      name: "Other",
      email: "other@example.com",
      role: "user",
    })
    .run();
  return db;
}

describe("analytics allowlist", () => {
  it("drops unknown events and strips PII props", () => {
    const db = freshDb();
    trackEvent(db, "llm_spend", { cost: 1 }, "owner-1");
    trackEvent(
      db,
      "topic_created",
      {
        mode: "once",
        email: "owner@example.com",
        raw_input: "secret pasted content",
        route: "x".repeat(500),
      },
      "owner-1",
    );
    const rows = db.select().from(schema.tsAnalyticsEvents).all();
    expect(rows.length).toBe(1);
    expect(rows[0].event).toBe("topic_created");
    expect(rows[0].props).toEqual({ mode: "once", route: "x".repeat(200) });
    expect(
      sanitizeAnalyticsProps({
        kind: "note",
        url: "https://x.test/?token=1",
        result_count: 3,
      }),
    ).toEqual({
      kind: "note",
      result_count: 3,
    });
    expect(ANALYTICS_EVENTS.has("topic_created")).toBe(true);
    expect(ANALYTICS_EVENTS.has("llm_spend")).toBe(false);
  });
});

describe("budget enforcement on paid paths", () => {
  beforeEach(() => {
    vi.unstubAllEnvs();
  });
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("re-checks the cap before every LLM retry attempt", async () => {
    const db = freshDb();
    await setSetting(db, BUDGET_KEY, 0.05);
    db.insert(schema.tsModelPrices)
      .values({ model: "expensive", inputUsdPer1m: 1, outputUsdPer1m: 100 })
      .run();
    const fetchImpl = vi.fn(
      async () =>
        new Response(
          JSON.stringify({
            choices: [
              {
                message: { content: "not json at all" },
                finish_reason: "stop",
              },
            ],
            usage: { prompt_tokens: 1000, completion_tokens: 1000 },
            model: "expensive",
          }),
          { status: 200, headers: { "content-type": "application/json" } },
        ),
    );
    await expect(
      callLlmJson(db, "map", "system", "user", {
        deps: {
          endpoint: "http://llm.test/v1/chat/completions",
          model: "expensive",
          fetchImpl: fetchImpl as unknown as typeof fetch,
        },
      }),
    ).rejects.toBeInstanceOf(BudgetExhaustedError);
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    const usage = db.select().from(schema.tsUsage).all();
    expect(usage.length).toBe(1);
    expect(usage[0].costUsd).toBeCloseTo(0.101, 6);
    const alerts = db
      .select()
      .from(schema.tsNotifications)
      .all()
      .filter((n) => n.kind === "budget_alert");
    expect(
      alerts.some(
        (a) =>
          a.payload && (a.payload as { level?: string }).level === "exceeded",
      ),
    ).toBe(true);
  });

  it("blocks preview before any LLM call when budget is exhausted", async () => {
    const db = freshDb();
    await setSetting(db, BUDGET_KEY, 0);
    recordUsageSync(db, {
      kind: "llm",
      provider: "test",
      step: "scan",
      costUsd: 0.01,
    });
    const fetchImpl = vi.fn();
    await expect(
      topicService.previewTopic(
        db,
        "Giá vàng SJC hôm nay",
        { userId: "owner-1" },
        {
          llmDeps: {
            endpoint: "http://llm.test/v1/chat/completions",
            model: "m",
            fetchImpl: fetchImpl as unknown as typeof fetch,
          },
        },
      ),
    ).rejects.toBeInstanceOf(BudgetExhaustedError);
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it("bills cached input tokens at their cached rate and falls back to input rate", () => {
    const db = freshDb();
    db.insert(schema.tsModelPrices)
      .values({
        model: "cached-model",
        inputUsdPer1m: 10,
        outputUsdPer1m: 20,
        cachedInputUsdPer1m: 1,
      })
      .run();
    expect(
      modelCostSync(db, "cached-model", 1_000_000, 0, 1_000_000),
    ).toBeCloseTo(1, 6);
    expect(
      modelCostSync(db, "cached-model", 1_000_000, 100_000, 250_000),
    ).toBeCloseTo(9.75, 6);
    db.insert(schema.tsModelPrices)
      .values({
        model: "no-cached-price",
        inputUsdPer1m: 10,
        outputUsdPer1m: 20,
      })
      .run();
    expect(
      modelCostSync(db, "no-cached-price", 1_000_000, 0, 1_000_000),
    ).toBeCloseTo(10, 6);
  });

  it("rejects unknown models before calling the provider and resolves aliases", async () => {
    const db = freshDb();
    expect(() =>
      assertKnownModelPriceSync(db, "totally-unknown-model"),
    ).toThrow(UnknownModelPriceError);
    expect(() =>
      assertKnownModelPriceSync(db, "deepseek-v4.1-flash-1214"),
    ).not.toThrow();
    expect(
      resolveModelPriceSync(db, "DEEPSEEK-AI/deepseek-v4.1-flash-1214").known,
    ).toBe(true);
    const fetchImpl = vi.fn();
    await expect(
      callLlmJson(db, "map", "system", "user", {
        deps: {
          endpoint: "http://llm.test/v1/chat/completions",
          model: "totally-unknown-model",
          fetchImpl: fetchImpl as unknown as typeof fetch,
        },
      }),
    ).rejects.toBeInstanceOf(UnknownModelPriceError);
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it("falls back to built-in V5 model prices when no admin row exists", () => {
    const db = freshDb();
    const cost = modelCostSync(
      db,
      "deepseek-ai/deepseek-v4.1-flash-1214",
      1_000_000,
      1_000_000,
    );
    expect(cost).toBeCloseTo(0.45, 6);
    expect(modelCostSync(db, "unknown-model", 1_000_000, 1_000_000)).toBe(
      UNKNOWN_MODEL_FALLBACK_PRICE.inputUsdPer1m +
        UNKNOWN_MODEL_FALLBACK_PRICE.outputUsdPer1m,
    );
    db.insert(schema.tsModelPrices)
      .values({
        model: "deepseek-ai/deepseek-v4.1-flash-1214",
        inputUsdPer1m: 1,
        outputUsdPer1m: 2,
      })
      .run();
    expect(
      modelCostSync(
        db,
        "deepseek-ai/deepseek-v4.1-flash-1214",
        1_000_000,
        1_000_000,
      ),
    ).toBeCloseTo(3, 6);
  });

  it("gates paid Apify runs on the budget and keeps the token out of URLs", async () => {
    const db = freshDb();
    vi.stubEnv("APIFY_ACTOR_ID", "apify~facebook-posts-scraper");
    await setSetting(db, BUDGET_KEY, 0);
    recordUsageSync(db, {
      kind: "llm",
      provider: "test",
      step: "scan",
      costUsd: 0.01,
    });
    const blockedFetch = vi.fn();
    const blocked = await fetchApifySocial(db, ["vi:giá vàng"], {
      apifyToken: "secret-token",
      fetchImpl: blockedFetch as unknown as typeof fetch,
    });
    expect(blocked.budgetBlocked).toBe(true);
    expect(blocked.units).toBe(0);
    expect(blockedFetch).not.toHaveBeenCalled();

    await setSetting(db, BUDGET_KEY, 10);
    const okFetch = vi.fn(
      async () =>
        new Response(JSON.stringify([]), {
          status: 200,
          headers: { "content-type": "application/json" },
        }),
    );
    const outcome = await fetchApifySocial(
      db,
      ["vi:giá vàng", "en:gold price"],
      {
        apifyToken: "secret-token",
        fetchImpl: okFetch as unknown as typeof fetch,
      },
    );
    expect(outcome.units).toBe(2);
    expect(okFetch).toHaveBeenCalledTimes(2);
    for (const [url, init] of okFetch.mock.calls as unknown as [
      string,
      RequestInit,
    ][]) {
      expect(url).not.toContain("secret-token");
      expect(url).not.toContain("token=");
      expect((init.headers as Record<string, string>).authorization).toBe(
        "Bearer secret-token",
      );
    }
  });
});

describe("SSRF and blocklist protections", () => {
  it("rejects private, loopback and metadata destinations", async () => {
    for (const url of [
      "http://127.0.0.1/",
      "http://localhost/",
      "http://[::1]/",
      "http://10.0.0.1/",
      "http://172.16.5.4/",
      "http://192.168.1.10/",
      "http://169.254.169.254/latest/meta-data",
      "http://metadata.google.internal/",
      "http://100.64.0.1/",
      "ftp://example.com/file",
      "file:///etc/passwd",
    ]) {
      await expect(assertPublicUrl(url)).rejects.toBeInstanceOf(
        BlockedUrlError,
      );
    }
    await expect(
      assertPublicUrl("https://public.example/a"),
    ).resolves.toBeInstanceOf(URL);
    await expect(
      assertPublicUrl("https://evil.example/a"),
    ).rejects.toBeInstanceOf(BlockedUrlError);
  });

  it("validates every redirect hop and refuses blocked hosts before fetching", async () => {
    const redirectFetch = vi.fn(
      async () =>
        new Response(null, {
          status: 302,
          headers: { location: "http://127.0.0.1/secret" },
        }),
    );
    await expect(
      safeFetchText("https://public.example/start", {
        fetchImpl: redirectFetch as unknown as typeof fetch,
      }),
    ).rejects.toBeInstanceOf(BlockedUrlError);
    expect(redirectFetch).toHaveBeenCalledTimes(1);

    const blockedFetch = vi.fn(
      async () =>
        new Response(null, {
          status: 302,
          headers: { location: "https://blocked.example/next" },
        }),
    );
    await expect(
      safeFetchText("https://public.example/start", {
        fetchImpl: blockedFetch as unknown as typeof fetch,
        isBlockedHost: (host) => host === "blocked.example",
      }),
    ).rejects.toBeInstanceOf(BlockedUrlError);
    expect(blockedFetch).toHaveBeenCalledTimes(1);

    const directBlocked = vi.fn();
    await expect(
      safeFetchText("https://blocked.example/start", {
        fetchImpl: directBlocked as unknown as typeof fetch,
        isBlockedHost: (host) => host === "blocked.example",
      }),
    ).rejects.toBeInstanceOf(BlockedUrlError);
    expect(directBlocked).not.toHaveBeenCalled();
  });

  it("pins fetch connections to the validated DNS answer and rejects rebinding", async () => {
    let lookupCalls = 0;
    const lookup = vi.fn(async () => {
      lookupCalls++;
      return lookupCalls === 1
        ? [{ address: "93.184.216.34", family: 4 }]
        : [{ address: "127.0.0.1", family: 4 }];
    });
    let capturedInit: RequestInit | undefined;
    const fetchImpl = vi.fn(
      async (_url: string | URL | Request, init?: RequestInit) => {
        capturedInit = init;
        return new Response("<html><body>ok</body></html>", {
          status: 200,
          headers: { "content-type": "text/html" },
        });
      },
    );
    const res = await safeFetchText("https://rebind.example/page", {
      fetchImpl: fetchImpl as unknown as typeof fetch,
      lookup,
    });
    expect(res.status).toBe(200);
    expect(lookup).toHaveBeenCalledTimes(1);
    expect(capturedInit?.dispatcher).toBeDefined();

    await expect(
      resolvePublicUrl("https://mixed.example/", {
        lookup: async () => [
          { address: "93.184.216.34", family: 4 },
          { address: "10.0.0.1", family: 4 },
        ],
      }),
    ).rejects.toBeInstanceOf(BlockedUrlError);
  });

  it("re-resolves and blocks a redirect that rebinds to a private address", async () => {
    let lookupCalls = 0;
    const lookup = vi.fn(async () => {
      lookupCalls++;
      return lookupCalls === 1
        ? [{ address: "93.184.216.34", family: 4 }]
        : [{ address: "10.0.0.5", family: 4 }];
    });
    const redirectFetch = vi.fn(
      async () =>
        new Response(null, {
          status: 302,
          headers: { location: "https://internal.example/secret" },
        }),
    );
    await expect(
      safeFetchText("https://public.example/start", {
        fetchImpl: redirectFetch as unknown as typeof fetch,
        lookup,
      }),
    ).rejects.toBeInstanceOf(BlockedUrlError);
    expect(lookup).toHaveBeenCalledTimes(2);
    expect(redirectFetch).toHaveBeenCalledTimes(1);
  });

  it("blocks expanded private IPv4 and IPv6 ranges", async () => {
    for (const url of [
      "http://198.18.0.1/",
      "http://192.0.2.1/",
      "http://198.51.100.1/",
      "http://203.0.113.1/",
      "http://192.88.99.1/",
      "http://[fec0::1]/",
      "http://[2001:db8::1]/",
      "http://[64:ff9b::10.0.0.1]/",
      "http://[ff02::1]/",
      "http://[::ffff:127.0.0.1]/",
      "http://[::ffff:7f00:1]/",
    ]) {
      await expect(assertPublicUrl(url)).rejects.toBeInstanceOf(
        BlockedUrlError,
      );
    }
  });

  it("matches blocklisted domains and subdomains only", () => {
    const db = freshDb();
    db.insert(schema.tsDomainBlocks).values({ domain: "blocked.vn" }).run();
    expect(isDomainBlocked(db, "blocked.vn")).toBe(true);
    expect(isDomainBlocked(db, "www.blocked.vn")).toBe(true);
    expect(isDomainBlocked(db, "news.blocked.vn")).toBe(true);
    expect(isDomainBlocked(db, "notblocked.vn")).toBe(false);
  });
});

describe("ACL, notifications and concealment", () => {
  it("only lets a notification owner mark or see it", () => {
    const db = freshDb();
    const id = createNotification(db, {
      userId: "owner-1",
      kind: "scan_done",
      payload: { status: "done" },
      dedupeKey: "scan:1",
    });
    expect(id).not.toBeNull();
    expect(listNotifications(db, "other-1").length).toBe(0);
    expect(unreadCount(db, "other-1")).toBe(0);
    expect(markNotificationRead(db, "other-1", id ?? 0)).toBe(false);
    expect(listNotifications(db, "owner-1")[0]?.readAt).toBeNull();
    expect(markNotificationRead(db, "owner-1", id ?? 0)).toBe(true);
    expect(unreadCount(db, "owner-1")).toBe(0);
  });

  it("keeps share lists free of emails and scoped to visible topics", async () => {
    const db = freshDb();
    const topic = await topicService.createTopic(
      db,
      { id: "owner-1" },
      {
        raw_input: "Theo dõi vàng",
        brief: {
          title: "Giá vàng",
          summary: "Vàng",
          entities: [],
          queries: ["vi:giá vàng"],
          exclude_terms: [],
        },
      },
    );
    topicService.setShares(db, { id: "owner-1" }, topic.id, ["sharee-1"]);
    const shares = topicService.listShares(db, topic.id);
    expect(shares.length).toBe(1);
    expect(Object.keys(shares[0]).sort()).toEqual(["name", "userId"]);
    expect("email" in shares[0]).toBe(false);
  });

  it("enforces V5 saved-source visibility, annotation ownership and snapshot bounds", async () => {
    const db = freshDb();
    const topic = await topicService.createTopic(
      db,
      { id: "owner-1" },
      {
        raw_input: "Theo dõi vàng",
        brief: {
          title: "Giá vàng",
          summary: "Vàng",
          entities: [],
          queries: ["vi:giá vàng"],
          exclude_terms: [],
        },
      },
    );
    const now = new Date();
    const doc = db
      .insert(schema.tsDocuments)
      .values({
        canonicalUrl: "https://news.example.com/gold",
        url: "https://news.example.com/gold",
        source: "google_news",
        domain: "news.example.com",
        title: "Giá vàng SJC",
        text: "Giá vàng SJC hôm nay tăng mạnh trên thị trường trong nước.",
        contentHash: "hash-gold",
        fetchedAt: now,
        searchNorm: "gia vang sjc",
        createdAt: now,
      })
      .returning()
      .get();
    const snap = ensureSnapshotSync(db, {
      id: doc.id,
      contentHash: doc.contentHash,
      url: doc.url,
      source: doc.source,
      domain: doc.domain,
      title: doc.title,
      author: null,
      publishedAt: null,
      publishedDateOnly: false,
      text: doc.text,
      fullText: true,
      fetchedAt: now,
    });
    db.insert(schema.tsTopicDocuments)
      .values({
        topicId: topic.id,
        documentId: doc.id,
        refNo: 1,
        firstSeenAt: now,
      })
      .run();
    db.insert(schema.tsScans)
      .values({
        topicId: topic.id,
        trigger: "manual",
        requestedBy: "owner-1",
        status: "done",
        createdAt: now,
        finishedAt: now,
      })
      .run();
    const scan = db.select().from(schema.tsScans).get()!;
    db.insert(schema.tsScanDocuments)
      .values({
        scanId: scan.id,
        documentId: doc.id,
        relevance: 3,
        readFull: true,
        contentHash: doc.contentHash,
        changeKind: "new",
        dateVerified: true,
        snapshotId: snap.id,
      })
      .run();
    const summary = db
      .insert(schema.tsSummaries)
      .values({
        scanId: scan.id,
        format: "key_points",
        content: {
          bullets: [
            {
              text: "Giá vàng SJC tăng [1]",
              refs: [1],
              section: "Tổng quan",
              head: "",
              labels: [],
            },
          ],
        },
        verifyReport: {},
        model: "test",
        searchNorm: "gia vang sjc tang",
        createdAt: now,
      })
      .returning()
      .get();

    const ownerSaved = createSavedSource(
      db,
      { id: "owner-1" },
      { documentId: doc.id, topicId: topic.id, visibility: "private" },
    ).saved;
    expect(() => getSavedSource(db, { id: "other-1" }, ownerSaved.id)).toThrow(
      /Không tìm thấy/,
    );
    expect(() => readSnapshot(db, { id: "other-1" }, snap.id, doc.id)).toThrow(
      /Không tìm thấy/,
    );
    expect(() =>
      readSnapshot(db, { id: "owner-1" }, snap.id, doc.id + 999),
    ).toThrow(/Không tìm thấy/);

    topicService.setShares(db, { id: "owner-1" }, topic.id, ["sharee-1"]);
    const shareeSaved = createSavedSource(
      db,
      { id: "sharee-1" },
      { documentId: doc.id, topicId: topic.id, visibility: "private" },
    ).saved;
    expect(shareeSaved.sharedTopicId).toBe(topic.id);
    expect(
      listSavedSources(db, { id: "owner-1" }).items.map((i) => i.id),
    ).toEqual([ownerSaved.id]);
    expect(
      listSavedSources(db, { id: "sharee-1" }).items.map((i) => i.id),
    ).toEqual([shareeSaved.id]);
    expect(listSavedSources(db, { id: "other-1" }).items).toEqual([]);
    // V5 semantics: a sharee's own row is private to them; topic owner's shared row is readable by sharees.
    expect(() => getSavedSource(db, { id: "owner-1" }, shareeSaved.id)).toThrow(
      /Không tìm thấy/,
    );
    expect(
      readSnapshot(db, { id: "sharee-1" }, snap.id, doc.id).text,
    ).toContain("Giá vàng");
    const sharedRow = db
      .update(schema.tsSavedSources)
      .set({ sharedTopicId: topic.id })
      .where(eq(schema.tsSavedSources.id, ownerSaved.id))
      .returning()
      .get();
    expect(sharedRow.id).toBe(ownerSaved.id);
    const asSharee = getSavedSource(db, { id: "sharee-1" }, ownerSaved.id);
    expect(asSharee.isOwner).toBe(false);
    expect(asSharee.annotations).toEqual([]);

    const note = createAnnotation(
      db,
      { id: "owner-1" },
      {
        savedSourceId: ownerSaved.id,
        documentId: doc.id,
        snapshotId: snap.id,
        kind: "note",
        body: "Ghi chú vàng",
      },
    );
    expect(note.searchNorm).toContain("ghi chu vang");
    expect(() =>
      createAnnotation(
        db,
        { id: "sharee-1" },
        {
          savedSourceId: ownerSaved.id,
          documentId: doc.id,
          snapshotId: snap.id,
          kind: "note",
          body: "x",
        },
      ),
    ).toThrow(/Không tìm thấy/);
    expect(() =>
      createAnnotation(
        db,
        { id: "owner-1" },
        {
          savedSourceId: ownerSaved.id,
          documentId: doc.id,
          snapshotId: snap.id,
          kind: "highlight",
          quote: "x",
          charStart: 0,
          charEnd: 9999,
        },
      ),
    ).toThrow(/không hợp lệ/);
    expect(() =>
      createAnnotation(
        db,
        { id: "owner-1" },
        {
          savedSourceId: ownerSaved.id,
          documentId: doc.id,
          snapshotId: snap.id,
          kind: "highlight",
          quote: "x",
          charStart: 5,
          charEnd: 2,
        },
      ),
    ).toThrow(/không hợp lệ/);
    expect(() =>
      createAnnotation(
        db,
        { id: "owner-1" },
        {
          savedSourceId: ownerSaved.id,
          documentId: doc.id,
          snapshotId: snap.id + 123,
          kind: "note",
          body: "bad",
        },
      ),
    ).toThrow(/Không tìm thấy/);

    // Search visibility: owner sees all types; sharee sees shared topic/summary/doc but never owner's annotation; outsider sees nothing.
    const ownerHits = searchTopicScanner(db, "owner-1", "vàng");
    expect(ownerHits.some((h) => h.type === "topic")).toBe(true);
    expect(ownerHits.some((h) => h.type === "document")).toBe(true);
    expect(
      ownerHits.some((h) => h.type === "summary" && h.id === summary.id),
    ).toBe(true);
    expect(
      ownerHits.some((h) => h.type === "annotation" && h.id === note.id),
    ).toBe(true);
    const shareeHits = searchTopicScanner(db, "sharee-1", "vàng");
    expect(
      shareeHits.some((h) => h.type === "topic" && h.topicId === topic.id),
    ).toBe(true);
    expect(shareeHits.some((h) => h.type === "annotation")).toBe(false);
    expect(searchTopicScanner(db, "other-1", "vàng")).toEqual([]);
  });
});

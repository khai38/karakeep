import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { eq } from "drizzle-orm";

import { schema } from "@karakeep/db";

import { getApiCaller, getTestDB } from "../testUtils";

const ADMIN = {
  id: "ts-admin",
  name: "TS Admin",
  email: "ts-admin@example.com",
  role: "admin" as const,
};
const MEMBER = {
  id: "ts-member",
  name: "TS Member",
  email: "ts-member@example.com",
  role: "user" as const,
};
const OTHER = {
  id: "ts-other",
  name: "TS Other",
  email: "ts-other@example.com",
  role: "user" as const,
};

function setup() {
  const db = getTestDB();
  for (const u of [ADMIN, MEMBER, OTHER]) {
    db.insert(schema.users)
      .values({
        id: u.id,
        name: u.name,
        email: u.email,
        role: u.role,
        emailVerified: true,
      })
      .run();
  }
  const caller = (user: typeof ADMIN | typeof MEMBER | typeof OTHER) =>
    getApiCaller(db, user.id, user.email, user.role);
  return {
    db,
    admin: caller(ADMIN),
    member: caller(MEMBER),
    other: caller(OTHER),
  };
}

describe("topicAdmin router authorization", () => {
  let ctx: ReturnType<typeof setup>;
  beforeEach(() => {
    ctx = setup();
  });
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("rejects non-admins on every admin procedure", async () => {
    for (const proc of [
      "overview",
      "budget",
      "users",
      "modelPrices",
      "sourceConfigs",
      "blocklist",
      "channels",
      "auditLogs",
      "analyticsSummary",
      "health",
      "quotas",
      "llmSettings",
      "sourceHealth",
      "sourcePrices",
    ] as const) {
      await expect(ctx.member.topicAdmin[proc]()).rejects.toMatchObject({
        code: "FORBIDDEN",
      });
    }
    await expect(
      ctx.member.topicAdmin.setBudget({ monthly_budget_usd: 1 }),
    ).rejects.toMatchObject({ code: "FORBIDDEN" });
    await expect(
      ctx.member.topicAdmin.setUserRole({ user_id: OTHER.id, role: "admin" }),
    ).rejects.toMatchObject({ code: "FORBIDDEN" });
    await expect(
      ctx.member.topicAdmin.addBlock({ domain: "evil.example" }),
    ).rejects.toMatchObject({ code: "FORBIDDEN" });
  });

  it("lets admins manage budget and roles but protects the last admin", async () => {
    const overview = await ctx.admin.topicAdmin.overview();
    expect(overview.counts.users).toBe(3);
    const budget = await ctx.admin.topicAdmin.setBudget({
      monthly_budget_usd: 42,
    });
    expect(budget.limit).toBe(42);
    await expect(
      ctx.admin.topicAdmin.setUserRole({ user_id: ADMIN.id, role: "member" }),
    ).rejects.toMatchObject({ code: "BAD_REQUEST" });
    const updated = await ctx.admin.topicAdmin.setUserRole({
      user_id: OTHER.id,
      role: "admin",
    });
    expect(updated.role).toBe("admin");
    expect(
      (await ctx.admin.topicAdmin.auditLogs()).some(
        (l) => l.action === "budget.set",
      ),
    ).toBe(true);
  });

  it("manages quotas, priced LLM model selection, source prices and health", async () => {
    const defaults = await ctx.admin.topicAdmin.quotas();
    expect(defaults.find((q) => q.userId === MEMBER.id)?.manualPerDay).toBe(30);

    await ctx.admin.topicAdmin.setQuota({
      user_id: MEMBER.id,
      max_watched: 5,
      manual_per_day: 7,
      min_frequency_hours: 2,
    });
    const after = (await ctx.admin.topicAdmin.quotas()).find(
      (q) => q.userId === MEMBER.id,
    );
    expect(after).toMatchObject({
      maxWatched: 5,
      manualPerDay: 7,
      minFrequencyHours: 2,
      custom: true,
    });
    await ctx.admin.topicAdmin.deleteQuota({ user_id: MEMBER.id });
    expect(
      (await ctx.admin.topicAdmin.quotas()).find((q) => q.userId === MEMBER.id)
        ?.custom,
    ).toBe(false);

    await expect(
      ctx.admin.topicAdmin.setLlmModel({ model: "unpriced-model-x" }),
    ).rejects.toMatchObject({ code: "BAD_REQUEST" });
    await ctx.admin.topicAdmin.setModelPrice({
      model: "priced-model-x",
      input_usd_per_1m: 1,
      output_usd_per_1m: 2,
      cached_input_usd_per_1m: 0.5,
    });
    await ctx.admin.topicAdmin.setLlmModel({ model: "priced-model-x" });
    const llm = await ctx.admin.topicAdmin.llmSettings();
    expect(llm.model).toBe("priced-model-x");
    expect(llm.priced).toBe(true);

    await ctx.admin.topicAdmin.setSourcePrice({
      source: "apify",
      unit_cost_usd: 0.01,
    });
    await ctx.admin.topicAdmin.deleteSourcePrice({ source: "apify" });
    expect(
      (await ctx.admin.topicAdmin.sourcePrices()).some(
        (p) => p.source === "apify",
      ),
    ).toBe(false);

    const sourceHealth = await ctx.admin.topicAdmin.sourceHealth();
    expect(sourceHealth.map((s) => s.name)).toContain("apify");
    expect(sourceHealth.find((s) => s.name === "apify")?.ready).toBe(false);
    const health = await ctx.admin.topicAdmin.health();
    expect(
      health.checks.find((c) => c.name === "fts:ts_documents_fts")?.ok,
    ).toBe(true);

    const page1 = await ctx.admin.topicAdmin.auditLogs({ limit: 2 });
    expect(page1).toHaveLength(2);
    const page2 = await ctx.admin.topicAdmin.auditLogs({
      limit: 2,
      before_id: page1[1].id,
    });
    expect(page2.every((l) => l.id < page1[1].id)).toBe(true);
    const actions = (await ctx.admin.topicAdmin.auditLogs({ limit: 50 })).map(
      (l) => l.action,
    );
    expect(actions).toEqual(
      expect.arrayContaining([
        "quota.set",
        "quota.reset",
        "settings.llm_model_set",
        "price.source_delete",
      ]),
    );
  });
});

describe("topic router ACL and privacy", () => {
  let ctx: ReturnType<typeof setup>;
  beforeEach(() => {
    ctx = setup();
  });

  it("conceals other users' topics as 404 and refuses sharee mutations", async () => {
    const topic = ctx.db
      .insert(schema.tsTopics)
      .values({
        ownerId: MEMBER.id,
        title: "Giá vàng",
        rawInput: "raw input bí mật",
        brief: { title: "Giá vàng", summary: "Vàng" },
        queries: ["vi:giá vàng"],
        searchNorm: "gia vang",
        createdAt: new Date(),
        updatedAt: new Date(),
      })
      .returning()
      .get();
    await expect(ctx.other.topics.get({ id: topic.id })).rejects.toMatchObject({
      code: "NOT_FOUND",
    });
    await expect(
      ctx.other.topics.update({ id: topic.id, status: "stopped" }),
    ).rejects.toMatchObject({ code: "NOT_FOUND" });
    await expect(
      ctx.other.topics.delete({ id: topic.id }),
    ).rejects.toMatchObject({ code: "NOT_FOUND" });
    await expect(
      ctx.other.topics.export({ id: topic.id, format: "md" }),
    ).rejects.toMatchObject({ code: "NOT_FOUND" });
    await ctx.member.topics.setShares({ id: topic.id, user_ids: [OTHER.id] });
    const shared = await ctx.other.topics.get({ id: topic.id });
    expect(shared.topic.isOwner).toBe(false);
    expect(shared.topic.shared).toBe(true);
    await expect(
      ctx.other.topics.update({ id: topic.id, status: "stopped" }),
    ).rejects.toMatchObject({ code: "FORBIDDEN" });
    await expect(
      ctx.other.topics.delete({ id: topic.id }),
    ).rejects.toMatchObject({ code: "FORBIDDEN" });
    await expect(
      ctx.other.topics.setShares({ id: topic.id, user_ids: [] }),
    ).rejects.toMatchObject({ code: "FORBIDDEN" });
    await expect(ctx.other.topics.scan({ id: topic.id })).rejects.toMatchObject(
      { code: "FORBIDDEN" },
    );
    const shares = await ctx.member.topics.shares({ id: topic.id });
    expect(shares.map((s) => s.name)).toEqual([OTHER.name]);
    expect("email" in shares[0]).toBe(false);
  });

  it("allows sharees to read existing formats but blocks generating new ones", async () => {
    const topic = ctx.db
      .insert(schema.tsTopics)
      .values({
        ownerId: MEMBER.id,
        title: "Giá vàng",
        rawInput: "raw",
        brief: { title: "Giá vàng", summary: "Vàng" },
        queries: ["vi:giá vàng"],
        searchNorm: "gia vang",
        createdAt: new Date(),
        updatedAt: new Date(),
      })
      .returning()
      .get();
    await ctx.member.topics.setShares({ id: topic.id, user_ids: [OTHER.id] });
    const scan = ctx.db
      .insert(schema.tsScans)
      .values({
        topicId: topic.id,
        trigger: "manual",
        requestedBy: MEMBER.id,
        status: "done",
        createdAt: new Date(),
        finishedAt: new Date(),
      })
      .returning()
      .get();
    ctx.db
      .insert(schema.tsSummaries)
      .values({
        scanId: scan.id,
        format: "timeline",
        content: { bullets: [] },
        model: "test",
      })
      .run();
    const existing = await ctx.other.topics.format({
      scan_id: scan.id,
      format: "timeline",
    });
    expect(existing.status).toBe("done");
    await expect(
      ctx.other.topics.format({ scan_id: scan.id, format: "article" }),
    ).rejects.toMatchObject({ code: "FORBIDDEN" });
    await expect(
      ctx.other.topics.scanHistory({ id: topic.id }),
    ).resolves.toHaveProperty("scans");
    await expect(
      ctx.other.topics.scanResult({ scan_id: scan.id }),
    ).resolves.toHaveProperty("documents");
    await expect(
      ctx.other.topics.scanHistory({ id: topic.id + 999 }),
    ).rejects.toMatchObject({ code: "NOT_FOUND" });
  });

  it("returns shareable users without self or email", async () => {
    const users = await ctx.member.topics.shareableUsers();
    expect(users.some((u) => u.id === MEMBER.id)).toBe(false);
    expect(users.map((u) => u.id).sort()).toEqual([ADMIN.id, OTHER.id].sort());
    expect(users.every((u) => !("email" in u))).toBe(true);
  });

  it("maps exhausted budget to HTTP 429 on preview/scan/format paths", async () => {
    const topic = ctx.db
      .insert(schema.tsTopics)
      .values({
        ownerId: MEMBER.id,
        title: "Giá vàng",
        rawInput: "raw",
        brief: { title: "Giá vàng", summary: "Vàng" },
        queries: ["vi:giá vàng"],
        searchNorm: "gia vang",
        createdAt: new Date(),
        updatedAt: new Date(),
      })
      .returning()
      .get();
    ctx.db
      .insert(schema.tsAppSettings)
      .values({ key: "monthly_budget_usd", value: 0, updatedAt: new Date() })
      .run();
    ctx.db
      .insert(schema.tsUsage)
      .values({
        kind: "llm",
        provider: "test",
        step: "scan",
        costUsd: 0.01,
        createdAt: new Date(),
      })
      .run();
    await expect(
      ctx.member.topics.preview({ raw_input: "Giá vàng" }),
    ).rejects.toMatchObject({
      code: "TOO_MANY_REQUESTS",
      message: expect.stringContaining("Ngân sách tháng"),
    });
    await expect(
      ctx.member.topics.scan({ id: topic.id }),
    ).rejects.toMatchObject({ code: "TOO_MANY_REQUESTS" });
    ctx.db
      .insert(schema.tsScans)
      .values({
        topicId: topic.id,
        trigger: "manual",
        requestedBy: MEMBER.id,
        status: "done",
        createdAt: new Date(),
        finishedAt: new Date(),
      })
      .run();
    const scan = ctx.db
      .select()
      .from(schema.tsScans)
      .where(eq(schema.tsScans.topicId, topic.id))
      .get()!;
    await expect(
      ctx.member.topics.format({ scan_id: scan.id, format: "timeline" }),
    ).rejects.toMatchObject({ code: "TOO_MANY_REQUESTS" });
    expect(ctx.db.select().from(schema.tsScans).all().length).toBe(1);
  });
});

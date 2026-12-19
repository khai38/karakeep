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

import { beforeEach, describe, expect, it } from "vitest";
import { and, eq } from "drizzle-orm";

import { schema } from "@karakeep/db";

import { getApiCaller, getTestDB } from "../testUtils";

const OWNER = {
  id: "rel-owner",
  name: "Rel Owner",
  email: "rel-owner@example.com",
  role: "user" as const,
};
const SHAREE = {
  id: "rel-sharee",
  name: "Rel Sharee",
  email: "rel-sharee@example.com",
  role: "user" as const,
};
const OTHER = {
  id: "rel-other",
  name: "Rel Other",
  email: "rel-other@example.com",
  role: "user" as const,
};

function setup() {
  const db = getTestDB();
  for (const u of [OWNER, SHAREE, OTHER]) {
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
  const caller = (user: typeof OWNER | typeof SHAREE | typeof OTHER) =>
    getApiCaller(db, user.id, user.email, user.role);
  const topic = db
    .insert(schema.tsTopics)
    .values({
      ownerId: OWNER.id,
      title: "Giá vàng",
      rawInput: "raw bí mật",
      brief: { title: "Giá vàng", summary: "Vàng" },
      queries: ["vi:giá vàng"],
      searchNorm: "gia vang",
      createdAt: new Date(),
      updatedAt: new Date(),
    })
    .returning()
    .get();
  db.insert(schema.tsTopicShares)
    .values({ topicId: topic.id, userId: SHAREE.id })
    .run();
  const doc = db
    .insert(schema.tsDocuments)
    .values({
      canonicalUrl: "https://news.example.com/related",
      url: "https://news.example.com/related",
      source: "google_news",
      domain: "news.example.com",
      title: "Tin liên quan",
      text: "Nội dung bài viết liên quan giá vàng.",
      contentHash: "hash-rel-1",
      searchNorm: "tin lien quan",
    })
    .returning()
    .get();
  const snap = db
    .insert(schema.tsDocumentSnapshots)
    .values({
      documentId: doc.id,
      version: 1,
      contentHash: doc.contentHash,
      url: doc.url,
      source: doc.source,
      domain: doc.domain,
      title: doc.title,
      text: doc.text,
      fetchedAt: new Date(),
    })
    .returning()
    .get();
  const watch = db
    .insert(schema.tsRelatedWatches)
    .values({
      ownerId: OWNER.id,
      subjectKind: "topic",
      subjectId: String(topic.id),
      topicId: topic.id,
      enabled: true,
      frequencyHours: 24,
    })
    .returning()
    .get();
  const run = db
    .insert(schema.tsRelatedRuns)
    .values({
      watchId: watch.id,
      trigger: "manual",
      requestedBy: OWNER.id,
      status: "failed",
      error: "lỗi nội bộ bí mật",
      createdAt: new Date(),
    })
    .returning()
    .get();
  const item = db
    .insert(schema.tsRelatedItems)
    .values({
      watchId: watch.id,
      runId: run.id,
      documentId: doc.id,
      snapshotId: snap.id,
      canonicalUrl: doc.canonicalUrl,
      title: doc.title,
      domain: doc.domain,
      source: doc.source,
      contentHash: doc.contentHash,
      refNo: 1,
      reason: "Bài viết liên quan trực tiếp tới giá vàng.",
      status: "new",
    })
    .returning()
    .get();
  return {
    db,
    topic,
    doc,
    snap,
    watch,
    run,
    item,
    owner: caller(OWNER),
    sharee: caller(SHAREE),
    other: caller(OTHER),
  };
}

describe("related router ACL and validation", () => {
  let ctx: ReturnType<typeof setup>;
  beforeEach(() => {
    ctx = setup();
  });

  it("conceals watch from outsiders and gives sharees read-only access", async () => {
    await expect(
      ctx.other.related.get({
        subject_kind: "topic",
        subject_id: ctx.topic.id,
      }),
    ).rejects.toMatchObject({ code: "NOT_FOUND" });
    const view = await ctx.sharee.related.get({
      subject_kind: "topic",
      subject_id: ctx.topic.id,
    });
    expect(view.watch?.id).toBe(ctx.watch.id);
    expect(view.canWrite).toBe(false);
    expect(view.latestRun?.error).toBeNull();
    expect(view.items[0].id).toBe(ctx.item.id);
    expect(JSON.stringify(view)).not.toContain("raw bí mật");
    const ownerView = await ctx.owner.related.get({
      subject_kind: "topic",
      subject_id: String(ctx.topic.id),
    });
    expect(ownerView.canWrite).toBe(true);
    expect(ownerView.latestRun?.error).toBe("lỗi nội bộ bí mật");
    await expect(
      ctx.sharee.related.upsertWatch({
        subject_kind: "topic",
        subject_id: ctx.topic.id,
        enabled: false,
      }),
    ).rejects.toMatchObject({ code: "FORBIDDEN" });
    await expect(
      ctx.sharee.related.dismissItem({ item_id: ctx.item.id }),
    ).rejects.toMatchObject({ code: "FORBIDDEN" });
    await expect(
      ctx.other.related.history({ watch_id: ctx.watch.id }),
    ).rejects.toMatchObject({ code: "NOT_FOUND" });
    const shareeHistory = await ctx.sharee.related.history({
      watch_id: ctx.watch.id,
    });
    expect(shareeHistory[0].error).toBeNull();
    const ownerHistory = await ctx.owner.related.history({
      watch_id: ctx.watch.id,
    });
    expect(ownerHistory[0].error).toBe("lỗi nội bộ bí mật");
  });

  it("lets the owner toggle frequency/lookback and audits the change", async () => {
    const updated = await ctx.owner.related.upsertWatch({
      subject_kind: "topic",
      subject_id: ctx.topic.id,
      enabled: false,
      frequency_hours: 72,
      lookback_days: 30,
    });
    expect(updated.enabled).toBe(false);
    expect(updated.frequencyHours).toBe(72);
    expect(updated.lookbackDays).toBe(30);
    expect(updated.nextRunAt).toBeNull();
    const logs = ctx.db
      .select()
      .from(schema.tsAuditLogs)
      .where(
        and(
          eq(schema.tsAuditLogs.action, "related.watch_update"),
          eq(schema.tsAuditLogs.actorUserId, OWNER.id),
        ),
      )
      .all();
    expect(logs.length).toBe(1);
    await expect(
      ctx.owner.related.upsertWatch({
        subject_kind: "topic",
        subject_id: ctx.topic.id,
        frequency_hours: 12 as 6,
      }),
    ).rejects.toMatchObject({ code: "BAD_REQUEST" });
  });

  it("maps budget exhaustion to 429 on runNow and validates manual run ownership", async () => {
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
      ctx.owner.related.runNow({ watch_id: ctx.watch.id }),
    ).rejects.toMatchObject({
      code: "TOO_MANY_REQUESTS",
      message: expect.stringContaining("Ngân sách tháng"),
    });
    await expect(
      ctx.sharee.related.runNow({ watch_id: ctx.watch.id }),
    ).rejects.toMatchObject({ code: "FORBIDDEN" });
    await expect(
      ctx.other.related.runNow({ watch_id: ctx.watch.id }),
    ).rejects.toMatchObject({ code: "NOT_FOUND" });
  });

  it("saves related items with default community visibility and pins snapshot", async () => {
    await expect(
      ctx.other.related.saveItem({ item_id: ctx.item.id }),
    ).rejects.toMatchObject({ code: "NOT_FOUND" });
    const saved = await ctx.owner.related.saveItem({ item_id: ctx.item.id });
    expect(saved.created).toBe(true);
    expect(saved.saved.origin).toBe("related");
    expect(saved.saved.originId).toBe(ctx.item.id);
    expect(saved.saved.snapshotId).toBe(ctx.snap.id);
    expect(saved.saved.visibility).toBe("community");
    const shareeSaved = await ctx.sharee.related.saveItem({
      item_id: ctx.item.id,
      visibility: "private",
    });
    expect(shareeSaved.created).toBe(true);
    expect(shareeSaved.saved.visibility).toBe("private");
    expect(shareeSaved.saved.sharedTopicId).toBe(ctx.topic.id);
    const itemRow = ctx.db
      .select()
      .from(schema.tsRelatedItems)
      .where(eq(schema.tsRelatedItems.id, ctx.item.id))
      .get()!;
    expect(itemRow.status).toBe("saved");
    expect(itemRow.savedSourceId).toBe(saved.saved.id);
    const dismissed = await ctx.owner.related.dismissItem({
      item_id: ctx.item.id,
    });
    expect(dismissed.ok).toBe(true);
    const view = await ctx.owner.related.get({
      subject_kind: "topic",
      subject_id: ctx.topic.id,
    });
    expect(view.items.length).toBe(0);
    const logs = ctx.db.select().from(schema.tsAuditLogs).all();
    expect(logs.some((l) => l.action === "related.item_dismiss")).toBe(true);
  });
});

import { beforeEach, describe, expect, it } from "vitest";

import { getInMemoryDB } from "@karakeep/db/drizzle";
import { schema } from "@karakeep/db";
import { eq } from "drizzle-orm";

import {
  BUDGET_EXHAUSTED,
  BudgetExhaustedError,
  budgetStatusSync,
  recordUsageSync,
  requireBudgetSync,
} from "../budget";
import { ensureSnapshotSync } from "../snapshots";
import { ALERT_STATE_KEY, BUDGET_KEY, monthKey, setSetting } from "../settings";
import {
  canonicalUrl,
  normalizeVi,
  searchNorm,
  unsupportedNumbers,
} from "../text";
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
      id: "member-1",
      name: "Member",
      email: "member@example.com",
      role: "user",
    })
    .run();
  return db;
}

describe("text utilities", () => {
  it("normalizes Vietnamese old-style tones and search diacritics", () => {
    expect(normalizeVi("hoà bình  thuỷ lợi")).toBe("hòa bình thủy lợi");
    expect(searchNorm("Giá Vàng SJC Đà Nẵng")).toBe("gia vang sjc da nang");
    expect(searchNorm("Đổi mới")).toBe("doi moi");
  });

  it("canonicalizes URLs consistently", () => {
    expect(
      canonicalUrl("HTTPS://www.Example.com/a/?utm_source=x&b=2&a=1#frag"),
    ).toBe("https://example.com/a?a=1&b=2");
    expect(canonicalUrl("https://example.com/")).toBe("https://example.com");
  });

  it("detects unsupported numbers but allows published date parts and citations", () => {
    expect(
      unsupportedNumbers("Giá tăng 2,1 triệu đồng [1]", [
        "Giá tăng 2,1 triệu đồng so với tháng trước",
      ]),
    ).toEqual([]);
    expect(
      unsupportedNumbers("Giá tăng 5%", ["Giá tăng 2,1 triệu đồng"]),
    ).toEqual(["5"]);
    expect(
      unsupportedNumbers("Ngày 16/12/2026 có tin", ["Công bố ngày 16/12/2026"]),
    ).toEqual([]);
  });
});

describe("budget", () => {
  it("enforces monthly cap, records alert once and escalates", async () => {
    const db = freshDb();
    await setSetting(db, BUDGET_KEY, 10);
    expect(budgetStatusSync(db).level).toBe("ok");
    recordUsageSync(db, {
      kind: "llm",
      provider: "test",
      step: "scan",
      costUsd: 7.2,
    });
    expect(budgetStatusSync(db).level).toBe("warn70");
    const state = db
      .select()
      .from(schema.tsAppSettings)
      .where(eq(schema.tsAppSettings.key, ALERT_STATE_KEY))
      .get();
    expect(((state?.value ?? {}) as { level?: string }).level).toBe("warn70");
    recordUsageSync(db, {
      kind: "llm",
      provider: "test",
      step: "scan",
      costUsd: 2.0,
    });
    const alerts70 = db
      .select()
      .from(schema.tsNotifications)
      .all()
      .filter((n) => n.kind === "budget_alert");
    expect(alerts70.length).toBeGreaterThanOrEqual(2);
    recordUsageSync(db, {
      kind: "llm",
      provider: "test",
      step: "scan",
      costUsd: 0.8,
    });
    expect(budgetStatusSync(db).exceeded).toBe(true);
    expect(() => requireBudgetSync(db, "scan")).toThrowError(
      BudgetExhaustedError,
    );
    try {
      requireBudgetSync(db, "scan");
    } catch (err) {
      expect((err as Error).message).toBe(BUDGET_EXHAUSTED);
    }
    const alerts = db
      .select()
      .from(schema.tsNotifications)
      .all()
      .filter((n) => n.kind === "budget_alert");
    const keys = new Set(alerts.map((a) => a.dedupeKey));
    const month = monthKey(new Date());
    expect(keys.has(`budget:${month}:warn70`)).toBe(true);
    expect(keys.has(`budget:${month}:exceeded`)).toBe(true);
    expect(alerts.length).toBe(3); // warn70, warn90, exceeded
  });

  it("returns none when no budget is configured", () => {
    const db = freshDb();
    expect(budgetStatusSync(db).level).toBe("none");
    expect(() => requireBudgetSync(db)).not.toThrow();
  });
});

describe("immutable snapshots and audit", () => {
  it("creates versioned snapshots and blocks UPDATE/DELETE via triggers", () => {
    const db = freshDb();
    const now = new Date();
    const doc = db
      .insert(schema.tsDocuments)
      .values({
        canonicalUrl: "https://example.com/a",
        url: "https://example.com/a",
        source: "google_news",
        domain: "example.com",
        title: "A",
        text: "noi dung",
        contentHash: "hash1",
        fetchedAt: now,
        searchNorm: "a noi dung",
      })
      .returning()
      .get();
    const s1 = ensureSnapshotSync(db, {
      id: doc.id,
      contentHash: "hash1",
      url: doc.url,
      source: doc.source,
      domain: doc.domain,
      title: doc.title,
      author: null,
      publishedAt: null,
      publishedDateOnly: false,
      text: doc.text,
      fullText: false,
      fetchedAt: now,
    });
    const s1again = ensureSnapshotSync(db, {
      id: doc.id,
      contentHash: "hash1",
      url: doc.url,
      source: doc.source,
      domain: doc.domain,
      title: doc.title,
      author: null,
      publishedAt: null,
      publishedDateOnly: false,
      text: doc.text,
      fullText: false,
      fetchedAt: now,
    });
    expect(s1again.id).toBe(s1.id);
    const s2 = ensureSnapshotSync(db, {
      id: doc.id,
      contentHash: "hash2",
      url: doc.url,
      source: doc.source,
      domain: doc.domain,
      title: doc.title,
      author: null,
      publishedAt: null,
      publishedDateOnly: false,
      text: "moi",
      fullText: false,
      fetchedAt: now,
    });
    expect(s2.version).toBe(2);
    expect(() =>
      db
        .update(schema.tsDocumentSnapshots)
        .set({ title: "hack" })
        .where(eq(schema.tsDocumentSnapshots.id, s1.id))
        .run(),
    ).toThrow(/immutable/);
    expect(() =>
      db
        .delete(schema.tsDocumentSnapshots)
        .where(eq(schema.tsDocumentSnapshots.id, s1.id))
        .run(),
    ).toThrow(/immutable/);
    db.insert(schema.tsAuditLogs)
      .values({ action: "test", resourceType: "x" })
      .run();
    expect(() =>
      db.update(schema.tsAuditLogs).set({ action: "hack" }).run(),
    ).toThrow(/append-only/);
    expect(() => db.delete(schema.tsAuditLogs).run()).toThrow(/append-only/);
  });
});

describe("topics and quota basics", () => {
  let db: ReturnType<typeof freshDb>;
  beforeEach(() => {
    db = freshDb();
  });

  it("creates a topic with cleaned queries and restricts access to owner/sharee", async () => {
    const topic = await topicService.createTopic(
      db,
      { id: "member-1" },
      {
        raw_input: "Giá vàng hôm nay",
        brief: {
          title: "Giá vàng",
          summary: "Theo dõi giá vàng",
          entities: ["SJC"],
          queries: ["vi: giá vàng SJC", "bad query", "en: gold price"],
          exclude_terms: [],
        },
        time_window: "7d",
        mode: "once",
      },
    );
    expect(topic.queries).toEqual(["vi:giá vàng SJC", "en:gold price"]);
    expect(topicService.topicAccess(db, topic.id, "member-1")?.isOwner).toBe(
      true,
    );
    expect(topicService.topicAccess(db, topic.id, "admin-1")).toBeNull();
    topicService.setShares(db, { id: "member-1" }, topic.id, ["admin-1"]);
    const access = topicService.topicAccess(db, topic.id, "admin-1");
    expect(access?.shared).toBe(true);
    expect(access?.isOwner).toBe(false);
    expect(() =>
      topicService.updateTopic(db, { id: "admin-1" }, topic.id, {
        status: "stopped",
      }),
    ).toThrow(/quyền đọc/);
  });
});

import { describe, expect, it } from "vitest";

import { getInMemoryDB } from "@karakeep/db/drizzle";
import { schema } from "@karakeep/db";
import { eq } from "drizzle-orm";

import {
  createAnnotation,
  createSavedSource,
  exportSavedSource,
  exportTopic,
  searchTopicScanner,
  setSavedVisibility,
} from "..";
import { ensureSnapshotSync } from "../snapshots";
import * as topicService from "../topics";

function freshDb() {
  const db = getInMemoryDB(true);
  for (const [id, role] of [
    ["owner-1", "user"],
    ["sharee-1", "user"],
    ["other-1", "user"],
  ] as const) {
    db.insert(schema.users)
      .values({
        id,
        name: id,
        email: `${id}@example.com`,
        role,
      })
      .run();
  }
  return db;
}

const brief = {
  title: "Giá vàng",
  summary: "Vàng",
  entities: [],
  queries: ["vi:giá vàng"],
  exclude_terms: [],
};

describe("V5 parity hardening", () => {
  it("splits URL plus note, validates watch-only updates and copies archives", async () => {
    expect(
      topicService.splitUrlAndNote(
        "https://example.com/a  ghi chú quan trọng về bài viết",
      ),
    ).toEqual({
      url: "https://example.com/a",
      note: "ghi chú quan trọng về bài viết",
    });
    expect(topicService.splitUrlAndNote("https://example.com/a")).toEqual({
      url: "https://example.com/a",
      note: null,
    });
    expect(topicService.splitUrlAndNote("chỉ là văn bản")).toBeNull();

    const db = freshDb();
    const topic = await topicService.createTopic(
      db,
      { id: "owner-1" },
      { raw_input: "Chủ đề", brief, mode: "once" },
    );
    expect(() =>
      topicService.updateTopic(db, { id: "owner-1" }, topic.id, {
        frequency_hours: 6,
      }),
    ).toThrow(/theo dõi/i);
    expect(() =>
      topicService.updateTopic(db, { id: "owner-1" }, topic.id, {
        watch_days: 7,
      }),
    ).toThrow(/theo dõi/i);

    db.insert(schema.tsInputArchives)
      .values({
        topicId: topic.id,
        position: 0,
        inputUrl: "https://example.com/a ghi chú",
        url: "https://example.com/a",
        platform: "web",
        kind: "url",
        status: "done",
        title: "Bài viết",
        text: "Nội dung lưu trữ",
        attempts: 1,
        archivedAt: new Date(),
      })
      .run();
    topicService.setShares(db, { id: "owner-1" }, topic.id, ["sharee-1"]);
    const copied = topicService.copyTopic(db, { id: "sharee-1" }, topic.id);
    const archives = db
      .select()
      .from(schema.tsInputArchives)
      .where(eq(schema.tsInputArchives.topicId, copied.id))
      .all();
    expect(archives).toHaveLength(1);
    expect(archives[0].url).toBe("https://example.com/a");
    expect(archives[0].inputUrl).toContain("ghi chú");
  });

  it("exports topic and saved source with snapshot, annotation, dd/mm dates and audit", async () => {
    const db = freshDb();
    const topic = await topicService.createTopic(
      db,
      { id: "owner-1" },
      { raw_input: "Theo dõi vàng", brief },
    );
    const now = new Date("2026-12-19T03:04:05Z");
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
    db.insert(schema.tsSummaries)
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
      .run();

    const topicJson = exportTopic(db, { id: "owner-1" }, topic.id, "json");
    expect(topicJson.filename).toBe(`topic-${topic.id}.json`);
    const parsed = JSON.parse(topicJson.body);
    expect(parsed.topic.raw_input).toBe("Theo dõi vàng");
    expect(parsed.related_news).toEqual([]);
    expect(JSON.stringify(parsed)).toContain("Giá vàng SJC hôm nay tăng mạnh");
    const topicMd = exportTopic(db, { id: "owner-1" }, topic.id, "md");
    expect(topicMd.body).toMatch(/19\/12\/2026/);

    const saved = createSavedSource(
      db,
      { id: "owner-1" },
      { documentId: doc.id, topicId: topic.id },
    ).saved;
    expect(saved.visibility).toBe("community");
    createAnnotation(
      db,
      { id: "owner-1" },
      {
        savedSourceId: saved.id,
        documentId: doc.id,
        snapshotId: snap.id,
        kind: "note",
        body: "Ghi chú vàng đặc biệt",
      },
    );
    const savedJson = exportSavedSource(
      db,
      { id: "owner-1" },
      saved.id,
      "json",
    );
    const savedParsed = JSON.parse(savedJson.body);
    expect(savedParsed.snapshot.text).toContain("Giá vàng SJC");
    expect(savedParsed.annotations[0].body).toBe("Ghi chú vàng đặc biệt");
    const savedMd = exportSavedSource(db, { id: "owner-1" }, saved.id, "md");
    expect(savedMd.body).toContain("Ghi chú vàng đặc biệt");
    expect(savedMd.body).toContain("19/12/2026");
    expect(
      exportSavedSource(db, { id: "other-1" }, saved.id, "md").body,
    ).toContain("Giá vàng SJC");
    setSavedVisibility(db, { id: "owner-1" }, saved.id, "private");
    expect(() =>
      exportSavedSource(db, { id: "other-1" }, saved.id, "md"),
    ).toThrow(/Không tìm thấy/);

    const actions = db
      .select({ action: schema.tsAuditLogs.action })
      .from(schema.tsAuditLogs)
      .all()
      .map((r) => r.action);
    expect(actions).toContain("export.topic");
    expect(actions).toContain("export.saved_source");
  });

  it("links saved and annotation search hits to the saved source", async () => {
    const db = freshDb();
    const topic = await topicService.createTopic(
      db,
      { id: "owner-1" },
      { raw_input: "Theo dõi vàng", brief },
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
        text: "Giá vàng SJC tăng mạnh.",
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
    const saved = createSavedSource(
      db,
      { id: "owner-1" },
      { documentId: doc.id, topicId: topic.id },
    ).saved;
    createAnnotation(
      db,
      { id: "owner-1" },
      {
        savedSourceId: saved.id,
        documentId: doc.id,
        snapshotId: snap.id,
        kind: "note",
        body: "Nhận định vàng tuần này",
      },
    );
    const annotationHits = searchTopicScanner(db, "owner-1", "nhan dinh vang", {
      type: "annotation",
    });
    expect(annotationHits).toHaveLength(1);
    expect(annotationHits[0].savedSourceId).toBe(saved.id);
    expect(annotationHits[0].topicId).toBeNull();

    const docHits = searchTopicScanner(db, "owner-1", "gia vang sjc", {
      type: "document",
    });
    expect(docHits.some((h) => h.savedSourceId === saved.id)).toBe(true);
    const otherHits = searchTopicScanner(db, "other-1", "nhan dinh vang");
    expect(otherHits).toEqual([]);
  });
});

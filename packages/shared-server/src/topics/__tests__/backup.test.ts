import { describe, expect, it } from "vitest";

import { getInMemoryDB } from "@karakeep/db/drizzle";
import { schema } from "@karakeep/db";
import { eq } from "drizzle-orm";

import { exportTopicScannerData, restoreTopicScannerDataSync } from "../backup";

function freshDb() {
  const db = getInMemoryDB(true);
  for (const id of ["user-a", "user-b", "user-restore"]) {
    db.insert(schema.users)
      .values({ id, name: id, email: `${id}@example.com`, role: "user" })
      .run();
  }
  return db;
}

describe("TopicScanner backup export/restore", () => {
  it("exports user-owned topics/library/annotations/related/notifications and restores them", () => {
    const db = freshDb();
    const now = new Date("2026-12-01T08:00:00.000Z");
    const doc = db
      .insert(schema.tsDocuments)
      .values({
        canonicalUrl: "https://example.com/a",
        url: "https://example.com/a?utm=1",
        source: "google_news",
        domain: "example.com",
        title: "Bài viết A",
        text: "Nội dung A",
        contentHash: "hash-a",
        fullText: true,
        fetchedAt: now,
        createdAt: now,
      })
      .returning()
      .get();
    const snap = db
      .insert(schema.tsDocumentSnapshots)
      .values({
        documentId: doc.id,
        version: 1,
        contentHash: "hash-a",
        url: doc.url,
        source: doc.source,
        domain: doc.domain,
        title: doc.title,
        text: doc.text,
        fullText: true,
        fetchedAt: now,
        createdAt: now,
      })
      .returning()
      .get();
    const topic = db
      .insert(schema.tsTopics)
      .values({
        ownerId: "user-a",
        title: "Chủ đề giá vàng",
        queries: ["giá vàng"],
        mode: "watch",
        status: "active",
        visibility: "community",
        createdAt: now,
        updatedAt: now,
      })
      .returning()
      .get();
    db.insert(schema.tsTopicDocuments)
      .values({
        topicId: topic.id,
        documentId: doc.id,
        refNo: 1,
        firstSeenAt: now,
      })
      .run();
    db.insert(schema.tsTopicSeenUrls)
      .values({
        topicId: topic.id,
        canonicalUrl: doc.canonicalUrl,
        firstSeenAt: now,
      })
      .run();
    const saved = db
      .insert(schema.tsSavedSources)
      .values({
        ownerId: "user-a",
        documentId: doc.id,
        snapshotId: snap.id,
        note: "ghi chú của tôi",
        visibility: "private",
        origin: "topic",
        originId: topic.id,
        createdAt: now,
        updatedAt: now,
      })
      .returning()
      .get();
    db.insert(schema.tsAnnotations)
      .values({
        ownerId: "user-a",
        savedSourceId: saved.id,
        documentId: doc.id,
        snapshotId: snap.id,
        kind: "highlight",
        body: "đoạn hay",
        quote: "Nội dung A",
        charStart: 0,
        charEnd: 10,
        createdAt: now,
        updatedAt: now,
      })
      .run();
    const watch = db
      .insert(schema.tsRelatedWatches)
      .values({
        ownerId: "user-a",
        subjectKind: "topic",
        subjectId: String(topic.id),
        topicId: topic.id,
        enabled: false,
        frequencyHours: 24,
        lookbackDays: 7,
        createdAt: now,
        updatedAt: now,
      })
      .returning()
      .get();
    db.insert(schema.tsRelatedItems)
      .values({
        watchId: watch.id,
        documentId: doc.id,
        snapshotId: snap.id,
        canonicalUrl: doc.canonicalUrl,
        title: doc.title,
        domain: doc.domain,
        source: doc.source,
        relevance: 80,
        reason: "liên quan",
        contentHash: "hash-a",
        refNo: 1,
        firstSeenAt: now,
        createdAt: now,
      })
      .run();
    db.insert(schema.tsNotifications)
      .values({
        userId: "user-a",
        topicId: topic.id,
        kind: "scan_done",
        payload: { count: 1 },
        dedupeKey: "scan-1",
        createdAt: now,
      })
      .run();
    // Another user's data must never be exported.
    db.insert(schema.tsTopics)
      .values({
        ownerId: "user-b",
        title: "Riêng tư B",
        createdAt: now,
        updatedAt: now,
      })
      .run();

    const exported = exportTopicScannerData(db, "user-a");
    expect(exported.topics).toHaveLength(1);
    expect(exported.topics[0]?.title).toBe("Chủ đề giá vàng");
    expect(exported.topics[0]?.visibility).toBe("community");
    expect(exported.topics[0]?.documents).toHaveLength(1);
    expect(exported.documents).toHaveLength(1);
    expect(exported.snapshots).toHaveLength(1);
    expect(exported.savedSources[0]?.note).toBe("ghi chú của tôi");
    expect(exported.annotations).toHaveLength(1);
    expect(exported.relatedWatches).toHaveLength(1);
    expect(exported.relatedItems).toHaveLength(1);
    expect(exported.notifications).toHaveLength(1);

    const counts = restoreTopicScannerDataSync(db, "user-restore", exported);
    expect(counts).toMatchObject({
      topics: 1,
      savedSources: 1,
      annotations: 1,
      relatedWatches: 1,
      relatedItems: 1,
      notifications: 1,
      skippedRelatedWatches: 0,
    });

    const restoredTopic = db
      .select()
      .from(schema.tsTopics)
      .where(eq(schema.tsTopics.ownerId, "user-restore"))
      .get();
    expect(restoredTopic?.title).toBe("Chủ đề giá vàng");
    expect(restoredTopic?.queries).toEqual(["giá vàng"]);
    expect(restoredTopic?.visibility).toBe("community");
    // Restored watches must not auto-scan until the user resumes them.
    expect(restoredTopic?.status).toBe("stopped");

    const restoredSaved = db
      .select()
      .from(schema.tsSavedSources)
      .where(eq(schema.tsSavedSources.ownerId, "user-restore"))
      .get();
    expect(restoredSaved?.note).toBe("ghi chú của tôi");
    expect(restoredSaved?.documentId).toBe(doc.id);
    expect(restoredSaved?.snapshotId).toBe(snap.id);

    const restoredAnnotation = db
      .select()
      .from(schema.tsAnnotations)
      .where(eq(schema.tsAnnotations.ownerId, "user-restore"))
      .get();
    expect(restoredAnnotation?.savedSourceId).toBe(restoredSaved?.id);
    expect(restoredAnnotation?.body).toBe("đoạn hay");

    const restoredWatch = db
      .select()
      .from(schema.tsRelatedWatches)
      .where(eq(schema.tsRelatedWatches.ownerId, "user-restore"))
      .get();
    expect(restoredWatch?.topicId).toBe(restoredTopic?.id);
    expect(restoredWatch?.subjectId).toBe(String(restoredTopic?.id));
    expect(restoredWatch?.enabled).toBe(false);
    expect(restoredWatch?.nextRunAt).toBeNull();

    const restoredItem = db
      .select()
      .from(schema.tsRelatedItems)
      .where(eq(schema.tsRelatedItems.watchId, restoredWatch!.id))
      .get();
    expect(restoredItem?.reason).toBe("liên quan");
    expect(restoredItem?.documentId).toBe(doc.id);

    const restoredNotification = db
      .select()
      .from(schema.tsNotifications)
      .where(eq(schema.tsNotifications.userId, "user-restore"))
      .get();
    expect(restoredNotification?.topicId).toBe(restoredTopic?.id);
    expect(restoredNotification?.dedupeKey).toBe("scan-1");

    // Documents are deduplicated by canonicalUrl rather than duplicated.
    const allDocs = db.select().from(schema.tsDocuments).all();
    expect(allDocs).toHaveLength(1);

    // Re-running the same restore is idempotent for topics and library rows.
    const second = restoreTopicScannerDataSync(db, "user-restore", exported);
    expect(second.topics).toBe(0);
    expect(second.savedSources).toBe(0);
    expect(second.annotations).toBe(0);
    expect(
      db
        .select()
        .from(schema.tsTopics)
        .where(eq(schema.tsTopics.ownerId, "user-restore"))
        .all(),
    ).toHaveLength(1);
  });
});

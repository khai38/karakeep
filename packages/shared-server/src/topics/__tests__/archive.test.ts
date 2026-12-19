import { describe, expect, it, vi } from "vitest";
import { eq } from "drizzle-orm";

import { getInMemoryDB } from "@karakeep/db/drizzle";
import { schema } from "@karakeep/db";

import * as topicService from "../topics";

function freshDb() {
  const db = getInMemoryDB(true);
  for (const id of ["owner-1", "sharee-1", "other-1"]) {
    db.insert(schema.users)
      .values({
        id,
        name: id,
        email: `${id}@example.com`,
        role: "user",
      })
      .run();
  }
  return db;
}

const brief = {
  title: "Chủ đề",
  summary: "Tóm tắt",
  entities: [],
  queries: ["vi:chủ đề"],
  exclude_terms: [],
};

describe("async topic input archive", () => {
  it("creates a pending archive without fetching during topic creation and processes it in the queue", async () => {
    const db = freshDb();
    const fetchImpl = vi.fn(async () => {
      throw new Error("createTopic must not fetch the archive synchronously");
    });
    const topic = await topicService.createTopic(
      db,
      { id: "owner-1" },
      { raw_input: "https://example.com/bai-viet ghi chú", brief },
      { fetchImpl: fetchImpl as unknown as typeof fetch },
    );
    expect(fetchImpl).not.toHaveBeenCalled();
    const pending = db
      .select()
      .from(schema.tsInputArchives)
      .where(eq(schema.tsInputArchives.topicId, topic.id))
      .all();
    expect(pending).toHaveLength(1);
    expect(pending[0].status).toBe("pending");
    expect(pending[0].inputUrl).toContain("ghi chú");

    const archiveFetch = vi.fn(async () => {
      return new Response(
        "<html><head><title>Bài viết</title></head><body><article><h1>Bài viết</h1><p>Nội dung lưu trữ đầy đủ của bài viết gốc.</p></article></body></html>",
        {
          status: 200,
          headers: { "content-type": "text/html; charset=utf-8" },
        },
      );
    });
    const outcome = await topicService.processTopicArchive(db, pending[0].id, {
      fetchImpl: archiveFetch as unknown as typeof fetch,
    });
    expect(outcome).toBe("done");
    const done = db
      .select()
      .from(schema.tsInputArchives)
      .where(eq(schema.tsInputArchives.id, pending[0].id))
      .get()!;
    expect(done.status).toBe("done");
    expect(done.title).toBe("Bài viết");
    expect(done.text).toContain("Nội dung lưu trữ");
    expect(done.attempts).toBe(1);
    expect(done.archivedAt).toBeTruthy();
    expect(await topicService.processTopicArchive(db, 999999)).toBe("skipped");
  });

  it("restricts retry to the owner and records failed archive attempts", async () => {
    const db = freshDb();
    const topic = await topicService.createTopic(
      db,
      { id: "owner-1" },
      { raw_input: "https://example.com/loi", brief },
    );
    const archive = db
      .select()
      .from(schema.tsInputArchives)
      .where(eq(schema.tsInputArchives.topicId, topic.id))
      .get()!;
    const failedFetch = vi.fn(
      async () => new Response("gone", { status: 404 }),
    );
    await topicService.processTopicArchive(db, archive.id, {
      fetchImpl: failedFetch as unknown as typeof fetch,
    });
    const failed = db
      .select()
      .from(schema.tsInputArchives)
      .where(eq(schema.tsInputArchives.id, archive.id))
      .get()!;
    expect(failed.status).toBe("failed");
    expect(failed.error).toBe("HTTP 404");
    expect(() =>
      topicService.prepareTopicArchiveRetry(db, { id: "other-1" }, archive.id),
    ).toThrow(/Không tìm thấy/);
    topicService.setShares(db, { id: "owner-1" }, topic.id, ["sharee-1"]);
    expect(() =>
      topicService.prepareTopicArchiveRetry(db, { id: "sharee-1" }, archive.id),
    ).toThrow(/Chỉ chủ chủ đề/);
    const retry = topicService.prepareTopicArchiveRetry(
      db,
      { id: "owner-1" },
      archive.id,
    );
    expect(retry.status).toBe("pending");
    expect(retry.error).toBeNull();
    expect(() =>
      topicService.prepareTopicArchiveRetry(db, { id: "owner-1" }, archive.id),
    ).toThrow(/đang được xử lý/);
    const okFetch = vi.fn(
      async () =>
        new Response(
          "<html><head><title>OK</title></head><body><article><p>Đã lưu lại thành công bài viết.</p></article></body></html>",
          {
            status: 200,
            headers: { "content-type": "text/html; charset=utf-8" },
          },
        ),
    );
    expect(
      await topicService.processTopicArchive(db, archive.id, {
        fetchImpl: okFetch as unknown as typeof fetch,
      }),
    ).toBe("done");
    const done = db
      .select()
      .from(schema.tsInputArchives)
      .where(eq(schema.tsInputArchives.id, archive.id))
      .get()!;
    expect(done.status).toBe("done");
    expect(done.attempts).toBe(2);
  });
});

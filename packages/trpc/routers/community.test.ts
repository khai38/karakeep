import { afterAll, beforeEach, describe, expect, test, vi } from "vitest";
import { eq } from "drizzle-orm";

import { schema } from "@karakeep/db";
import serverConfig from "@karakeep/shared/config";
import { BookmarkTypes } from "@karakeep/shared/types/bookmarks";

import type { CustomTestContext } from "../testUtils";
import { defaultBeforeEach, getApiCaller } from "../testUtils";
import { searchCommunityBookmarkIds } from "../lib/community";

const searchMocks = vi.hoisted(() => ({
  search: vi.fn(),
  getRateLimitClient: vi.fn(),
  checkRateLimit: vi.fn(),
}));

const originalSemanticSearchFeature =
  serverConfig.experimentalFeatures.semanticSearch;
const originalEmbeddingAutoIndexing = serverConfig.embedding.enableAutoIndexing;

vi.mock("@karakeep/shared/search", async (original) => ({
  ...(await original<typeof import("@karakeep/shared/search")>()),
  getSearchClient: vi.fn(async () => ({ search: searchMocks.search })),
}));

vi.mock("@karakeep/shared/ratelimiting", async (original) => ({
  ...(await original<typeof import("@karakeep/shared/ratelimiting")>()),
  getRateLimitClient: searchMocks.getRateLimitClient,
}));

vi.mock("@karakeep/shared/inference", () => ({
  EmbeddingClientFactory: { build: vi.fn() },
}));

beforeEach<CustomTestContext>(async (context) => {
  await defaultBeforeEach(true)(context);
  searchMocks.search.mockReset();
  searchMocks.getRateLimitClient.mockReset();
  searchMocks.checkRateLimit.mockReset();
  searchMocks.getRateLimitClient.mockResolvedValue(null);
  serverConfig.experimentalFeatures.semanticSearch = true;
  serverConfig.embedding.enableAutoIndexing = true;
});

afterAll(() => {
  serverConfig.experimentalFeatures.semanticSearch =
    originalSemanticSearchFeature;
  serverConfig.embedding.enableAutoIndexing = originalEmbeddingAutoIndexing;
});

function insertDocumentWithSnapshot(
  db: CustomTestContext["db"],
  title: string,
  url: string,
) {
  const now = new Date();
  const doc = db
    .insert(schema.tsDocuments)
    .values({
      canonicalUrl: url,
      url,
      source: "google_news",
      domain: "example.com",
      title,
      text: `Nội dung ${title}`,
      contentHash: `hash-${title}`,
      searchNorm: title.toLowerCase(),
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
      contentHash: doc.contentHash,
      url,
      source: "google_news",
      domain: "example.com",
      title,
      text: `Nội dung ${title}`,
      fetchedAt: now,
      createdAt: now,
    })
    .returning()
    .get();
  return { doc, snap };
}

describe("community bookmark visibility", () => {
  test<CustomTestContext>("defaults new saves to community, imports to private, and enforces ACL", async ({
    apiCallers,
    db,
  }) => {
    const [owner, member] = apiCallers;
    const ownerRow = db.select().from(schema.users).all()[0]!;
    const b = await owner.bookmarks.createBookmark({
      type: BookmarkTypes.LINK,
      url: "https://example.com/community",
    });
    expect(b.visibility).toBe("community");

    const imported = await owner.bookmarks.createBookmark({
      type: BookmarkTypes.LINK,
      url: "https://example.com/imported",
      source: "import",
    });
    expect(imported.visibility).toBe("private");

    const explicitPrivate = await owner.bookmarks.createBookmark({
      type: BookmarkTypes.LINK,
      url: "https://example.com/private",
      visibility: "private",
    });
    expect(explicitPrivate.visibility).toBe("private");

    await owner.bookmarks.updateBookmark({
      bookmarkId: b.id,
      note: "ghi chú riêng",
      favourited: true,
    });

    const seen = await member.bookmarks.getBookmark({ bookmarkId: b.id });
    expect(seen.visibility).toBe("community");
    expect(seen.note).toBeNull();
    expect(seen.favourited).toBe(false);
    expect(seen.author?.id).toBe(ownerRow.id);
    expect(JSON.stringify(seen)).not.toContain(ownerRow.email);

    await expect(
      member.bookmarks.updateBookmark({ bookmarkId: b.id, archived: true }),
    ).rejects.toMatchObject({ code: "FORBIDDEN" });
    await expect(
      member.bookmarks.deleteBookmark({ bookmarkId: b.id }),
    ).rejects.toMatchObject({ code: "FORBIDDEN" });
    await expect(
      member.bookmarks.getBookmark({ bookmarkId: explicitPrivate.id }),
    ).rejects.toMatchObject({ code: "NOT_FOUND" });
    await expect(
      member.community.setVisibility({
        kind: "bookmark",
        id: b.id,
        visibility: "private",
      }),
    ).rejects.toMatchObject({ code: "NOT_FOUND" });

    const bulk = await owner.bookmarks.setVisibilityBulk({
      bookmarkIds: [b.id, imported.id],
      visibility: "private",
    });
    expect(bulk.updated).toBe(2);
    await expect(
      member.bookmarks.getBookmark({ bookmarkId: b.id }),
    ).rejects.toMatchObject({ code: "NOT_FOUND" });

    await owner.community.setVisibility({
      kind: "bookmark",
      id: b.id,
      visibility: "community",
    });
    await expect(
      member.bookmarks.getBookmark({ bookmarkId: b.id }),
    ).resolves.toMatchObject({ id: b.id });

    const audit = db
      .select()
      .from(schema.tsAuditLogs)
      .where(eq(schema.tsAuditLogs.action, "bookmark.visibility_set"))
      .all();
    expect(audit.length).toBeGreaterThanOrEqual(3);
  });
});

describe("community feed and moderation", () => {
  test<CustomTestContext>("returns community topics/sources, hides private, moderation hides and deletes with audit", async ({
    apiCallers,
    db,
  }) => {
    const [owner, member] = apiCallers;
    const rows = db.select().from(schema.users).all();
    const ownerRow = rows[0]!;
    const memberRow = rows[1]!;
    const now = new Date();
    const publicTopic = db
      .insert(schema.tsTopics)
      .values({
        ownerId: ownerRow.id,
        title: "Giá vàng hôm nay",
        rawInput: "raw-input-bi-mat",
        brief: { summary: "Tóm tắt giá vàng", entities: ["vàng"] },
        queries: ["vi:giá vàng"],
        searchNorm: "gia vang hom nay",
        visibility: "community",
        createdAt: now,
        updatedAt: now,
      })
      .returning()
      .get();
    const privateTopic = db
      .insert(schema.tsTopics)
      .values({
        ownerId: ownerRow.id,
        title: "Chủ đề riêng",
        rawInput: "riêng tư",
        brief: {},
        queries: [],
        searchNorm: "chu de rieng",
        visibility: "private",
        createdAt: now,
        updatedAt: now,
      })
      .returning()
      .get();
    const scan = db
      .insert(schema.tsScans)
      .values({
        topicId: publicTopic.id,
        trigger: "manual",
        requestedBy: ownerRow.id,
        status: "done",
        createdAt: now,
        startedAt: now,
        finishedAt: now,
      })
      .returning()
      .get();
    db.insert(schema.tsSummaries)
      .values({
        scanId: scan.id,
        format: "key_points",
        content: { points: ["Điểm 1"] },
        model: "test-model",
        createdAt: now,
      })
      .run();
    const { doc, snap } = insertDocumentWithSnapshot(
      db,
      "Giá vàng tăng",
      "https://example.com/gold-1",
    );
    const saved = db
      .insert(schema.tsSavedSources)
      .values({
        ownerId: ownerRow.id,
        documentId: doc.id,
        snapshotId: snap.id,
        note: "note riêng tư",
        visibility: "community",
        createdAt: now,
        updatedAt: now,
      })
      .returning()
      .get();
    void saved;

    const bookmark = await owner.bookmarks.createBookmark({
      type: BookmarkTypes.LINK,
      url: "https://example.com/community-feed",
    });
    await owner.bookmarks.updateBookmark({
      bookmarkId: bookmark.id,
      title: "Tin cộng đồng",
    });

    const feed = await member.community.feed({});
    expect(
      feed.items.some(
        (i) => i.type === "topic" && i.topic.id === publicTopic.id,
      ),
    ).toBe(true);
    expect(
      feed.items.some(
        (i) => i.type === "topic" && i.topic.id === privateTopic.id,
      ),
    ).toBe(false);
    expect(
      feed.items.some((i) => i.type === "source" && i.source.id === saved.id),
    ).toBe(true);
    expect(
      feed.items.some(
        (i) => i.type === "bookmark" && i.bookmark.id === bookmark.id,
      ),
    ).toBe(true);
    const itemsJson = JSON.stringify(feed);
    expect(itemsJson).not.toContain("raw-input-bi-mat");
    expect(itemsJson).not.toContain("note riêng tư");
    expect(itemsJson).not.toContain(ownerRow.email);

    const detail = await member.community.getTopic({ id: publicTopic.id });
    expect(detail.keyPoints?.content).toEqual({ points: ["Điểm 1"] });
    expect(JSON.stringify(detail)).not.toContain("raw-input-bi-mat");
    await expect(
      member.community.getTopic({ id: privateTopic.id }),
    ).rejects.toMatchObject({ code: "NOT_FOUND" });

    const savedDetail = await member.community.getSource({ id: saved.id });
    expect(savedDetail.note).toBe("");
    expect(savedDetail.isOwner).toBe(false);
    expect(savedDetail.annotations).toEqual([]);
    const copy = await member.community.saveSource({ id: saved.id });
    expect(copy.created).toBe(true);
    const copied = await member.library.getSaved({ id: copy.id });
    expect(copied.isOwner).toBe(true);
    expect(copied.visibility).toBe("community");

    await owner.library.setSavedVisibility({
      id: saved.id,
      visibility: "private",
    });
    await expect(
      member.community.getSource({ id: saved.id }),
    ).rejects.toMatchObject({ code: "NOT_FOUND" });
    await expect(
      member.community.saveSource({ id: saved.id }),
    ).rejects.toMatchObject({ code: "NOT_FOUND" });

    const filtered = await member.community.feed({
      kind: "topic",
      q: "gia vang",
    });
    expect(filtered.items).toHaveLength(1);
    expect(filtered.items[0]?.type).toBe("topic");
    const paged = await member.community.feed({ kind: "bookmark", limit: 1 });
    expect(paged.items).toHaveLength(1);
    const bookmarkSearch = await member.community.feed({
      kind: "bookmark",
      q: "cộng đồng",
    });
    expect(
      bookmarkSearch.items.some(
        (i) => i.type === "bookmark" && i.bookmark.id === bookmark.id,
      ),
    ).toBe(true);
    const otherBookmarkSearch = await member.community.feed({
      kind: "bookmark",
      q: "khong-ton-tai-xyz",
    });
    expect(otherBookmarkSearch.items).toHaveLength(0);

    const admin = getApiCaller(db, memberRow.id, memberRow.email, "admin");
    await expect(
      member.community.adminSetHidden({
        kind: "bookmark",
        id: bookmark.id,
        hidden: true,
      }),
    ).rejects.toMatchObject({ code: "FORBIDDEN" });
    await admin.community.adminSetHidden({
      kind: "bookmark",
      id: bookmark.id,
      hidden: true,
      reason: "spam",
    });
    const afterHide = await member.community.feed({ kind: "bookmark" });
    expect(
      afterHide.items.some(
        (i) => i.type === "bookmark" && i.bookmark.id === bookmark.id,
      ),
    ).toBe(false);
    await expect(
      member.bookmarks.getBookmark({ bookmarkId: bookmark.id }),
    ).rejects.toMatchObject({ code: "NOT_FOUND" });
    const modList = await admin.community.adminModerationList();
    expect(modList.hiddenBookmarks.some((b) => b.id === bookmark.id)).toBe(
      true,
    );

    await admin.community.adminSetHidden({
      kind: "bookmark",
      id: bookmark.id,
      hidden: false,
    });
    await admin.community.adminDelete({
      kind: "bookmark",
      id: bookmark.id,
      reason: "vi phạm",
    });
    await expect(
      owner.bookmarks.getBookmark({ bookmarkId: bookmark.id }),
    ).rejects.toMatchObject({ code: "NOT_FOUND" });
    const audit = db.select().from(schema.tsAuditLogs).all();
    expect(audit.some((a) => a.action === "community.hide")).toBe(true);
    expect(audit.some((a) => a.action === "community.unhide")).toBe(true);
    expect(audit.some((a) => a.action === "community.delete")).toBe(true);
  });
});

describe("unified search and public lists", () => {
  test<CustomTestContext>("search includes other users' community bookmarks but never private ones", async ({
    apiCallers,
    db,
  }) => {
    const [owner, member] = apiCallers;
    const rows = db.select().from(schema.users).all();
    const ownerRow = rows[0]!;
    const memberRow = rows[1]!;
    const community = await owner.bookmarks.createBookmark({
      type: BookmarkTypes.LINK,
      url: "https://example.com/quantum-community",
    });
    await owner.bookmarks.updateBookmark({
      bookmarkId: community.id,
      title: "Quantum computing breakthrough",
    });
    const priv = await owner.bookmarks.createBookmark({
      type: BookmarkTypes.LINK,
      url: "https://example.com/quantum-private",
      visibility: "private",
    });
    await owner.bookmarks.updateBookmark({
      bookmarkId: priv.id,
      title: "Quantum computing private",
    });

    const ids = await searchCommunityBookmarkIds(
      {
        db,
        user: { id: memberRow.id, email: memberRow.email, role: "user" },
      } as never,
      "quantum",
      10,
    );
    expect(ids).toContain(community.id);
    expect(ids).not.toContain(priv.id);

    searchMocks.search.mockResolvedValue({
      hits: [],
      totalHits: 0,
    });
    const res = await member.bookmarks.searchBookmarks({
      text: "quantum",
      searchMode: "fts",
    });
    expect(res.bookmarks.map((b) => b.id)).toContain(community.id);
    expect(res.bookmarks.map((b) => b.id)).not.toContain(priv.id);
    const found = res.bookmarks.find((b) => b.id === community.id);
    expect(found?.author?.id).toBe(ownerRow.id);
    expect(found?.author && "email" in found.author).toBe(false);
  });

  test<CustomTestContext>("public lists share every bookmark in them except hidden ones", async ({
    apiCallers,
    db,
    unauthedAPICaller,
  }) => {
    const [owner] = apiCallers;
    const ownerRow = db.select().from(schema.users).all()[0]!;
    const publicBm = await owner.bookmarks.createBookmark({
      type: BookmarkTypes.LINK,
      url: "https://example.com/list-community",
    });
    const privateBm = await owner.bookmarks.createBookmark({
      type: BookmarkTypes.LINK,
      url: "https://example.com/list-private",
      visibility: "private",
    });
    const list = db
      .insert(schema.bookmarkLists)
      .values({
        name: "Danh sách công khai",
        icon: "📚",
        userId: ownerRow.id,
        type: "manual",
        public: true,
      })
      .returning()
      .get();
    db.insert(schema.bookmarksInLists)
      .values([
        { bookmarkId: publicBm.id, listId: list.id },
        { bookmarkId: privateBm.id, listId: list.id },
      ])
      .run();
    const res =
      await unauthedAPICaller.publicBookmarks.getPublicBookmarksInList({
        listId: list.id,
        limit: 20,
        sortOrder: "desc",
      });
    expect(res.list.numItems).toBe(2);
    expect(res.bookmarks.map((b) => b.id).sort()).toEqual(
      [publicBm.id, privateBm.id].sort(),
    );

    db.update(schema.bookmarks)
      .set({ communityHiddenAt: new Date() })
      .where(eq(schema.bookmarks.id, privateBm.id))
      .run();
    const hiddenRes =
      await unauthedAPICaller.publicBookmarks.getPublicBookmarksInList({
        listId: list.id,
        limit: 20,
        sortOrder: "desc",
      });
    expect(hiddenRes.list.numItems).toBe(1);
    expect(hiddenRes.bookmarks.map((b) => b.id)).toEqual([publicBm.id]);
  });
});

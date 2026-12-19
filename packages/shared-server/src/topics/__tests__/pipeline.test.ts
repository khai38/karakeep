import { chmodSync, mkdtempSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";

import { beforeEach, describe, expect, it, vi } from "vitest";
import { and, eq } from "drizzle-orm";

vi.mock("node:dns/promises", () => ({
  default: {
    lookup: vi.fn(async () => [{ address: "93.184.216.34", family: 4 }]),
  },
}));

import { getInMemoryDB } from "@karakeep/db/drizzle";
import { schema } from "@karakeep/db";

import { BUDGET_EXHAUSTED, recordUsageSync } from "../budget";
import { generateFormat } from "../formats";
import {
  createAnnotation,
  createSavedSource,
  deleteAnnotation,
  getSavedSource,
  listSavedSources,
  readSnapshot,
  deleteSavedSource,
} from "../library";
import { runScan } from "../scan";
import type { RunScanDeps } from "../scan";
import { searchTopicScanner } from "../search";
import { setSetting, BUDGET_KEY } from "../settings";
import { assertPublicUrl, safeFetchText } from "../net";
import * as topicService from "../topics";
import { applyLabels, summarizeAndVerify, verifyBullets } from "../summarize";
import type { RefInfo } from "../types";

function freshDb() {
  const db = getInMemoryDB(true);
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
  db.insert(schema.users)
    .values({
      id: "admin-1",
      name: "Admin",
      email: "admin@example.com",
      role: "admin",
    })
    .run();
  for (const name of ["reddit", "medium", "youtube", "social", "searxng"]) {
    db.insert(schema.tsSourceConfigs)
      .values({ name, enabled: false, config: {} })
      .run();
  }
  return db;
}

const ARTICLE_A =
  "Giá vàng SJC hôm nay tăng mạnh trên thị trường trong nước. Người mua bán theo dõi sát diễn biến.";
const ARTICLE_B =
  "Chuyên gia nhận định giá vàng còn nhiều biến động trong tuần tới. Thị trường đang chờ tín hiệu mới.";

function rssXml() {
  return `<?xml version="1.0"?><rss><channel>
  <item><title>Giá vàng SJC tăng mạnh - Báo A</title><link>https://news.example.com/gold-a</link><description>Giá vàng hôm nay</description><pubDate>Wed, 17 Dec 2026 08:00:00 GMT</pubDate><source>Báo A</source></item>
  <item><title>Giá vàng biến động tuần tới - Báo B</title><link>https://news.example.org/gold-b</link><description>Chuyên gia nhận định</description><pubDate>Wed, 17 Dec 2026 09:00:00 GMT</pubDate><source>Báo B</source></item>
  </channel></rss>`;
}

function htmlPage(title: string, body: string) {
  return `<html><head><title>${title}</title><meta property="article:published_time" content="2026-12-17T08:00:00Z"></head><body><article><h1>${title}</h1><p>${body}</p></article></body></html>`;
}

function jsonResponse(obj: unknown): Response {
  return new Response(JSON.stringify(obj), {
    status: 200,
    headers: { "content-type": "application/json" },
  });
}

function llmFetch() {
  return vi.fn(async (_url: string | URL | Request, init?: RequestInit) => {
    const body = JSON.parse(String(init?.body ?? "{}")) as {
      messages?: { role: string; content: string }[];
    };
    const system = body.messages?.[0]?.content ?? "";
    const user = body.messages?.[1]?.content ?? "";
    if (system.includes("You judge whether search results")) {
      const matches = [...user.matchAll(/"i":(\d+)/g)].map((m) => Number(m[1]));
      return jsonResponse({
        choices: [
          {
            message: {
              content: JSON.stringify({
                scores: matches.map((i) => ({
                  i,
                  score: 3,
                  label: "relevant",
                })),
              }),
            },
            finish_reason: "stop",
          },
        ],
        usage: { prompt_tokens: 100, completion_tokens: 50, total_tokens: 150 },
        model: "test-model",
      });
    }
    if (system.includes("You extract checkable claims")) {
      const article =
        user
          .match(
            /<<<UNTRUSTED_START_[a-f0-9]+>>>([\s\S]*?)<<<UNTRUSTED_END_[a-f0-9]+>>>/,
          )?.[1]
          ?.trim() ?? "";
      const first = article.split(". ")[0] + ".";
      return jsonResponse({
        choices: [
          {
            message: {
              content: JSON.stringify({
                claims: [
                  {
                    text: "Thị trường vàng có diễn biến đáng chú ý",
                    evidence: [first],
                    numbers: [],
                    event_date: null,
                    kind: "fact",
                  },
                ],
              }),
            },
            finish_reason: "stop",
          },
        ],
        usage: { prompt_tokens: 120, completion_tokens: 60, total_tokens: 180 },
        model: "test-model",
      });
    }
    if (system.includes("You write the summary of a topic")) {
      const refs = [...user.matchAll(/^\[(\d+)\]/gm)].map((m) => Number(m[1]));
      const unique = [...new Set(refs)].slice(0, 2);
      if (unique.length === 0)
        return jsonResponse({
          choices: [
            {
              message: { content: JSON.stringify({ bullets: [] }) },
              finish_reason: "stop",
            },
          ],
          usage: { prompt_tokens: 50, completion_tokens: 20 },
        });
      const bullets = unique.map((r) => ({
        text: `Thị trường vàng có diễn biến đáng chú ý [${r}]`,
        refs: [r],
        section: "Tổng quan",
        head: "Diễn biến",
      }));
      return jsonResponse({
        choices: [
          {
            message: { content: JSON.stringify({ bullets }) },
            finish_reason: "stop",
          },
        ],
        usage: { prompt_tokens: 130, completion_tokens: 70, total_tokens: 200 },
        model: "test-model",
      });
    }
    if (system.includes("You rewrite a topic's verified claims")) {
      if (system.includes("FORMAT: timeline")) {
        return jsonResponse({
          choices: [
            {
              message: {
                content: JSON.stringify({
                  bullets: [{ text: "Diễn biến chính [1]", refs: [1] }],
                }),
              },
              finish_reason: "stop",
            },
          ],
          usage: { prompt_tokens: 60, completion_tokens: 30 },
        });
      }
      if (system.includes("FORMAT: viewpoints")) {
        return jsonResponse({
          choices: [
            {
              message: {
                content: JSON.stringify({
                  groups: [
                    {
                      name: "Báo chí",
                      bullets: [{ text: "Báo chí đưa tin [1]", refs: [1] }],
                    },
                  ],
                }),
              },
              finish_reason: "stop",
            },
          ],
          usage: { prompt_tokens: 60, completion_tokens: 30 },
        });
      }
      return jsonResponse({
        choices: [
          {
            message: {
              content: JSON.stringify({
                title: "Giá vàng biến động",
                paragraphs: [
                  { text: "Thị trường ghi nhận biến động [1]", refs: [1] },
                ],
              }),
            },
            finish_reason: "stop",
          },
        ],
        usage: { prompt_tokens: 60, completion_tokens: 30 },
      });
    }
    return jsonResponse({
      choices: [{ message: { content: "{}" }, finish_reason: "stop" }],
      usage: { prompt_tokens: 10, completion_tokens: 5 },
    });
  });
}

function scanFetch(llm: ReturnType<typeof llmFetch>) {
  return vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
    const url =
      typeof input === "string"
        ? input
        : input instanceof URL
          ? input.toString()
          : input.url;
    if (url.includes("llm.test")) return llm(url, init);
    if (url.includes("news.google.com/rss/search")) {
      return new Response(rssXml(), {
        status: 200,
        headers: { "content-type": "application/rss+xml" },
      });
    }
    if (url.includes("news.example.com/gold-a")) {
      return new Response(htmlPage("Giá vàng SJC tăng mạnh", ARTICLE_A), {
        status: 200,
        headers: { "content-type": "text/html; charset=utf-8" },
      });
    }
    if (url.includes("news.example.org/gold-b")) {
      return new Response(htmlPage("Giá vàng biến động", ARTICLE_B), {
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
      raw_input: "Theo dõi giá vàng SJC",
      brief: {
        title: "Giá vàng SJC",
        summary: "Diễn biến giá vàng trong nước",
        entities: ["SJC", "vàng"],
        queries: ["vi:giá vàng SJC", "vi:giá vàng hôm nay"],
        exclude_terms: [],
      },
      time_window: "7d",
      mode: "once",
    },
  );
}

function makeDeps(
  llm: ReturnType<typeof llmFetch>,
  fetchImpl: ReturnType<typeof scanFetch>,
): RunScanDeps {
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

describe("scan pipeline integration", () => {
  let db: ReturnType<typeof freshDb>;
  beforeEach(async () => {
    db = freshDb();
    await setSetting(db, BUDGET_KEY, 100);
    db.insert(schema.tsModelPrices)
      .values({ model: "test-model", inputUsdPer1m: 1, outputUsdPer1m: 2 })
      .run();
  });

  it("runs a scan, saves immutable snapshots, cited summary, usage and notifications", async () => {
    const topic = await seedTopic(db);
    const scan = db
      .insert(schema.tsScans)
      .values({
        topicId: topic.id,
        trigger: "manual",
        requestedBy: "owner-1",
        status: "queued",
      })
      .returning()
      .get();
    const llm = llmFetch();
    const fetchImpl = scanFetch(llm);
    const outcome = await runScan(db, scan.id, {
      ...makeDeps(llm, fetchImpl),
      skipBroaden: true,
    });
    expect(outcome.status).toBe("done");
    const done = db
      .select()
      .from(schema.tsScans)
      .where(eq(schema.tsScans.id, scan.id))
      .get()!;
    expect(done.status).toBe("done");
    expect(done.finishedAt).toBeTruthy();
    const summary = db
      .select()
      .from(schema.tsSummaries)
      .where(eq(schema.tsSummaries.scanId, scan.id))
      .get()!;
    const bullets = (
      summary.content as {
        bullets: { text: string; refs: number[]; labels: string[] }[];
      }
    ).bullets;
    expect(bullets.length).toBe(2);
    expect(bullets[0].text).toContain("[1]");
    expect(bullets[0].labels).toContain("unverified"); // single domain per bullet
    const docs = db.select().from(schema.tsDocuments).all();
    expect(docs.length).toBe(2);
    const snapshots = db.select().from(schema.tsDocumentSnapshots).all();
    expect(snapshots.length).toBe(2);
    const scanDocs = db
      .select()
      .from(schema.tsScanDocuments)
      .where(eq(schema.tsScanDocuments.scanId, scan.id))
      .all();
    expect(scanDocs.length).toBe(2);
    expect(scanDocs.every((sd) => sd.snapshotId !== null)).toBe(true);
    const links = db
      .select()
      .from(schema.tsTopicDocuments)
      .where(eq(schema.tsTopicDocuments.topicId, topic.id))
      .all();
    expect(links.map((l) => l.refNo).sort()).toEqual([1, 2]);
    const usage = db.select().from(schema.tsUsage).all();
    expect(usage.filter((u) => u.kind === "llm").length).toBeGreaterThanOrEqual(
      4,
    ); // score, 2 map, reduce
    expect(usage.every((u) => u.costUsd > 0)).toBe(true);
    const notifications = db
      .select()
      .from(schema.tsNotifications)
      .where(eq(schema.tsNotifications.userId, "owner-1"))
      .all();
    expect(notifications.some((n) => n.kind === "scan_done")).toBe(true);
    // Second scan skips URLs already scored => insufficient_data, no new LLM score calls
    const scan2 = db
      .insert(schema.tsScans)
      .values({
        topicId: topic.id,
        trigger: "manual",
        requestedBy: "owner-1",
        status: "queued",
      })
      .returning()
      .get();
    const callsBefore = llm.mock.calls.length;
    const outcome2 = await runScan(db, scan2.id, {
      ...makeDeps(llm, fetchImpl),
      skipBroaden: true,
    });
    expect(outcome2.status).toBe("insufficient_data");
    expect(llm.mock.calls.length).toBe(callsBefore);
  });

  it("fetches YouTube metadata and subtitles via yt-dlp instead of generic HTML extraction", async () => {
    const topic = await seedTopic(db);
    db.update(schema.tsSourceConfigs)
      .set({ enabled: true })
      .where(eq(schema.tsSourceConfigs.name, "youtube"))
      .run();
    db.insert(schema.tsYoutubeChannels)
      .values({ channelId: "UC123", title: "Kênh Vàng" })
      .run();
    const dir = mkdtempSync(path.join(os.tmpdir(), "svb-fake-ytdlp-"));
    const fakeYtdlp = path.join(dir, "fake-ytdlp.mjs");
    writeFileSync(
      fakeYtdlp,
      `#!/usr/bin/env node
import fs from "node:fs";
import path from "node:path";
const args = process.argv.slice(2);
if (args.some((a) => a.startsWith("ytsearch"))) process.exit(0);
const out = args[args.indexOf("-o") + 1];
const outDir = path.dirname(out);
fs.mkdirSync(outDir, { recursive: true });
fs.writeFileSync(
  path.join(outDir, "vid123.vi.vtt"),
  "WEBVTT\\n\\n00:00:00.000 --> 00:00:02.000\\nGiá vàng hôm nay tăng mạnh.\\n\\n00:00:04.000 --> 00:00:06.000\\nChuyên gia nhận định thị trường.\\n",
);
console.log(JSON.stringify({ id: "vid123", title: "Phân tích giá vàng SJC mới nhất", channel: "Kênh Vàng", upload_date: "20261218", description: "Mô tả video" }));
`,
    );
    chmodSync(fakeYtdlp, 0o755);
    const llm = llmFetch();
    const baseFetch = scanFetch(llm);
    const fetchImpl = vi.fn(
      async (input: string | URL | Request, init?: RequestInit) => {
        const url =
          typeof input === "string"
            ? input
            : input instanceof URL
              ? input.toString()
              : input.url;
        if (url.includes("news.google.com/rss/search")) {
          return new Response(
            '<?xml version="1.0"?><rss><channel></channel></rss>',
            { status: 200, headers: { "content-type": "application/rss+xml" } },
          );
        }
        if (url.includes("youtube.com/feeds/videos.xml")) {
          return new Response(
            `<?xml version="1.0"?><feed xmlns:yt="http://www.youtube.com/xml/schemas/2015"><entry><title>Giá vàng SJC phân tích mới</title><link rel="alternate" href="https://www.youtube.com/watch?v=vid123"/><published>2026-12-18T08:00:00Z</published><author><name>Kênh Vàng</name></author></entry></feed>`,
            {
              status: 200,
              headers: { "content-type": "application/atom+xml" },
            },
          );
        }
        return baseFetch(input, init);
      },
    );
    const scan = db
      .insert(schema.tsScans)
      .values({
        topicId: topic.id,
        trigger: "manual",
        requestedBy: "owner-1",
        status: "queued",
      })
      .returning()
      .get();
    const outcome = await runScan(db, scan.id, {
      ...makeDeps(llm, fetchImpl),
      ytdlpPath: fakeYtdlp,
      now: () => new Date("2026-12-18T12:00:00Z"),
      skipBroaden: true,
    });
    expect(outcome.status).toBe("done");
    const doc = db.select().from(schema.tsDocuments).get()!;
    expect(doc.source).toBe("youtube");
    expect(doc.title).toBe("Phân tích giá vàng SJC mới nhất");
    expect(doc.text).toContain("(Theo video)");
    expect(doc.text).toContain("Giá vàng hôm nay tăng mạnh.");
    expect(doc.text).toContain("Chuyên gia nhận định thị trường.");
    expect(doc.fullText).toBe(true);
    const scanDoc = db.select().from(schema.tsScanDocuments).get()!;
    expect(scanDoc.readFull).toBe(true);
  });

  it("revalidates recent documents with conditional headers, 304 reuse and updated changeKind", async () => {
    const topic = await seedTopic(db);
    const scan1 = db
      .insert(schema.tsScans)
      .values({
        topicId: topic.id,
        trigger: "manual",
        requestedBy: "owner-1",
        status: "queued",
      })
      .returning()
      .get();
    const llm = llmFetch();
    const baseFetch = scanFetch(llm);
    const updatedB =
      "Chuyên gia nhận định giá vàng đã được cập nhật mới trong phiên chiều nay. Thị trường phản ứng tích cực với thông tin này.";
    const seenConditional: Record<string, string | null> = {};
    const fetchImpl = vi.fn(
      async (input: string | URL | Request, init?: RequestInit) => {
        const url =
          typeof input === "string"
            ? input
            : input instanceof URL
              ? input.toString()
              : input.url;
        const headers = new Headers(
          init?.headers as Record<string, string> | undefined,
        );
        if (url.includes("news.example.com/gold-a")) {
          seenConditional["gold-a"] = headers.get("if-none-match");
          if (headers.get("if-none-match") === '"a1"') {
            return new Response(null, {
              status: 304,
              headers: { etag: '"a1"' },
            });
          }
          return new Response(htmlPage("Giá vàng SJC tăng mạnh", ARTICLE_A), {
            status: 200,
            headers: {
              "content-type": "text/html; charset=utf-8",
              etag: '"a1"',
              "last-modified": "Thu, 17 Dec 2026 08:00:00 GMT",
            },
          });
        }
        if (url.includes("news.example.org/gold-b")) {
          seenConditional["gold-b"] = headers.get("if-none-match");
          if (headers.get("if-none-match") === '"b1"') {
            return new Response(htmlPage("Giá vàng cập nhật", updatedB), {
              status: 200,
              headers: {
                "content-type": "text/html; charset=utf-8",
                etag: '"b2"',
                "last-modified": "Fri, 18 Dec 2026 09:00:00 GMT",
              },
            });
          }
          return new Response(htmlPage("Giá vàng biến động", ARTICLE_B), {
            status: 200,
            headers: {
              "content-type": "text/html; charset=utf-8",
              etag: '"b1"',
              "last-modified": "Thu, 17 Dec 2026 09:00:00 GMT",
            },
          });
        }
        return baseFetch(input, init);
      },
    );
    const now = () => new Date("2026-12-18T12:00:00Z");
    const outcome1 = await runScan(db, scan1.id, {
      ...makeDeps(llm, fetchImpl),
      now,
      skipBroaden: true,
    });
    expect(outcome1.status).toBe("done");
    const firstDocs = db
      .select()
      .from(schema.tsDocuments)
      .orderBy(schema.tsDocuments.id)
      .all();
    expect(firstDocs.map((d) => d.etag).sort()).toEqual(['"a1"', '"b1"']);
    expect(seenConditional["gold-a"]).toBeNull();

    const scan2 = db
      .insert(schema.tsScans)
      .values({
        topicId: topic.id,
        trigger: "manual",
        requestedBy: "owner-1",
        status: "queued",
      })
      .returning()
      .get();
    const outcome2 = await runScan(db, scan2.id, {
      ...makeDeps(llm, fetchImpl),
      now,
      skipBroaden: true,
    });
    expect(outcome2.status).toBe("done");
    expect(outcome2.counts.revalidated_updated).toBe(1);
    expect(outcome2.counts.revalidation_not_modified).toBe(1);
    expect(seenConditional["gold-a"]).toBe('"a1"');
    expect(seenConditional["gold-b"]).toBe('"b1"');
    const docs = db
      .select()
      .from(schema.tsDocuments)
      .orderBy(schema.tsDocuments.id)
      .all();
    const goldA = docs.find((d) => d.canonicalUrl.includes("gold-a"))!;
    const goldB = docs.find((d) => d.canonicalUrl.includes("gold-b"))!;
    expect(goldA.text).toContain(ARTICLE_A);
    expect(goldA.etag).toBe('"a1"');
    expect(goldB.text).toContain("đã được cập nhật mới");
    expect(goldB.etag).toBe('"b2"');
    expect(goldB.lastModified).toBe("Fri, 18 Dec 2026 09:00:00 GMT");
    const secondScanDocs = db
      .select()
      .from(schema.tsScanDocuments)
      .where(eq(schema.tsScanDocuments.scanId, scan2.id))
      .all();
    expect(secondScanDocs).toHaveLength(1);
    expect(secondScanDocs[0].documentId).toBe(goldB.id);
    expect(secondScanDocs[0].changeKind).toBe("updated");
    const snapA = db
      .select()
      .from(schema.tsDocumentSnapshots)
      .where(eq(schema.tsDocumentSnapshots.documentId, goldA.id))
      .all();
    const snapB = db
      .select()
      .from(schema.tsDocumentSnapshots)
      .where(eq(schema.tsDocumentSnapshots.documentId, goldB.id))
      .all();
    expect(snapA).toHaveLength(1);
    expect(snapB).toHaveLength(2);
    expect(snapB.map((s) => s.version).sort()).toEqual([1, 2]);
  });

  it("filters candidates outside the topic time window", async () => {
    const topic = await seedTopic(db);
    // Old pubDate is outside the 7d window relative to any future run date
    db.update(schema.tsTopics)
      .set({ timeWindow: "24h" })
      .where(eq(schema.tsTopics.id, topic.id))
      .run();
    const scan = db
      .insert(schema.tsScans)
      .values({
        topicId: topic.id,
        trigger: "manual",
        requestedBy: "owner-1",
        status: "queued",
      })
      .returning()
      .get();
    const llm = llmFetch();
    const fetchImpl = scanFetch(llm);
    const outcome = await runScan(db, scan.id, {
      ...makeDeps(llm, fetchImpl),
      skipBroaden: true,
    });
    expect(outcome.status).toBe("insufficient_data");
    expect(db.select().from(schema.tsDocuments).all().length).toBe(0);
    const done = db
      .select()
      .from(schema.tsScans)
      .where(eq(schema.tsScans.id, scan.id))
      .get()!;
    expect(Number(done.counts.candidates)).toBeGreaterThan(0);
  });

  it("deduplicates fetched articles with identical content hash across URLs", async () => {
    const topic = await seedTopic(db);
    const scan = db
      .insert(schema.tsScans)
      .values({
        topicId: topic.id,
        trigger: "manual",
        requestedBy: "owner-1",
        status: "queued",
      })
      .returning()
      .get();
    const llm = llmFetch();
    const baseFetch = scanFetch(llm);
    const nowDate = new Date();
    const pub = nowDate.toUTCString();
    const rss = `<?xml version="1.0"?><rss><channel>
  <item><title>Giá vàng SJC tăng mạnh - Báo A</title><link>https://news.example.com/gold-a</link><description>Giá vàng hôm nay</description><pubDate>${pub}</pubDate><source>Báo A</source></item>
  <item><title>Giá vàng SJC tăng mạnh - Báo C</title><link>https://news.example.net/gold-c</link><description>Giá vàng hôm nay</description><pubDate>${pub}</pubDate><source>Báo C</source></item>
  </channel></rss>`;
    const fetchImpl = vi.fn(
      async (input: string | URL | Request, init?: RequestInit) => {
        const url =
          typeof input === "string"
            ? input
            : input instanceof URL
              ? input.toString()
              : input.url;
        if (url.includes("news.google.com/rss/search")) {
          return new Response(rss, {
            status: 200,
            headers: { "content-type": "application/rss+xml" },
          });
        }
        if (url.includes("news.example.com/gold-a")) {
          return new Response(htmlPage("Giá vàng SJC tăng mạnh", ARTICLE_A), {
            status: 200,
            headers: { "content-type": "text/html; charset=utf-8" },
          });
        }
        if (url.includes("news.example.net/gold-c")) {
          return new Response(htmlPage("Giá vàng SJC tăng mạnh", ARTICLE_A), {
            status: 200,
            headers: { "content-type": "text/html; charset=utf-8" },
          });
        }
        return baseFetch(input, init);
      },
    );
    const outcome = await runScan(db, scan.id, {
      ...makeDeps(llm, fetchImpl as unknown as ReturnType<typeof scanFetch>),
      skipBroaden: true,
    });
    expect(outcome.status).not.toBe("failed");
    expect(db.select().from(schema.tsDocuments).all().length).toBe(1);
    const done = db
      .select()
      .from(schema.tsScans)
      .where(eq(schema.tsScans.id, scan.id))
      .get()!;
    expect(Number(done.counts.content_hash_duplicates)).toBeGreaterThanOrEqual(
      1,
    );
  });

  it("records paid Apify runs with scan context, header auth and per-run cost", async () => {
    db.insert(schema.tsSourceConfigs)
      .values({ name: "apify", enabled: true, config: {} })
      .run();
    db.insert(schema.tsSourcePrices)
      .values({ source: "apify", unitCostUsd: 0.5 })
      .run();
    vi.stubEnv("APIFY_ACTOR_ID", "apify~test-actor");
    const topic = await seedTopic(db);
    const scan = db
      .insert(schema.tsScans)
      .values({
        topicId: topic.id,
        trigger: "manual",
        requestedBy: "owner-1",
        status: "queued",
      })
      .returning()
      .get();
    const llm = llmFetch();
    const base = scanFetch(llm);
    const apifyCalls: { url: string; headers: Record<string, string> }[] = [];
    const fetchImpl = vi.fn(
      async (input: string | URL | Request, init?: RequestInit) => {
        const url =
          typeof input === "string"
            ? input
            : input instanceof URL
              ? input.toString()
              : input.url;
        if (url.includes("api.apify.com")) {
          apifyCalls.push({
            url,
            headers: (init?.headers ?? {}) as Record<string, string>,
          });
          return jsonResponse([
            {
              url: "https://news.example.com/gold-a",
              text: "Giá vàng SJC hôm nay tăng mạnh",
            },
          ]);
        }
        return base(input, init);
      },
    );
    try {
      const outcome = await runScan(db, scan.id, {
        ...makeDeps(llm, fetchImpl as unknown as ReturnType<typeof scanFetch>),
        skipBroaden: true,
        apifyToken: "secret-token",
      });
      expect(outcome.status).toBe("done");
      const apifyUsage = db
        .select()
        .from(schema.tsUsage)
        .where(
          and(
            eq(schema.tsUsage.kind, "source"),
            eq(schema.tsUsage.provider, "apify"),
          ),
        )
        .all();
      expect(apifyUsage.length).toBe(1);
      expect(apifyUsage[0].costUsd).toBeCloseTo(1.0, 6);
      expect(apifyUsage[0].userId).toBe("owner-1");
      expect(apifyUsage[0].topicId).toBe(topic.id);
      expect(apifyUsage[0].scanId).toBe(scan.id);
      expect(apifyCalls.length).toBe(2);
      for (const call of apifyCalls) {
        expect(call.url).not.toContain("secret-token");
        expect(call.url).not.toContain("token=");
        expect(call.headers.authorization).toBe("Bearer secret-token");
      }
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it("blocks the scan when the monthly budget is exhausted", async () => {
    await setSetting(db, BUDGET_KEY, 0);
    recordUsageSync(db, {
      kind: "llm",
      provider: "test",
      step: "scan",
      costUsd: 0.01,
    });
    const topic = await seedTopic(db);
    const scan = db
      .insert(schema.tsScans)
      .values({
        topicId: topic.id,
        trigger: "manual",
        requestedBy: "owner-1",
        status: "queued",
      })
      .returning()
      .get();
    const llm = llmFetch();
    const fetchImpl = scanFetch(llm);
    const outcome = await runScan(db, scan.id, makeDeps(llm, fetchImpl));
    expect(outcome.status).toBe("failed");
    expect(outcome.error).toBe(BUDGET_EXHAUSTED);
    expect(llm.mock.calls.length).toBe(0);
    const failed = db
      .select()
      .from(schema.tsScans)
      .where(eq(schema.tsScans.id, scan.id))
      .get()!;
    expect(failed.error).toBe(BUDGET_EXHAUSTED);
    const budgetNotif = db
      .select()
      .from(schema.tsNotifications)
      .all()
      .filter((n) => n.kind === "budget_alert");
    expect(budgetNotif.length).toBeGreaterThanOrEqual(1);
  });

  it("generates timeline/viewpoints/article formats from the scan claims", async () => {
    const topic = await seedTopic(db);
    const scan = db
      .insert(schema.tsScans)
      .values({
        topicId: topic.id,
        trigger: "manual",
        requestedBy: "owner-1",
        status: "queued",
      })
      .returning()
      .get();
    const llm = llmFetch();
    const fetchImpl = scanFetch(llm);
    await runScan(db, scan.id, {
      ...makeDeps(llm, fetchImpl),
      skipBroaden: true,
    });
    for (const format of ["timeline", "viewpoints", "article"] as const) {
      const result = await generateFormat(db, {
        scanId: scan.id,
        format,
        userId: "owner-1",
        deps: {
          endpoint: "http://llm.test/v1/chat/completions",
          apiKey: "test",
          model: "test-model",
          fetchImpl: llm as unknown as typeof fetch,
        },
      });
      expect(result.format).toBe(format);
      expect(result.model).toBe("test-model");
    }
    const stored = db
      .select()
      .from(schema.tsSummaries)
      .where(eq(schema.tsSummaries.scanId, scan.id))
      .all();
    expect(stored.map((s) => s.format).sort()).toEqual([
      "article",
      "key_points",
      "timeline",
      "viewpoints",
    ]);
    // cached: calling again does not call LLM
    const before = llm.mock.calls.length;
    await generateFormat(db, {
      scanId: scan.id,
      format: "timeline",
      userId: "owner-1",
      deps: {
        endpoint: "http://llm.test/v1/chat/completions",
        apiKey: "test",
        model: "test-model",
        fetchImpl: llm as unknown as typeof fetch,
      },
    });
    expect(llm.mock.calls.length).toBe(before);
  });

  it("saves sources, pins snapshots, enforces share-via-topic ACL and annotations", async () => {
    const topic = await seedTopic(db);
    const scan = db
      .insert(schema.tsScans)
      .values({
        topicId: topic.id,
        trigger: "manual",
        requestedBy: "owner-1",
        status: "queued",
      })
      .returning()
      .get();
    const llm = llmFetch();
    const fetchImpl = scanFetch(llm);
    await runScan(db, scan.id, {
      ...makeDeps(llm, fetchImpl),
      skipBroaden: true,
    });
    const doc = db
      .select()
      .from(schema.tsDocuments)
      .orderBy(schema.tsDocuments.id)
      .get()!;
    const ownerSaved = createSavedSource(
      db,
      { id: "owner-1" },
      { documentId: doc.id, topicId: topic.id, visibility: "private" },
    );
    expect(ownerSaved.created).toBe(true);
    expect(ownerSaved.saved.sharedTopicId).toBeNull();
    // Other user cannot read private saved or snapshot or create saved
    expect(() =>
      getSavedSource(db, { id: "other-1" }, ownerSaved.saved.id),
    ).toThrow(/Không tìm thấy/);
    expect(() =>
      readSnapshot(db, { id: "other-1" }, ownerSaved.saved.snapshotId, doc.id),
    ).toThrow(/Không tìm thấy/);
    expect(() =>
      createSavedSource(
        db,
        { id: "other-1" },
        { documentId: doc.id, topicId: topic.id },
      ),
    ).toThrow(/Không tìm thấy chủ đề/);
    // Share topic with sharee; sharee saves -> shared-via-topic, owner still private
    topicService.setShares(db, { id: "owner-1" }, topic.id, ["sharee-1"]);
    const shareeSaved = createSavedSource(
      db,
      { id: "sharee-1" },
      { documentId: doc.id, topicId: topic.id, visibility: "private" },
    );
    expect(shareeSaved.created).toBe(true);
    expect(shareeSaved.saved.sharedTopicId).toBe(topic.id);
    expect(listSavedSources(db, { id: "sharee-1" }).items.length).toBe(1);
    expect(listSavedSources(db, { id: "owner-1" }).items.length).toBe(1);
    expect(listSavedSources(db, { id: "other-1" }).items.length).toBe(0);
    const snap = readSnapshot(
      db,
      { id: "sharee-1" },
      shareeSaved.saved.snapshotId,
      doc.id,
    );
    expect(snap.text).toContain("Giá vàng");
    expect(() =>
      getSavedSource(db, { id: "other-1" }, shareeSaved.saved.id),
    ).toThrow(/Không tìm thấy/);
    // Sharee cannot modify owner saved or create annotations on it
    expect(() =>
      createAnnotation(
        db,
        { id: "sharee-1" },
        {
          savedSourceId: ownerSaved.saved.id,
          documentId: doc.id,
          kind: "note",
          body: "x",
        },
      ),
    ).toThrow(/Không tìm thấy/);
    const note = createAnnotation(
      db,
      { id: "owner-1" },
      {
        savedSourceId: ownerSaved.saved.id,
        documentId: doc.id,
        kind: "note",
        body: "Ghi chú của tôi",
      },
    );
    expect(note.kind).toBe("note");
    const hl = createAnnotation(
      db,
      { id: "owner-1" },
      {
        savedSourceId: ownerSaved.saved.id,
        documentId: doc.id,
        kind: "highlight",
        body: "",
        quote: "Giá vàng",
        charStart: 0,
        charEnd: 8,
      },
    );
    expect(hl.kind).toBe("highlight");
    expect(() => deleteAnnotation(db, { id: "sharee-1" }, hl.id)).toThrow(
      /Không tìm thấy/,
    );
    const detail = getSavedSource(db, { id: "owner-1" }, ownerSaved.saved.id);
    expect(detail.annotations.length).toBe(2);
    // Copy topic for sharee creates own topic; other cannot copy
    const copy = topicService.copyTopic(db, { id: "sharee-1" }, topic.id);
    expect(copy.ownerId).toBe("sharee-1");
    expect(copy.mode).toBe("once");
    expect(() =>
      topicService.copyTopic(db, { id: "other-1" }, topic.id),
    ).toThrow(/Không tìm thấy/);
    // Delete saved is soft and hides it
    deleteSavedSource(db, { id: "owner-1" }, ownerSaved.saved.id);
    expect(() =>
      getSavedSource(db, { id: "owner-1" }, ownerSaved.saved.id),
    ).toThrow(/Không tìm thấy/);
  });

  it("searches Vietnamese with and without diacritics and respects visibility", async () => {
    const topic = await seedTopic(db);
    const scan = db
      .insert(schema.tsScans)
      .values({
        topicId: topic.id,
        trigger: "manual",
        requestedBy: "owner-1",
        status: "queued",
      })
      .returning()
      .get();
    const llm = llmFetch();
    const fetchImpl = scanFetch(llm);
    await runScan(db, scan.id, {
      ...makeDeps(llm, fetchImpl),
      skipBroaden: true,
    });
    const hits = searchTopicScanner(db, "owner-1", "gia vang");
    expect(hits.some((h) => h.type === "topic")).toBe(true);
    expect(hits.some((h) => h.type === "document")).toBe(true);
    expect(hits.some((h) => h.type === "topic")).toBe(true);
    expect(
      searchTopicScanner(db, "owner-1", "diễn biến").some(
        (h) => h.type === "summary",
      ),
    ).toBe(true);
    expect(
      searchTopicScanner(db, "owner-1", "giá vàng").length,
    ).toBeGreaterThan(0);
    expect(searchTopicScanner(db, "other-1", "gia vang")).toEqual([]);
    topicService.setShares(db, { id: "owner-1" }, topic.id, ["sharee-1"]);
    expect(
      searchTopicScanner(db, "sharee-1", "gia vang").some(
        (h) => h.type === "topic",
      ),
    ).toBe(true);
  });

  it("rejects SSRF targets and blocks redirects to private addresses", async () => {
    await expect(assertPublicUrl("http://127.0.0.1/")).rejects.toThrow(
      /nội bộ/,
    );
    await expect(assertPublicUrl("http://localhost:3000")).rejects.toThrow(
      /nội bộ/,
    );
    await expect(assertPublicUrl("file:///etc/passwd")).rejects.toThrow(
      /http\/https/,
    );
    await expect(
      assertPublicUrl("http://169.254.169.254/latest/meta-data"),
    ).rejects.toThrow(/nội bộ/);
    await expect(assertPublicUrl("http://[::1]/")).rejects.toThrow(/nội bộ/);
    const fakeFetch = vi.fn(
      async () =>
        new Response(null, {
          status: 302,
          headers: { location: "http://127.0.0.1/secret" },
        }),
    );
    await expect(
      safeFetchText("https://example.com/start", {
        fetchImpl: fakeFetch as unknown as typeof fetch,
      }),
    ).rejects.toThrow(/nội bộ/);
  });
});

describe("summary verification rules", () => {
  const refs: Record<number, RefInfo> = {
    1: {
      refNo: 1,
      domain: "a.vn",
      isSocial: false,
      isVideo: false,
      evidence: ["Giá tăng 2,1 triệu đồng"],
      publishedAt: new Date("2026-12-16T00:00:00Z"),
      firstSeenAt: new Date(),
      dateOnly: false,
    },
    2: {
      refNo: 2,
      domain: "b.vn",
      isSocial: false,
      isVideo: false,
      evidence: ["Giá tăng 2,1 triệu đồng"],
      publishedAt: null,
      firstSeenAt: new Date(),
      dateOnly: false,
    },
    3: {
      refNo: 3,
      domain: "facebook.com",
      isSocial: true,
      isVideo: false,
      evidence: ["Người dân bàn tán sôi nổi"],
      publishedAt: null,
      firstSeenAt: new Date(),
      dateOnly: false,
    },
  };

  it("labels single-source bullets unverified, two-source verified, social-only opinion", () => {
    const bullets = [
      {
        text: "Giá tăng 2,1 triệu đồng [1]",
        refs: [1],
        section: "Tổng quan",
        head: "Giá",
        labels: [],
      },
      {
        text: "Giá tăng 2,1 triệu đồng [1][2]",
        refs: [1, 2],
        section: "Tổng quan",
        head: "Giá",
        labels: [],
      },
      {
        text: "Dư luận trên mạng xã hội: người dân bàn tán [3]",
        refs: [3],
        section: "Dư luận",
        head: "",
        labels: [],
      },
    ];
    const problems = verifyBullets(bullets, refs);
    expect(problems).toEqual([]);
    const labelled = applyLabels(bullets, refs, problems);
    expect(labelled[0].labels).toContain("unverified");
    expect(labelled[1].labels).not.toContain("unverified");
    expect(labelled[2].labels).toContain("opinion");
  });

  it("flags number mismatches and drops bullets with missing/unknown refs in reduce", async () => {
    const db = freshDb();
    await setSetting(db, BUDGET_KEY, 100);
    db.insert(schema.tsModelPrices)
      .values({ model: "test-model", inputUsdPer1m: 1, outputUsdPer1m: 2 })
      .run();
    let call = 0;
    const fake = vi.fn(async () => {
      call++;
      return jsonResponse({
        choices: [
          {
            message: {
              content: JSON.stringify({
                bullets: [
                  {
                    text: "Giá tăng 9,9 triệu đồng [1]",
                    refs: [1],
                    section: "Tổng quan",
                    head: "Giá",
                  },
                  {
                    text: "Không có nguồn",
                    refs: [],
                    section: "Khác",
                    head: "Khác",
                  },
                  {
                    text: "Nguồn lạ [99]",
                    refs: [99],
                    section: "Khác",
                    head: "Khác",
                  },
                ],
              }),
            },
            finish_reason: "stop",
          },
        ],
        usage: { prompt_tokens: 10, completion_tokens: 10 },
      });
    });
    const result = await summarizeAndVerify(
      db,
      {
        title: "Giá vàng",
        summary: "",
        entities: [],
        queries: ["vi:giá vàng"],
        exclude_terms: [],
        input_fetch_failed: false,
      },
      {
        1: [
          {
            text: "Giá tăng",
            evidence: ["Giá tăng 2,1 triệu đồng"],
            numbers: [],
            event_date: null,
            kind: "fact",
          },
        ],
      },
      { 1: refs[1] },
      {
        window: "7d",
        ctx: { userId: "owner-1" },
        deps: {
          endpoint: "http://llm.test/v1/chat/completions",
          apiKey: "x",
          model: "test-model",
          fetchImpl: fake as unknown as typeof fetch,
        },
      },
    );
    expect(result.bullets.length).toBe(1);
    expect(result.bullets[0].labels).toContain("number_mismatch");
    expect(result.problems.some((p) => p.kind === "number_mismatch")).toBe(
      true,
    );
    expect(call).toBe(2); // retry once on problems
  });
});

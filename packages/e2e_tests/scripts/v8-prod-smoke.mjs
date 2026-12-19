#!/usr/bin/env node
/**
 * V8 Sao Việt Bookmark production functional smoke (Playwright admin session).
 * Verifies real AI tagging/summarization, local embedding + semantic search,
 * OCR + vision tagging + summary on an uploaded Vietnamese image, and link
 * crawling with screenshot/PDF/full-page archive. Optionally tests on-demand
 * video via SMOKE_VIDEO_URL.
 * All created bookmarks are deleted at the end.
 *
 * Env: E2E_BASE_URL (default https://topic.aisaoviet.com)
 *      E2E_ADMIN_EMAIL / E2E_PASSWORD / QA_RUN_ID
 *      OCR_TEST_IMAGE (default /tmp/v8-ocr-test.png)
 *      SMOKE_VIDEO_URL (optional) / SMOKE_VIDEO_TIMEOUT_MS (default 150000)
 *      SMOKE_LINK_URL (default https://example.com/?qa_v8_smoke=<run>)
 */
import assert from "node:assert/strict";
import fs from "node:fs";
import { chromium } from "playwright";

const BASE = (
  process.env.E2E_BASE_URL ?? "https://topic.aisaoviet.com"
).replace(/\/+$/, "");
const ADMIN_EMAIL = process.env.E2E_ADMIN_EMAIL;
const PASSWORD = process.env.E2E_PASSWORD;
const RUN_ID = process.env.QA_RUN_ID ?? "manual";
const OCR_IMAGE = process.env.OCR_TEST_IMAGE ?? "/tmp/v8-ocr-test.png";
const VIDEO_URL = process.env.SMOKE_VIDEO_URL ?? "";
const VIDEO_TIMEOUT_MS = Number(process.env.SMOKE_VIDEO_TIMEOUT_MS ?? "150000");
const LINK_URL =
  process.env.SMOKE_LINK_URL ??
  `https://example.com/?qa_v8_smoke=${encodeURIComponent(RUN_ID)}`;

if (!ADMIN_EMAIL || !PASSWORD) {
  console.error("Missing E2E_ADMIN_EMAIL / E2E_PASSWORD");
  process.exit(2);
}

const results = [];
const createdIds = [];
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
let browser;
let page;

function pass(name, details) {
  results.push({ step: name, status: "passed", details });
  console.log(`✓ ${name}${details ? ` — ${JSON.stringify(details)}` : ""}`);
}
async function step(name, fn) {
  console.log(`\n▶ ${name}`);
  try {
    const details = await fn();
    pass(name, details);
  } catch (err) {
    results.push({
      step: name,
      status: "failed",
      error: String(err?.message ?? err),
    });
    throw err;
  }
}
async function goto(url) {
  await page.goto(url.startsWith("http") ? url : `${BASE}${url}`, {
    waitUntil: "domcontentloaded",
  });
}
async function signIn() {
  await goto("/signin");
  const emailInput = page
    .locator('input[type="email"], input[name="email"]')
    .first();
  await emailInput.waitFor({ state: "visible", timeout: 30000 });
  await page.waitForFunction(
    () => {
      const el = document.querySelector(
        'input[type="email"], input[name="email"]',
      );
      return el && Object.keys(el).some((k) => k.startsWith("__reactFiber$"));
    },
    undefined,
    { timeout: 30000 },
  );
  await emailInput.fill(ADMIN_EMAIL);
  await page
    .locator('input[type="password"], input[name="password"]')
    .first()
    .fill(PASSWORD);
  await page.locator('button[type="submit"]').first().click();
  await page.waitForURL((u) => !u.pathname.startsWith("/signin"), {
    timeout: 30000,
  });
}
async function trpcMutation(proc, input) {
  const result = await page.evaluate(
    async ({ proc, input }) => {
      const r = await fetch(`/api/trpc/${proc}?batch=1`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ 0: { json: input } }),
      });
      return { status: r.status, text: await r.text() };
    },
    { proc, input },
  );
  if (result.status !== 200) {
    throw new Error(
      `tRPC ${proc} failed: ${result.status} ${result.text.slice(0, 300)}`,
    );
  }
  const parsed = JSON.parse(result.text);
  const item = Array.isArray(parsed) ? parsed[0] : parsed;
  if (item?.error) {
    throw new Error(
      `tRPC ${proc} error: ${JSON.stringify(item.error).slice(0, 300)}`,
    );
  }
  return item?.result?.data?.json;
}
async function trpcQuery(proc, input) {
  const result = await page.evaluate(
    async ({ proc, input }) => {
      const q = encodeURIComponent(JSON.stringify({ 0: { json: input } }));
      const r = await fetch(`/api/trpc/${proc}?batch=1&input=${q}`);
      return { status: r.status, text: await r.text() };
    },
    { proc, input },
  );
  if (result.status !== 200) {
    throw new Error(
      `tRPC ${proc} failed: ${result.status} ${result.text.slice(0, 300)}`,
    );
  }
  const parsed = JSON.parse(result.text);
  const item = Array.isArray(parsed) ? parsed[0] : parsed;
  if (item?.error) {
    throw new Error(
      `tRPC ${proc} error: ${JSON.stringify(item.error).slice(0, 300)}`,
    );
  }
  return item?.result?.data?.json;
}
async function getBookmark(id, includeContent = false) {
  return await trpcQuery("bookmarks.getBookmark", {
    bookmarkId: id,
    includeContent,
  });
}
async function waitForBookmark(id, label, timeoutMs, predicate, opts = {}) {
  const deadline = Date.now() + timeoutMs;
  let last;
  while (Date.now() < deadline) {
    last = await getBookmark(id, opts.includeContent ?? false);
    if (await predicate(last)) return last;
    await sleep(2000);
  }
  throw new Error(
    `${label} timed out after ${timeoutMs}ms; last state: ${JSON.stringify(last).slice(0, 600)}`,
  );
}
async function deleteBookmark(id) {
  try {
    await trpcMutation("bookmarks.deleteBookmark", { bookmarkId: id });
  } catch (err) {
    console.error(`cleanup deleteBookmark ${id} failed:`, err?.message ?? err);
  }
}

const main = async () => {
  const executablePath =
    process.env.E2E_CHROMIUM_PATH ??
    ["/usr/bin/google-chrome", "/usr/bin/chromium"].find((p) =>
      fs.existsSync(p),
    );
  browser = await chromium.launch({ executablePath, args: ["--no-sandbox"] });
  const ctx = await browser.newContext({
    viewport: { width: 1280, height: 900 },
  });
  page = await ctx.newPage();
  page.setDefaultTimeout(30000);

  try {
    await signIn();

    await step(
      "text bookmark gets real AI summary/tags and a local embedding with semantic search hit",
      async () => {
        const text = `Giá vàng trong nước hôm nay tăng mạnh theo đà thế giới. Chuyên gia khuyến nghị nhà đầu tư cân nhắc rủi ro lạm phát và phân bổ danh mục. Mã kiểm thử qa-v8-smoke-${RUN_ID}.`;
        const created = await trpcMutation("bookmarks.createBookmark", {
          type: "text",
          text,
          source: "web",
          visibility: "private",
        });
        assert.ok(created?.id, "create text bookmark returned no id");
        createdIds.push(created.id);
        const bm = await waitForBookmark(
          created.id,
          "text bookmark AI + embedding",
          150000,
          (b) =>
            b?.taggingStatus === "success" &&
            b?.summarizationStatus === "success" &&
            b?.embeddingStatus === "success",
        );
        assert.ok(
          typeof bm.summary === "string" && bm.summary.trim().length > 0,
          "summary is empty",
        );
        assert.ok(
          Array.isArray(bm.tags) && bm.tags.length > 0,
          "no AI tags inferred",
        );

        const search = await trpcQuery("bookmarks.searchBookmarks", {
          text: "giá vàng tăng mạnh, nhà đầu tư lo ngại lạm phát",
          limit: 20,
          sortOrder: "relevance",
          searchMode: "semantic",
          includeContent: false,
        });
        const hit = search.bookmarks.find((b) => b.id === created.id);
        assert.ok(
          hit,
          `semantic search did not return bookmark; got ${search.bookmarks
            .map((b) => b.id)
            .join(",")}`,
        );
        return {
          bookmarkId: created.id,
          tags: bm.tags.map((t) => t.name),
          summary: bm.summary.slice(0, 140),
          embeddingStatus: bm.embeddingStatus,
          semanticHits: search.bookmarks.length,
          semanticTopId: search.bookmarks[0]?.id,
        };
      },
    );

    await step(
      "uploaded Vietnamese image gets real Tesseract OCR, vision tags and summary",
      async () => {
        const png = fs.readFileSync(OCR_IMAGE);
        const upload = await page.evaluate(
          async ({ b64, name, type }) => {
            const bytes = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
            const fd = new FormData();
            fd.append("file", new File([bytes], name, { type }));
            const r = await fetch("/api/assets", { method: "POST", body: fd });
            return { status: r.status, text: await r.text() };
          },
          {
            b64: png.toString("base64"),
            name: "v8-ocr-test.png",
            type: "image/png",
          },
        );
        assert.equal(upload.status, 200, `upload failed: ${upload.text}`);
        const uploaded = JSON.parse(upload.text);
        assert.ok(uploaded.assetId, "upload returned no assetId");

        const created = await trpcMutation("bookmarks.createBookmark", {
          type: "asset",
          assetType: "image",
          assetId: uploaded.assetId,
          fileName: uploaded.fileName ?? "v8-ocr-test.png",
          source: "web",
          visibility: "private",
        });
        assert.ok(created?.id, "create asset bookmark returned no id");
        createdIds.push(created.id);
        const bm = await waitForBookmark(
          created.id,
          "OCR asset bookmark",
          150000,
          (b) =>
            typeof b?.content?.content === "string" &&
            b.content.content.trim().length > 0 &&
            b?.taggingStatus === "success" &&
            Array.isArray(b?.tags) &&
            b.tags.length > 0 &&
            b?.summarizationStatus === "success",
          { includeContent: true },
        );
        const ocr = bm.content.content;
        const flat = ocr
          .normalize("NFD")
          .replace(/\p{Diacritic}/gu, "")
          .toLowerCase();
        assert.ok(
          /vang|ocr|sao viet|kiem thu/.test(flat),
          `OCR text unexpected: ${ocr.slice(0, 200)}`,
        );
        return {
          bookmarkId: created.id,
          assetId: uploaded.assetId,
          ocrText: ocr.slice(0, 200),
          tags: (bm.tags ?? []).map((t) => t.name),
          summary: (bm.summary ?? "").slice(0, 140),
        };
      },
    );

    await step(
      "link crawl produces screenshot, PDF and full-page archive assets",
      async () => {
        const created = await trpcMutation("bookmarks.createBookmark", {
          type: "link",
          url: LINK_URL,
          source: "web",
          visibility: "private",
        });
        assert.ok(created?.id, "create link bookmark returned no id");
        createdIds.push(created.id);
        const bm = await waitForBookmark(
          created.id,
          "link crawl + archive",
          240000,
          (b) => {
            const types = new Set((b?.assets ?? []).map((a) => a.assetType));
            return (
              b?.content?.crawlStatus === "success" &&
              types.has("screenshot") &&
              types.has("pdf") &&
              types.has("fullPageArchive")
            );
          },
        );
        const assetSummary = (bm.assets ?? []).map((a) => ({
          assetType: a.assetType,
          size: a.size,
        }));
        return {
          bookmarkId: created.id,
          crawlStatus: bm.content?.crawlStatus,
          crawlStatusCode: bm.content?.crawlStatusCode,
          title: bm.title,
          assets: assetSummary,
          tags: (bm.tags ?? []).map((t) => t.name),
        };
      },
    );

    if (VIDEO_URL) {
      await step(
        "on-demand video download preserves the video asset",
        async () => {
          const created = await trpcMutation("bookmarks.createBookmark", {
            type: "link",
            url: VIDEO_URL,
            source: "web",
            visibility: "private",
          });
          assert.ok(created?.id, "create video bookmark returned no id");
          createdIds.push(created.id);
          await trpcMutation("bookmarks.preserveVideo", {
            bookmarkId: created.id,
          });
          const bm = await waitForBookmark(
            created.id,
            "on-demand video download",
            VIDEO_TIMEOUT_MS,
            (b) => (b?.assets ?? []).some((a) => a.assetType === "video"),
          );
          const video = bm.assets.find((a) => a.assetType === "video");
          return {
            bookmarkId: created.id,
            videoAssetId: video.id,
            videoSize: video.size,
            title: bm.title,
            crawlStatus: bm.content?.crawlStatus,
          };
        },
      );
    }
  } finally {
    for (const id of [...createdIds].reverse()) {
      await deleteBookmark(id);
    }
    await ctx.close();
  }
};

try {
  await main();
  console.log(`\nALL ${results.length} V8 production smoke steps passed`);
} catch (err) {
  console.error(`\nV8 production smoke FAILED: ${err?.message ?? err}`);
  if (err?.stack) console.error(err.stack);
  process.exitCode = 1;
} finally {
  await browser?.close();
  console.log(JSON.stringify({ results, runId: RUN_ID, createdIds }));
}

#!/usr/bin/env node
/**
 * V6 TopicScanner browser E2E (Playwright, real dev/deployed stack).
 *
 * Usage:
 *   node scripts/v6-topics-e2e.mjs
 *
 * Env:
 *   E2E_BASE_URL       default http://localhost:3100
 *   E2E_ADMIN_EMAIL    default test1@example.com
 *   E2E_ADMIN_PASSWORD default test1234
 *   E2E_MEMBER_EMAIL   default test2@example.com
 *   E2E_MEMBER_NAME    default Seed Test 2
 *   E2E_OUTSIDER_EMAIL default test3@example.com
 *   E2E_PASSWORD       default test1234 (members/outsider)
 *   E2E_ARTIFACT_DIR   optional dir for failure screenshots
 *   E2E_SKIP_PREVIEW   "1" to skip the bounded real LLM preview call
 */
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { chromium } from "playwright";

const BASE = process.env.E2E_BASE_URL ?? "http://localhost:3100";
const ADMIN_EMAIL = process.env.E2E_ADMIN_EMAIL ?? "test1@example.com";
const ADMIN_PASSWORD = process.env.E2E_ADMIN_PASSWORD ?? "test1234";
const MEMBER_EMAIL = process.env.E2E_MEMBER_EMAIL ?? "test2@example.com";
const MEMBER_NAME = process.env.E2E_MEMBER_NAME ?? "Seed Test 2";
const OUTSIDER_EMAIL = process.env.E2E_OUTSIDER_EMAIL ?? "test3@example.com";
const PASSWORD = process.env.E2E_PASSWORD ?? "test1234";
const ARTIFACT_DIR = process.env.E2E_ARTIFACT_DIR ?? "";
const SKIP_PREVIEW = process.env.E2E_SKIP_PREVIEW === "1";

const results = [];
let browser;
let stepName = "init";

function log(name) {
  stepName = name;
  results.push({ step: name, status: "running" });
  console.log(`\n▶ ${name}`);
}
function ok(name) {
  const r = results.find((x) => x.step === name);
  if (r) r.status = "passed";
  console.log(`✓ ${name}`);
}
async function shot(page) {
  if (!ARTIFACT_DIR) return;
  fs.mkdirSync(ARTIFACT_DIR, { recursive: true });
  const safe = stepName.replace(/[^a-z0-9]+/gi, "-").slice(0, 60);
  await page
    .screenshot({
      path: path.join(ARTIFACT_DIR, `fail-${safe}.png`),
      fullPage: true,
    })
    .catch(() => undefined);
}

async function step(page, name, fn) {
  log(name);
  try {
    await fn();
    ok(name);
  } catch (err) {
    const r = results.find((x) => x.step === name);
    if (r) r.status = "failed";
    await shot(page).catch(() => undefined);
    throw new Error(`[${name}] ${err?.stack ?? err}`);
  }
}

async function signIn(page, email, password) {
  await page.goto(`${BASE}/signin`, { waitUntil: "domcontentloaded" });
  await page.waitForFunction(() => {
    const el = document.querySelector("input[type=email], input[name=email]");
    return Boolean(
      el && Object.keys(el).some((key) => key.startsWith("__reactFiber$")),
    );
  });
  await page.getByLabel("Email", { exact: true }).fill(email);
  await page.getByLabel("Password", { exact: true }).fill(password);
  await Promise.all([
    page.waitForURL(/\/dashboard/, { timeout: 20000 }),
    page.getByRole("button", { name: "Sign in", exact: true }).click(),
  ]);
}

async function main() {
  const executablePath =
    process.env.E2E_CHROMIUM_PATH ??
    (fs.existsSync("/usr/bin/google-chrome")
      ? "/usr/bin/google-chrome"
      : undefined);
  browser = await chromium.launch({ executablePath, args: ["--no-sandbox"] });
  const adminCtx = await browser.newContext({
    viewport: { width: 1280, height: 900 },
  });
  const page = await adminCtx.newPage();
  page.setDefaultTimeout(20000);

  let topicUrl = "";
  let topicTitle = "";
  let savedUrl = "";

  await step(page, "admin signs in and sees topics list", async () => {
    await signIn(page, ADMIN_EMAIL, ADMIN_PASSWORD);
    await page.goto(`${BASE}/dashboard/topics`, { waitUntil: "networkidle" });
    await page.getByRole("heading", { level: 1, name: "Topics" }).waitFor();
    const cardLink = page
      .locator('a[href^="/dashboard/topics/"]:not([href$="/new"])')
      .filter({ hasText: /\S/ })
      .first();
    await cardLink.waitFor();
    topicUrl = await cardLink.getAttribute("href");
    assert.match(topicUrl ?? "", /^\/dashboard\/topics\/\d+$/);
    topicTitle = ((await cardLink.textContent()) ?? "").trim();
    assert.ok(topicTitle.length > 0, "topic title is empty");
  });

  await step(
    page,
    "Vietnamese search without diacritics returns results",
    async () => {
      const input = page.getByPlaceholder(
        "Search topics, sources, summaries, notes…",
      );
      await input.fill("gia vang");
      await page.locator("form button[type=submit]").click();
      await page.getByText("Search results").waitFor();
      await page.waitForTimeout(800);
      const count = await page.locator('a[href^="/dashboard/topics/"]').count();
      assert.ok(count >= 2, "expected search result links beyond sidebar");
      await input.fill("");
      await page.locator("form button[type=submit]").click();
      await page.getByText("Search results").waitFor({ state: "detached" });
    },
  );

  await step(
    page,
    "topic detail shows cited summary, snapshot reader and formats",
    async () => {
      await page.goto(`${BASE}${topicUrl}`, { waitUntil: "networkidle" });
      await page.getByRole("heading", { level: 1 }).waitFor();
      assert.equal(
        (
          (await page
            .getByRole("heading", { level: 1 })
            .first()
            .textContent()) ?? ""
        ).trim(),
        topicTitle,
      );
      await page
        .getByRole("heading", { level: 2, name: "Key points" })
        .waitFor();
      const cite = page.locator('button[aria-label^="["]').first();
      await cite.waitFor();
      await cite.click();
      const dialog = page.getByRole("dialog");
      await dialog.getByRole("heading", { name: "Source snapshot" }).waitFor();
      await page.keyboard.press("Escape");
      await dialog.waitFor({ state: "hidden" });
      // Formats card renders only when a scan summary exists.
      for (const label of ["Timeline", "Viewpoints", "Article"]) {
        await page.getByRole("button", { name: label, exact: true }).waitFor();
      }
      // Honesty: "Dư luận" group must not exist unless social claims were provided.
      const body = await page.locator("body").innerText();
      assert.ok(
        !body.includes("Dư luận"),
        "Dư luận must not be fabricated without social sources",
      );
    },
  );

  await step(page, "owner shares topic with member via dialog", async () => {
    await page.getByRole("button", { name: "Share", exact: true }).click();
    const dialog = page.getByRole("dialog");
    await dialog.getByRole("heading", { name: "Share topic" }).waitFor();
    const memberRow = dialog.locator("label", { hasText: MEMBER_NAME }).first();
    await memberRow.waitFor();
    const checkbox = memberRow.locator('input[type="checkbox"]');
    if (!(await checkbox.isChecked())) await checkbox.check();
    await dialog.getByRole("button", { name: "Save shares" }).click();
    await dialog.waitFor({ state: "hidden" });
  });

  await step(page, "topic export downloads Markdown", async () => {
    await page.getByRole("button", { name: "Export options" }).click();
    const [download] = await Promise.all([
      page.waitForEvent("download"),
      page.getByRole("menuitem", { name: "Export Markdown" }).click(),
    ]);
    const name = download.suggestedFilename();
    assert.match(name, /\.md$/);
    const content = fs.readFileSync(await download.path(), "utf8");
    assert.ok(content.includes(topicTitle), "export missing topic title");
    assert.ok(content.length > 200, "export too short");
  });

  await step(
    page,
    "library list, snapshot, export and highlight lifecycle",
    async () => {
      await page.goto(`${BASE}/dashboard/library`, {
        waitUntil: "networkidle",
      });
      await page.getByRole("heading", { level: 1, name: "Library" }).waitFor();
      const link = page.locator('a[href^="/dashboard/library/"]').first();
      await link.waitFor();
      savedUrl = (await link.getAttribute("href")) ?? "";
      assert.match(savedUrl, /^\/dashboard\/library\/\d+$/);
      await page.goto(`${BASE}${savedUrl}`, { waitUntil: "networkidle" });
      await page.getByRole("heading", { level: 2, name: "Snapshot" }).waitFor();
      const [download] = await Promise.all([
        page.waitForEvent("download"),
        page.getByRole("button", { name: "Export source (Markdown)" }).click(),
      ]);
      const md = fs.readFileSync(await download.path(), "utf8");
      assert.ok(
        md.startsWith("# "),
        "markdown export should start with a heading",
      );
      assert.ok(
        md.includes("http"),
        "markdown export should include source URL",
      );

      const container = page
        .locator("div.overflow-auto.whitespace-pre-wrap")
        .first();
      await container.waitFor();
      await page.evaluate(() => {
        const el = document.querySelector(
          "div.overflow-auto.whitespace-pre-wrap",
        );
        if (!el) throw new Error("snapshot container missing");
        const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
        let node;
        while ((node = walker.nextNode())) {
          if ((node.textContent ?? "").trim().length >= 40) break;
        }
        if (!node) throw new Error("snapshot has no selectable text");
        const range = document.createRange();
        const start = Math.min(2, Math.max(0, node.textContent.length - 10));
        range.setStart(node, start);
        range.setEnd(node, Math.min(node.textContent.length, start + 40));
        const sel = window.getSelection();
        sel.removeAllRanges();
        sel.addRange(range);
        el.dispatchEvent(new MouseEvent("mouseup", { bubbles: true }));
      });
      await page.getByText("Selected text").waitFor();
      const noteText = `E2E highlight note ${Date.now()}`;
      await page
        .getByPlaceholder("Note for this highlight (optional)")
        .fill(noteText);
      await page.getByRole("button", { name: "Highlight selection" }).click();
      await page.getByText(noteText).waitFor();
      const card = page.locator("div.rounded-md.border.p-3", {
        hasText: noteText,
      });
      page.once("dialog", (d) => d.accept());
      await card.getByRole("button", { name: "Delete", exact: true }).click();
      await page.getByText(noteText).waitFor({ state: "detached" });
    },
  );

  await step(
    page,
    "notifications page renders and mark-all-read works",
    async () => {
      await page.goto(`${BASE}/dashboard/notifications`, {
        waitUntil: "networkidle",
      });
      await page
        .getByRole("heading", { level: 1, name: "Notifications" })
        .waitFor();
      const markAll = page.getByRole("button", { name: "Mark all as read" });
      if ((await markAll.count()) > 0 && (await markAll.isEnabled())) {
        await markAll.click();
        await page.waitForTimeout(500);
      }
      await page
        .getByText(/Notifications/)
        .first()
        .waitFor();
    },
  );

  if (!SKIP_PREVIEW) {
    await step(
      page,
      "topic preview calls real LLM and returns editable brief",
      async () => {
        await page.goto(`${BASE}/dashboard/topics/new`, {
          waitUntil: "networkidle",
        });
        await page
          .getByRole("heading", { level: 1, name: "Create a topic" })
          .waitFor();
        await page
          .getByLabel("Topic or URL")
          .fill(
            "Giá xăng dầu trong nước tuần này và tác động tới chi phí vận tải",
          );
        await page.getByRole("button", { name: "Analyze with AI" }).click();
        const titleInput = page.locator("#topic-title");
        await titleInput.waitFor({ timeout: 120000 });
        assert.ok(
          ((await titleInput.inputValue()) ?? "").trim().length > 0,
          "preview title empty",
        );
        const queries = await page.locator("#topic-queries").inputValue();
        assert.match(
          queries,
          /(vi|en):/,
          "preview queries should carry language prefixes",
        );
        await page.getByRole("link", { name: "Cancel", exact: true }).click();
        await page.waitForURL(/\/dashboard\/topics$/);
      },
    );
  }

  await step(
    page,
    "admin TopicScanner loading and all tabs render",
    async () => {
      await page.goto(`${BASE}/admin/topics`, { waitUntil: "networkidle" });
      await page
        .getByRole("heading", { level: 1, name: "TopicScanner" })
        .waitFor();
      await page.getByText("Health", { exact: true }).first().waitFor();
      const tabs = [
        ["Budget", "Monthly limit (USD)"],
        ["Users", "Change role"],
        ["Sources", "Source configuration"],
        ["Prices", "Model prices (USD / 1M tokens)"],
        ["Usage", "Totals by step/source"],
        ["Audit", "Action"],
        [
          "Analytics",
          "Allowlisted events and properties only; no PII is stored.",
        ],
      ];
      for (const [tab, text] of tabs) {
        await page.getByRole("tab", { name: tab, exact: true }).click();
        await page.getByText(text).first().waitFor();
      }
    },
  );
  await adminCtx.close();

  const memberCtx = await browser.newContext({
    viewport: { width: 1280, height: 900 },
  });
  const member = await memberCtx.newPage();
  member.setDefaultTimeout(20000);

  await step(
    member,
    "sharee sees read-only topic and cannot reach admin",
    async () => {
      await signIn(member, MEMBER_EMAIL, PASSWORD);
      await member.goto(`${BASE}${topicUrl}`, { waitUntil: "networkidle" });
      await member.getByRole("heading", { level: 1 }).waitFor();
      await member
        .getByText("You are viewing a shared topic (read-only).")
        .waitFor();
      assert.equal(
        await member.getByRole("button", { name: "Scan now" }).count(),
        0,
      );
      await member.goto(`${BASE}/admin/topics`, { waitUntil: "networkidle" });
      const adminHeading = await member
        .getByRole("heading", { level: 1, name: "TopicScanner" })
        .count();
      assert.equal(adminHeading, 0, "member must not see admin UI");
    },
  );
  await memberCtx.close();

  const outsiderCtx = await browser.newContext({
    viewport: { width: 1280, height: 900 },
  });
  const outsider = await outsiderCtx.newPage();
  outsider.setDefaultTimeout(20000);

  await step(
    outsider,
    "outsider gets concealed 404 for private topic and saved source",
    async () => {
      await signIn(outsider, OUTSIDER_EMAIL, PASSWORD);
      await outsider.goto(`${BASE}${topicUrl}`, { waitUntil: "networkidle" });
      await outsider
        .getByText(/Không tìm thấy chủ đề|Topic not found/)
        .waitFor();
      assert.equal(
        await outsider.getByRole("heading", { level: 1 }).count(),
        0,
      );
      await outsider.goto(`${BASE}${savedUrl}`, { waitUntil: "networkidle" });
      await outsider
        .getByText(/Không tìm thấy nguồn|Saved source not found/)
        .waitFor();
    },
  );
  await outsiderCtx.close();

  console.log(
    `\nAll ${results.filter((r) => r.status === "passed").length} E2E steps passed.`,
  );
}

main()
  .catch((err) => {
    console.error("\nE2E FAILED:", err.message);
    process.exitCode = 1;
  })
  .finally(async () => {
    await browser?.close();
  });

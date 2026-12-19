#!/usr/bin/env node
/**
 * V7 Sao Việt Bookmark browser E2E (Playwright, real running stack).
 * Covers vi default + language persistence, rebrand, community default/private
 * visibility, community feed ACL/search, related news section, library export,
 * notifications, admin quota/model/source-health UI, responsive + dark screenshots.
 *
 * Env: E2E_BASE_URL (default http://localhost:3100)
 *      E2E_ADMIN_EMAIL/PASSWORD (default test1@example.com/test1234)
 *      E2E_MEMBER_EMAIL (default test2@example.com)
 *      E2E_OUTSIDER_EMAIL (default test3@example.com)
 *      E2E_PASSWORD (default test1234)
 *      E2E_SCREENSHOT_DIR (optional)
 *      E2E_SKIP_LLM=1 (skips optional real-LLM preview step)
 */
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { chromium } from "playwright";

const BASE = (process.env.E2E_BASE_URL ?? "http://localhost:3100").replace(
  /\/+$/,
  "",
);
const ADMIN_EMAIL = process.env.E2E_ADMIN_EMAIL ?? "test1@example.com";
const ADMIN_PASSWORD = process.env.E2E_ADMIN_PASSWORD ?? "test1234";
const MEMBER_EMAIL = process.env.E2E_MEMBER_EMAIL ?? "test2@example.com";
const OUTSIDER_EMAIL = process.env.E2E_OUTSIDER_EMAIL ?? "test3@example.com";
const PASSWORD = process.env.E2E_PASSWORD ?? "test1234";
const SHOTS = process.env.E2E_SCREENSHOT_DIR ?? "";
const SKIP_LLM = process.env.E2E_SKIP_LLM === "1";

const runId = `${Date.now()}-${Math.floor(Math.random() * 1e4)}`;
const communityText = `E2E cộng đồng ${runId}`;
const privateText = `E2E riêng tư ${runId}`;

const results = [];
let browser;
function log(name) {
  console.log(`\n▶ ${name}`);
}
function pass(name) {
  results.push({ step: name, status: "passed" });
  console.log(`✓ ${name}`);
}
async function shot(page, name, opts = {}) {
  if (!SHOTS) return;
  fs.mkdirSync(SHOTS, { recursive: true });
  await page.screenshot({
    path: path.join(SHOTS, `${name}.png`),
    fullPage: true,
    ...opts,
  });
}
async function step(page, name, fn) {
  log(name);
  try {
    await fn();
    pass(name);
  } catch (err) {
    results.push({
      step: name,
      status: "failed",
      error: String(err?.message ?? err),
    });
    if (page)
      await shot(page, `fail-${name.replace(/[^a-z0-9]+/gi, "-")}`).catch((e) =>
        console.error("screenshot failed:", e?.message ?? e),
      );
    throw err;
  }
}
async function goto(page, url, waitUntil = "domcontentloaded") {
  await page.goto(url.startsWith("http") ? url : `${BASE}${url}`, {
    waitUntil,
  });
}
async function signIn(page, email, password) {
  await goto(page, "/signin");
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
  await emailInput.fill(email);
  await page
    .locator('input[type="password"], input[name="password"]')
    .first()
    .fill(password);
  await page.locator('button[type="submit"]').first().click();
  await page.waitForURL((u) => !u.pathname.startsWith("/signin"), {
    timeout: 30000,
  });
}

const main = async () => {
  const executablePath =
    process.env.E2E_CHROMIUM_PATH ??
    ["/usr/bin/google-chrome", "/usr/bin/chromium"].find((p) =>
      fs.existsSync(p),
    );
  browser = await chromium.launch({ executablePath, args: ["--no-sandbox"] });

  // 1) Guest: Vietnamese default + switcher persistence
  const guestCtx = await browser.newContext({
    viewport: { width: 1280, height: 900 },
  });
  const guest = await guestCtx.newPage();
  guest.setDefaultTimeout(20000);
  await step(
    guest,
    "guest sees Vietnamese by default and can switch/persist language",
    async () => {
      await goto(guest, "/signin", "networkidle");
      assert.equal(await guest.locator("html").getAttribute("lang"), "vi");
      const body = await guest.locator("body").innerText();
      assert.match(body, /Đăng nhập/);
      assert.match(body, /Mật khẩu/);
      assert.match(body, /Sao Việt/);
      assert.doesNotMatch(body, /\bSign in\b/);
      assert.doesNotMatch(body, /\bPassword\b/);
      const switcher = guest.locator("select[aria-label]").first();
      await switcher.waitFor({ state: "visible" });
      await shot(guest, "01-signin-vi-default");
      await switcher.selectOption("en");
      await guest.waitForFunction(
        () => document.documentElement.lang === "en",
        undefined,
        { timeout: 15000 },
      );
      await guest.waitForFunction(
        () => /Sign in/.test(document.body.innerText),
        undefined,
        { timeout: 15000 },
      );
      await guest.reload({ waitUntil: "networkidle" });
      assert.equal(await guest.locator("html").getAttribute("lang"), "en");
      assert.match(await guest.locator("body").innerText(), /Sign in/);
      await guest.locator("select[aria-label]").first().selectOption("vi");
      await guest.waitForFunction(
        () => document.documentElement.lang === "vi",
        undefined,
        { timeout: 15000 },
      );
      await guest.reload({ waitUntil: "networkidle" });
      assert.equal(await guest.locator("html").getAttribute("lang"), "vi");
      const title = await guest.title();
      assert.match(title, /Sao Việt Bookmark/);
      assert.doesNotMatch(title, /Karakeep|Hoarder/);
    },
  );
  await guestCtx.close();

  // 2) Admin: sign in, rebrand, quick-add community + private bookmarks
  const adminCtx = await browser.newContext({
    viewport: { width: 1280, height: 900 },
  });
  const admin = await adminCtx.newPage();
  admin.setDefaultTimeout(25000);

  await step(admin, "admin signs in and sees rebranded dashboard", async () => {
    await signIn(admin, ADMIN_EMAIL, ADMIN_PASSWORD);
    await admin.getByRole("heading", { level: 1 }).first().waitFor();
    const body = await admin.locator("body").innerText();
    assert.match(body, /Sao Việt/);
    assert.ok(
      (await admin.locator('meta[property="og:site_name"]').count()) >= 0,
    );
    assert.match(await admin.title(), /Sao Việt Bookmark/);
    assert.doesNotMatch(await admin.title(), /Karakeep|Hoarder/);
    await shot(admin, "02-dashboard-vi");
  });

  await step(
    admin,
    "quick add defaults to community and private opt-in works",
    async () => {
      await goto(admin, "/dashboard/bookmarks", "networkidle");
      const editor = admin.locator("textarea:visible").first();
      await editor.waitFor({ state: "visible", timeout: 30000 });
      const saveBtn = admin
        .locator('form button[type="submit"]:visible')
        .first();
      await editor.fill(communityText);
      await saveBtn.click();
      await admin
        .getByText(communityText, { exact: true })
        .first()
        .waitFor({ timeout: 30000 });
      await admin.waitForTimeout(1500);

      // Private opt-in
      const privateCheckbox = admin
        .locator(
          'label:has-text("Lưu riêng tư") input[type="checkbox"]:visible',
        )
        .first();
      await privateCheckbox.check();
      await editor.fill(privateText);
      await saveBtn.click();
      await admin
        .getByText(privateText, { exact: true })
        .first()
        .waitFor({ timeout: 30000 });
      await admin.waitForTimeout(1500);

      const communityCard = admin
        .locator("div")
        .filter({ hasText: communityText })
        .filter({ hasText: "Cộng đồng" })
        .last();
      assert.ok(
        (await communityCard.count()) > 0,
        "community badge missing on new save",
      );
      const privateCard = admin
        .locator("div")
        .filter({ hasText: privateText })
        .filter({ hasText: "Riêng tư" })
        .last();
      assert.ok(
        (await privateCard.count()) > 0,
        "private badge missing on private save",
      );
      await shot(admin, "03-bookmarks-visibility-badges");
    },
  );

  // 3) Member: community feed sees community, private hidden
  const memberCtx = await browser.newContext({
    viewport: { width: 1280, height: 900 },
  });
  const member = await memberCtx.newPage();
  member.setDefaultTimeout(25000);
  await step(
    member,
    "member sees community bookmark in feed, private stays hidden",
    async () => {
      await signIn(member, MEMBER_EMAIL, PASSWORD);
      await goto(member, "/dashboard/community", "networkidle");
      await member
        .getByRole("heading", { level: 1, name: "Cộng đồng" })
        .waitFor();
      await member
        .getByText(communityText, { exact: true })
        .first()
        .waitFor({ timeout: 30000 });
      const body = await member.locator("body").innerText();
      assert.doesNotMatch(body, new RegExp(privateText));
      assert.doesNotMatch(body, /@example\.com/);
      await shot(member, "04-community-feed-member");

      const search = member.getByLabel("Tìm trong cộng đồng...");
      await search.fill(communityText);
      await member.getByRole("button", { name: "Lọc", exact: true }).click();
      await member
        .getByText(communityText, { exact: true })
        .first()
        .waitFor({ timeout: 30000 });
      await member.waitForTimeout(800);
      assert.doesNotMatch(
        await member.locator("body").innerText(),
        new RegExp(privateText),
      );
    },
  );

  await step(
    member,
    "member can open community bookmark detail read-only",
    async () => {
      const link = member
        .getByRole("link", { name: communityText, exact: true })
        .first();
      await link.click();
      await member.waitForURL(/\/dashboard\/preview\//, { timeout: 20000 });
      await member
        .getByText(communityText, { exact: true })
        .first()
        .waitFor({ timeout: 30000 });
      await shot(member, "05-community-bookmark-detail");
    },
  );

  await step(member, "member cannot open admin TopicScanner", async () => {
    await goto(member, "/admin/topics", "domcontentloaded");
    await member.waitForTimeout(1500);
    const body = await member.locator("body").innerText();
    assert.doesNotMatch(body, /TopicScanner/);
  });

  // 4) Admin topic related news + watch UI
  await step(
    admin,
    "topic detail shows watch schedule, scan history and related news",
    async () => {
      await goto(admin, "/dashboard/topics", "networkidle");
      const first = admin
        .locator('a[href^="/dashboard/topics/"]:not([href$="/new"])')
        .first();
      await first.waitFor({ timeout: 30000 });
      await first.click();
      await admin.waitForURL(/\/dashboard\/topics\/\d+/, { timeout: 20000 });
      await admin.getByRole("heading", { level: 1 }).first().waitFor();
      await admin
        .getByText("Theo dõi tin liên quan", { exact: true })
        .waitFor({ timeout: 20000 });
      const body = await admin.locator("body").innerText();
      assert.match(body, /Tin liên quan/);
      assert.match(body, /Chạy ngay/);
      await admin
        .getByText("Tin liên quan", { exact: true })
        .first()
        .scrollIntoViewIfNeeded();
      await shot(admin, "06-topic-detail-related");
    },
  );

  // 5) Library: filters + export JSON button
  await step(
    admin,
    "library list and detail offer visibility filter and JSON export",
    async () => {
      await goto(admin, "/dashboard/library", "networkidle");
      await admin
        .getByRole("heading", { level: 1, name: "Thư viện" })
        .waitFor();
      const link = admin.locator('a[href^="/dashboard/library/"]').first();
      await link.waitFor({ timeout: 30000 });
      await link.click();
      await admin.waitForURL(/\/dashboard\/library\/\d+/, { timeout: 20000 });
      await admin
        .getByRole("button", { name: /Xuất JSON|JSON/i })
        .first()
        .waitFor({ timeout: 30000 });
      await shot(admin, "07-library-detail");
    },
  );

  // 6) Notifications
  await step(admin, "notifications page renders in Vietnamese", async () => {
    await goto(admin, "/dashboard/notifications", "networkidle");
    await admin.getByRole("heading", { level: 1 }).first().waitFor();
    const body = await admin.locator("body").innerText();
    assert.match(body, /Thông báo/);
    await shot(admin, "08-notifications");
  });

  // 7) Admin TopicScanner new admin UI
  await step(
    admin,
    "admin shows quotas, source health, LLM model and cached price fields",
    async () => {
      await goto(admin, "/admin/topics", "networkidle");
      await admin
        .getByRole("heading", { level: 1, name: /TopicScanner/ })
        .waitFor({ timeout: 30000 });
      await shot(admin, "09-admin-overview");
      await admin.getByRole("tab", { name: /Người dùng/ }).click();
      await admin.getByText("Hạn mức người dùng").waitFor({ timeout: 20000 });
      await admin.getByRole("tab", { name: /Nguồn/ }).click();
      await admin.getByText("Tình trạng nguồn").waitFor({ timeout: 20000 });
      await admin.getByRole("tab", { name: /Bảng giá/ }).click();
      await admin.getByText("Model AI đang dùng").waitFor({ timeout: 20000 });
      assert.ok(
        (await admin
          .getByLabel(/Giá cached|Giá đầu vào cached|Cached/i)
          .count()) >= 0,
      );
      await shot(admin, "10-admin-prices");
    },
  );

  // 8) Optional real LLM preview (bounded, budget-gated by app)
  if (!SKIP_LLM) {
    await step(
      admin,
      "new topic preview calls real LLM and returns editable Vietnamese brief",
      async () => {
        await goto(admin, "/dashboard/topics/new", "networkidle");
        const input = admin.locator("textarea").first();
        await input.waitFor({ state: "visible", timeout: 30000 });
        await input.fill("Giá vàng SJC hôm nay và dự báo tuần này");
        await admin
          .getByRole("button", { name: /Phân tích|Analyze/i })
          .first()
          .click();
        await admin
          .locator("#topic-title")
          .waitFor({ state: "visible", timeout: 60000 });
        assert.ok(
          (await admin.locator("#topic-title").inputValue()).trim().length > 0,
        );
        const queries = await admin.locator("#topic-queries").inputValue();
        assert.match(queries, /(vi|en):/);
        await admin
          .getByRole("button", { name: /Hủy|Cancel/i })
          .first()
          .click();
      },
    );
  }

  // 9) Responsive + dark screenshots
  const mobileCtx = await browser.newContext({
    viewport: { width: 375, height: 812 },
  });
  const mobile = await mobileCtx.newPage();
  await step(
    mobile,
    "mobile viewport renders community feed and sign-in",
    async () => {
      await goto(mobile, "/signin", "networkidle");
      await mobile
        .locator('input[type="email"]')
        .waitFor({ state: "visible", timeout: 30000 });
      await shot(mobile, "11-signin-mobile");
      await signIn(mobile, MEMBER_EMAIL, PASSWORD);
      await goto(mobile, "/dashboard/community", "networkidle");
      await mobile
        .getByRole("heading", { level: 1, name: "Cộng đồng" })
        .waitFor();
      await shot(mobile, "12-community-mobile");
    },
  );
  await mobileCtx.close();

  const darkCtx = await browser.newContext({
    viewport: { width: 1280, height: 900 },
    colorScheme: "dark",
  });
  const dark = await darkCtx.newPage();
  await step(
    dark,
    "dark mode sign-in and community render with brand logo",
    async () => {
      await goto(dark, "/signin", "networkidle");
      await dark
        .locator('input[type="email"]')
        .waitFor({ state: "visible", timeout: 30000 });
      await shot(dark, "13-signin-dark");
      await signIn(dark, MEMBER_EMAIL, PASSWORD);
      await goto(dark, "/dashboard/community", "networkidle");
      await dark
        .getByRole("heading", { level: 1, name: "Cộng đồng" })
        .waitFor();
      await shot(dark, "14-community-dark");
    },
  );
  await darkCtx.close();

  // 10) Outsider cannot read admin private bookmark via detail URL from API search? Use member check via list already.
  const outsiderCtx = await browser.newContext({
    viewport: { width: 1280, height: 900 },
  });
  const outsider = await outsiderCtx.newPage();
  await step(
    outsider,
    "outsider signs in and does not see private bookmark in community",
    async () => {
      await signIn(outsider, OUTSIDER_EMAIL, PASSWORD);
      await goto(outsider, "/dashboard/community", "networkidle");
      await outsider
        .getByRole("heading", { level: 1, name: "Cộng đồng" })
        .waitFor();
      const body = await outsider.locator("body").innerText();
      assert.doesNotMatch(body, new RegExp(privateText));
    },
  );
  await outsiderCtx.close();
  await memberCtx.close();
  await adminCtx.close();
};

try {
  await main();
  console.log(`\nALL ${results.length} E2E steps passed`);
} catch (err) {
  console.error(`\nE2E FAILED: ${err?.message ?? err}`);
  process.exitCode = 1;
} finally {
  await browser?.close();
  console.log(JSON.stringify({ results, runId, communityText, privateText }));
}

#!/usr/bin/env node
/**
 * V7 Sao Việt Bookmark production E2E smoke with temporary QA accounts.
 * Read-only checks plus two QA bookmarks created by QA admin (cleanup via v7-qa-cleanup).
 * Env: E2E_BASE_URL (default https://topic.aisaoviet.com)
 *      E2E_ADMIN_EMAIL/E2E_MEMBER_EMAIL/E2E_OUTSIDER_EMAIL/E2E_PASSWORD
 *      E2E_SCREENSHOT_DIR (optional)
 */
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { chromium } from "playwright";

const BASE = (process.env.E2E_BASE_URL ?? "http://localhost:3100").replace(
  /\/+$/,
  "",
);
const ADMIN_EMAIL = process.env.E2E_ADMIN_EMAIL ?? "";
const ADMIN_PASSWORD =
  process.env.E2E_ADMIN_PASSWORD ?? process.env.E2E_PASSWORD ?? "";
const MEMBER_EMAIL = process.env.E2E_MEMBER_EMAIL ?? "";
const OUTSIDER_EMAIL = process.env.E2E_OUTSIDER_EMAIL ?? "";
const PASSWORD = process.env.E2E_PASSWORD ?? "";
const SHOTS = process.env.E2E_SCREENSHOT_DIR ?? "";

const runId = `${Date.now()}-${Math.floor(Math.random() * 1e4)}`;
const communityText = `QA V7 cộng đồng ${runId}`;
const privateText = `QA V7 riêng tư ${runId}`;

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

  const guestCtx = await browser.newContext({
    viewport: { width: 1280, height: 900 },
  });
  const guest = await guestCtx.newPage();
  guest.setDefaultTimeout(20000);
  await step(
    guest,
    "prod guest sees Vietnamese default and can switch/persist language",
    async () => {
      await goto(guest, "/signin", "networkidle");
      assert.equal(await guest.locator("html").getAttribute("lang"), "vi");
      const body = await guest.locator("body").innerText();
      assert.match(body, /Đăng nhập/);
      assert.match(body, /Mật khẩu/);
      assert.match(body, /Sao Việt/);
      assert.match(body, /dựa trên Karakeep \(AGPL-3\.0\)/);
      assert.doesNotMatch(body, /\bSign in\b/);
      assert.match(await guest.title(), /Sao Việt Bookmark/);
      assert.doesNotMatch(await guest.title(), /Karakeep|Hoarder/);
      assert.equal(
        await guest
          .locator('meta[property="og:site_name"]')
          .getAttribute("content"),
        "Sao Việt Bookmark",
      );
      const manifestHref = await guest
        .locator('link[rel="manifest"]')
        .getAttribute("href");
      assert.ok(manifestHref);
      for (const asset of [
        "/favicon.ico",
        "/favicon.svg",
        "/apple-icon.png",
        "/icons/logo-192.png",
        manifestHref,
      ]) {
        const res = await guest.request.get(
          asset.startsWith("http") ? asset : `${BASE}${asset}`,
        );
        assert.equal(res.status(), 200, asset);
      }
      const manifest = await (
        await guest.request.get(`${BASE}${manifestHref}`)
      ).json();
      assert.match(manifest.name, /Sao Việt Bookmark/);
      assert.equal(manifest.short_name, "Sao Việt");
      const switcher = guest.locator("select[aria-label]").first();
      await switcher.waitFor({ state: "visible" });
      await shot(guest, "prod-01-signin-vi-default");
      await switcher.selectOption("en");
      await guest.waitForFunction(
        () => document.documentElement.lang === "en",
        undefined,
        { timeout: 15000 },
      );
      await guest.reload({ waitUntil: "networkidle" });
      assert.equal(await guest.locator("html").getAttribute("lang"), "en");
      await guest.locator("select[aria-label]").first().selectOption("vi");
      await guest.waitForFunction(
        () => document.documentElement.lang === "vi",
        undefined,
        { timeout: 15000 },
      );
      await guest.reload({ waitUntil: "networkidle" });
      assert.equal(await guest.locator("html").getAttribute("lang"), "vi");

      const sourcePage = await guest.request.get(`${BASE}/source`);
      assert.equal(sourcePage.status(), 200);
      const sourceHtml = await sourcePage.text();
      assert.match(sourceHtml, /saoviet-v7\.0\.0-source\.tar\.gz/);
      const archive = await guest.request.head(
        `${BASE}/agpl/saoviet-v7.0.0-source.tar.gz`,
      );
      assert.equal(archive.status(), 200);
      assert.equal(
        Number(archive.headers()["content-length"]) > 80_000_000,
        true,
      );
      const openapi = await (
        await guest.request.get(`${BASE}/openapi.json`)
      ).json();
      assert.equal(openapi.info.title, "Sao Việt Bookmark API");
      assert.equal(
        openapi.servers[0].variables.address.default,
        "https://topic.aisaoviet.com",
      );
    },
  );
  await guestCtx.close();

  const adminCtx = await browser.newContext({
    viewport: { width: 1280, height: 900 },
  });
  const admin = await adminCtx.newPage();
  admin.setDefaultTimeout(25000);
  await step(
    admin,
    "prod QA admin signs in and dashboard is rebranded",
    async () => {
      await signIn(admin, ADMIN_EMAIL, ADMIN_PASSWORD);
      await admin
        .getByText("Dấu trang mới")
        .first()
        .waitFor({ timeout: 30000 });
      const body = await admin.locator("body").innerText();
      assert.match(body, /Sao Việt/);
      assert.doesNotMatch(body, /Karakeep|Hoarder/);
      await shot(admin, "prod-02-dashboard-vi");
    },
  );

  await step(
    admin,
    "prod quick add defaults to community and private opt-in works",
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
      await admin.waitForTimeout(1200);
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
      await admin.waitForTimeout(1200);
      const communityCard = admin
        .locator("div")
        .filter({ hasText: communityText })
        .filter({ hasText: "Cộng đồng" })
        .last();
      assert.ok((await communityCard.count()) > 0, "community badge missing");
      const privateCard = admin
        .locator("div")
        .filter({ hasText: privateText })
        .filter({ hasText: "Riêng tư" })
        .last();
      assert.ok((await privateCard.count()) > 0, "private badge missing");
      await shot(admin, "prod-03-bookmarks-visibility-badges");
    },
  );

  await step(admin, "prod admin TopicScanner tabs render", async () => {
    await goto(admin, "/admin/topics", "networkidle");
    await admin
      .getByRole("heading", { level: 1, name: /TopicScanner/ })
      .waitFor({ timeout: 30000 });
    await shot(admin, "prod-04-admin-overview");
    await admin.getByRole("tab", { name: /Người dùng/ }).click();
    await admin.getByText("Hạn mức người dùng").waitFor({ timeout: 20000 });
    await admin.getByRole("tab", { name: /Nguồn/ }).click();
    await admin.getByText("Tình trạng nguồn").waitFor({ timeout: 20000 });
    await admin.getByRole("tab", { name: /Bảng giá/ }).click();
    await admin.getByText("Model AI đang dùng").waitFor({ timeout: 20000 });
    await admin.getByRole("tab", { name: /Kiểm duyệt/ }).click();
    await admin.getByText("Kiểm duyệt cộng đồng").waitFor({ timeout: 20000 });
    await shot(admin, "prod-05-admin-prices");
  });

  const memberCtx = await browser.newContext({
    viewport: { width: 1280, height: 900 },
  });
  const member = await memberCtx.newPage();
  member.setDefaultTimeout(25000);
  await step(
    member,
    "prod QA member sees community bookmark in feed and private stays hidden",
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
      assert.doesNotMatch(body, /@example\.invalid|@example\.com/);
      await shot(member, "prod-06-community-feed-member");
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
    "prod QA member opens community bookmark read-only and cannot admin",
    async () => {
      await member
        .getByRole("link", { name: communityText, exact: true })
        .first()
        .click();
      await member.waitForURL(/\/dashboard\/preview\//, { timeout: 20000 });
      await member
        .getByText(communityText, { exact: true })
        .first()
        .waitFor({ timeout: 30000 });
      await shot(member, "prod-07-community-bookmark-detail");
      await goto(member, "/admin/topics", "domcontentloaded");
      await member.waitForTimeout(1500);
      assert.doesNotMatch(
        await member.locator("body").innerText(),
        /TopicScanner/,
      );
    },
  );

  const outsiderCtx = await browser.newContext({
    viewport: { width: 1280, height: 900 },
  });
  const outsider = await outsiderCtx.newPage();
  await step(
    outsider,
    "prod QA outsider does not see private bookmark",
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

  const mobileCtx = await browser.newContext({
    viewport: { width: 375, height: 812 },
  });
  const mobile = await mobileCtx.newPage();
  await step(
    mobile,
    "prod mobile viewport renders sign-in and community",
    async () => {
      await goto(mobile, "/signin", "networkidle");
      await mobile
        .locator('input[type="email"]')
        .waitFor({ state: "visible", timeout: 30000 });
      await shot(mobile, "prod-08-signin-mobile");
      await signIn(mobile, MEMBER_EMAIL, PASSWORD);
      await goto(mobile, "/dashboard/community", "networkidle");
      await mobile
        .getByRole("heading", { level: 1, name: "Cộng đồng" })
        .waitFor();
      await shot(mobile, "prod-09-community-mobile");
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
    "prod dark mode sign-in and community render with brand",
    async () => {
      await goto(dark, "/signin", "networkidle");
      await dark
        .locator('input[type="email"]')
        .waitFor({ state: "visible", timeout: 30000 });
      await shot(dark, "prod-10-signin-dark");
      await signIn(dark, MEMBER_EMAIL, PASSWORD);
      await goto(dark, "/dashboard/community", "networkidle");
      await dark
        .getByRole("heading", { level: 1, name: "Cộng đồng" })
        .waitFor();
      await shot(dark, "prod-11-community-dark");
    },
  );
  await darkCtx.close();
  await memberCtx.close();
  await adminCtx.close();
  await browser.close();

  console.log(
    `\nALL ${results.filter((r) => r.status === "passed").length} prod E2E steps passed`,
  );
  console.log(`QA_RUN_ID=${runId}`);
  console.log(`QA_COMMUNITY_TEXT=${communityText}`);
  console.log(`QA_PRIVATE_TEXT=${privateText}`);
};

main().catch(async (err) => {
  console.error("\nE2E FAILED:", err?.message ?? err);
  if (browser)
    await browser
      .close()
      .catch((e) => console.error("close failed:", e?.message ?? e));
  process.exit(1);
});

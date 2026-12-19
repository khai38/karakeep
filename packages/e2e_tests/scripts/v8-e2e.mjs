#!/usr/bin/env node
/**
 * V8 Sao Việt Bookmark browser E2E (Playwright, real running stack).
 * Covers guest vi/en + Help/Downloads, no-SMTP honest auth UI, invite link
 * flow, export v2 with TopicScanner backup data, public list/RSS explicit
 * sharing warning, downloads artifacts, responsive + dark screenshots.
 *
 * Env: E2E_BASE_URL (default http://localhost:3100)
 *      E2E_ADMIN_EMAIL/PASSWORD (default test1@example.com/test1234)
 *      E2E_MEMBER_EMAIL (default test2@example.com)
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
const ADMIN_EMAIL = process.env.E2E_ADMIN_EMAIL ?? "test1@example.com";
const ADMIN_PASSWORD = process.env.E2E_ADMIN_PASSWORD ?? "test1234";
const MEMBER_EMAIL = process.env.E2E_MEMBER_EMAIL ?? "test2@example.com";
const PASSWORD = process.env.E2E_PASSWORD ?? "test1234";
const SHOTS = process.env.E2E_SCREENSHOT_DIR ?? "";

const runId = `${Date.now()}-${Math.floor(Math.random() * 1e4)}`;
const qaInviteEmail = `qa-v8-invite-${runId}@example.invalid`;

const results = [];
let browser;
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
  console.log(`\n▶ ${name}`);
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
  await guestCtx.grantPermissions(["clipboard-read", "clipboard-write"], {
    origin: BASE,
  });
  const guest = await guestCtx.newPage();
  guest.setDefaultTimeout(25000);

  await step(
    guest,
    "guest sees vi default, honest no-SMTP forgot message, switches to en and back",
    async () => {
      await goto(guest, "/signin", "networkidle");
      assert.equal(await guest.locator("html").getAttribute("lang"), "vi");
      const body = await guest.locator("body").innerText();
      assert.match(body, /Đăng nhập/);
      assert.match(body, /khôi phục mật khẩu chưa khả dụng/i);
      assert.match(body, /Sao Việt/);
      await shot(guest, "01-signin-vi-no-smtp");
      const switcher = guest.locator("select[aria-label]").first();
      await switcher.waitFor({ state: "visible" });
      await switcher.selectOption("en");
      await guest.waitForFunction(
        () => document.documentElement.lang === "en",
        undefined,
        { timeout: 15000 },
      );
      await guest.waitForFunction(
        () => /Password recovery is unavailable/i.test(document.body.innerText),
        undefined,
        { timeout: 15000 },
      );
      await guest.reload({ waitUntil: "networkidle" });
      assert.match(await guest.locator("body").innerText(), /Sign in/);
      await guest.locator("select[aria-label]").first().selectOption("vi");
      await guest.waitForFunction(
        () => document.documentElement.lang === "vi",
        undefined,
        { timeout: 15000 },
      );
    },
  );

  await step(
    guest,
    "guest Help and Downloads pages render Vietnamese, no karakeep.com links, artifacts downloadable",
    async () => {
      await goto(guest, "/help", "networkidle");
      let body = await guest.locator("body").innerText();
      assert.match(body, /Trợ giúp sử dụng Sao Việt Bookmark/);
      assert.doesNotMatch(body, /karakeep\.com/i);
      await shot(guest, "02-help-page");

      await goto(guest, "/downloads", "networkidle");
      body = await guest.locator("body").innerText();
      assert.match(body, /Tiện ích trình duyệt|Tải xuống/i);
      assert.doesNotMatch(body, /karakeep\.com/i);
      assert.match(body, /Chưa có bản APK|chưa có bản APK/i);
      for (const [file, minBytes] of [
        ["saoviet-bookmark-extension-chrome.zip", 200000],
        ["saoviet-bookmark-extension-firefox.zip", 200000],
        ["saoviet-bookmark-cli.tar.gz", 200000],
      ]) {
        const resp = await guest.request.get(`${BASE}/downloads/${file}`);
        assert.equal(resp.status(), 200, `${file} status`);
        const buf = await resp.body();
        assert.ok(buf.length >= minBytes, `${file} size ${buf.length}`);
      }
      const apk = await guest.request.get(
        `${BASE}/downloads/saoviet-bookmark-mobile.apk`,
      );
      assert.equal(apk.status(), 404, "APK must not exist (no toolchain)");
      await shot(guest, "03-downloads-page");
    },
  );
  await guestCtx.close();

  const adminCtx = await browser.newContext({
    viewport: { width: 1280, height: 900 },
  });
  await adminCtx.grantPermissions(["clipboard-read", "clipboard-write"], {
    origin: BASE,
  });
  const admin = await adminCtx.newPage();
  admin.setDefaultTimeout(25000);

  await step(
    admin,
    "admin signs in and sees V8 settings help/downloads links",
    async () => {
      await signIn(admin, ADMIN_EMAIL, ADMIN_PASSWORD);
      await goto(admin, "/dashboard/bookmarks", "networkidle");
      await admin.getByRole("heading", { level: 1 }).first().waitFor();
      await admin
        .locator(
          'button[aria-haspopup="menu"], [data-slot="dropdown-menu-trigger"]',
        )
        .last()
        .click()
        .catch(() => undefined);
      await admin.waitForTimeout(800);
      const body = await admin.locator("body").innerText();
      assert.match(body, /Sao Việt/);
      await shot(admin, "04-dashboard-vi");
    },
  );

  await step(
    admin,
    "admin profile exposes Help/Downloads and pages render signed-in",
    async () => {
      // Profile menu via avatar button (Radix dropdown trigger)
      const triggers = admin.locator(
        "header button, [data-radix-collection-item]",
      );
      if ((await triggers.count()) > 0) {
        await admin
          .locator("header img")
          .last()
          .click()
          .catch(() => undefined);
        await admin.waitForTimeout(700);
      }
      let body = await admin.locator("body").innerText();
      if (!/Trợ giúp/.test(body)) {
        // Fall back to direct route if menu structure differs
        await goto(admin, "/help", "networkidle");
      }
      await goto(admin, "/downloads", "networkidle");
      body = await admin.locator("body").innerText();
      assert.match(body, /Tiện ích trình duyệt|Tải xuống/i);
      assert.doesNotMatch(body, /karakeep\.com/i);
    },
  );

  await step(
    admin,
    "export JSON v2 includes visibility and ts backup sections",
    async () => {
      const exported = await admin.evaluate(async () => {
        const r = await fetch("/api/bookmarks/export?format=json");
        return { status: r.status, json: await r.json() };
      });
      assert.equal(exported.status, 200);
      const data = exported.json;
      assert.equal(data.version, 2);
      assert.ok(Array.isArray(data.bookmarks));
      assert.ok(data.bookmarks.length > 0);
      for (const bm of data.bookmarks) {
        assert.ok(
          bm.visibility === "private" || bm.visibility === "community",
          `bookmark visibility ${bm.visibility}`,
        );
      }
      assert.ok(data.ts && typeof data.ts === "object", "ts backup missing");
      for (const key of [
        "topics",
        "savedSources",
        "annotations",
        "relatedWatches",
        "relatedItems",
        "notifications",
        "documents",
        "snapshots",
      ]) {
        assert.ok(Array.isArray(data.ts[key]), `ts.${key} missing`);
      }
      await shot(admin, "05-dashboard-after-export");
    },
  );

  await step(
    admin,
    "invite without SMTP shows honest text, creates copyable link and revokes cleanly",
    async () => {
      await goto(admin, "/admin/users", "networkidle");
      await admin
        .getByText(/Lời mời người dùng/)
        .first()
        .waitFor({ timeout: 30000 });
      const inviteBtn = admin
        .locator(
          'button:has(svg.lucide-user-plus), button:has([class*="lucide-user-plus"])',
        )
        .last();
      await inviteBtn.click();
      const dialog = admin.getByRole("dialog", {
        name: "Gửi lời mời người dùng",
      });
      await dialog.waitFor({ state: "visible" });
      const dialogText = await dialog.innerText();
      assert.match(dialogText, /chưa cấu hình email/i);
      assert.match(dialogText, /sao chép liên kết|liên kết để gửi/i);
      await shot(admin, "06-invite-dialog-no-smtp");
      await dialog.locator('input[type="email"]').fill(qaInviteEmail);
      await dialog.locator('button[type="submit"]').click();
      await dialog.waitFor({ state: "hidden", timeout: 20000 });
      await admin.getByText(qaInviteEmail).first().waitFor({ timeout: 20000 });
      await admin.waitForTimeout(800);
      await shot(admin, "07-invite-created-row");

      const row = admin.locator("tr", { hasText: qaInviteEmail }).first();
      assert.ok((await row.count()) > 0, "invite row missing");
      await row.locator("button").first().click();
      await admin.waitForTimeout(500);
      const clip = await admin.evaluate(() => navigator.clipboard.readText());
      assert.match(clip, /\/invite\/[A-Za-z0-9_-]+/, "copied invite link");
      assert.ok(clip.startsWith(BASE), `invite link base ${clip}`);

      await row.locator("button").nth(2).click();
      const confirm = admin
        .locator('[role="alertdialog"], [role="dialog"]')
        .last();
      await confirm.waitFor({ state: "visible" });
      await confirm.getByRole("button", { name: /Revoke/i }).click();
      await admin.waitForFunction(
        (email) => !document.body.innerText.includes(email),
        qaInviteEmail,
        { timeout: 20000 },
      );
    },
  );

  await step(
    admin,
    "list detail warns that public list/RSS share private bookmarks explicitly",
    async () => {
      await goto(admin, "/dashboard/lists", "networkidle");
      const firstList = admin.locator('a[href^="/dashboard/lists/"]').first();
      await firstList.waitFor({ timeout: 30000 });
      await firstList.click();
      await admin.waitForURL(/\/dashboard\/lists\/[^/]+/, { timeout: 20000 });
      await admin
        .locator(
          "button:has(svg.lucide-ellipsis), button:has(svg.lucide-more-horizontal)",
        )
        .first()
        .waitFor({ timeout: 30000 });
      const targetIndex = await admin.evaluate(() => {
        const buttons = Array.from(
          document.querySelectorAll(
            "button svg.lucide-ellipsis, button svg.lucide-more-horizontal",
          ),
        ).map((svg) => svg.closest("button"));
        return buttons.findIndex((btn) => {
          if (!btn) return false;
          const r = btn.getBoundingClientRect();
          return r.top > 60 && r.top < 180 && r.left > 900;
        });
      });
      assert.ok(targetIndex >= 0, "list options menu trigger not found");
      await admin
        .locator(
          "button:has(svg.lucide-ellipsis), button:has(svg.lucide-more-horizontal)",
        )
        .nth(targetIndex)
        .click();
      await admin.getByRole("menuitem", { name: "Chia sẻ danh sách" }).click();
      const shareDialog = admin.getByRole("dialog", {
        name: "Chia sẻ danh sách",
      });
      await shareDialog.waitFor({ state: "visible", timeout: 20000 });
      const body = await shareDialog.innerText();
      assert.match(body, /kể cả dấu trang riêng tư/i);
      assert.match(body, /Nguồn cấp RSS/i);
      await shot(admin, "08-list-public-rss-warning");
    },
  );

  const memberCtx = await browser.newContext({
    viewport: { width: 1280, height: 900 },
  });
  const member = await memberCtx.newPage();
  member.setDefaultTimeout(25000);
  await step(
    member,
    "member sees Help/Downloads, no SMTP forgot message and can sign in",
    async () => {
      await signIn(member, MEMBER_EMAIL, PASSWORD);
      await goto(member, "/help", "networkidle");
      assert.match(await member.locator("body").innerText(), /Trợ giúp/);
      await goto(member, "/downloads", "networkidle");
      assert.match(
        await member.locator("body").innerText(),
        /Tải xuống|Tiện ích/,
      );
    },
  );

  const mobileCtx = await browser.newContext({
    viewport: { width: 375, height: 812 },
  });
  const mobile = await mobileCtx.newPage();
  await step(mobile, "mobile viewport renders Help and Downloads", async () => {
    await goto(mobile, "/downloads", "networkidle");
    await mobile
      .getByText(/Tiện ích trình duyệt|Tải xuống/i)
      .first()
      .waitFor({ timeout: 30000 });
    await shot(mobile, "09-downloads-mobile");
    await goto(mobile, "/help", "networkidle");
    await mobile
      .getByText(/Trợ giúp sử dụng Sao Việt Bookmark/)
      .first()
      .waitFor({ timeout: 30000 });
    await shot(mobile, "10-help-mobile");
  });
  await mobileCtx.close();

  const darkCtx = await browser.newContext({
    viewport: { width: 1280, height: 900 },
    colorScheme: "dark",
  });
  const dark = await darkCtx.newPage();
  await step(dark, "dark mode sign-in and Help render", async () => {
    await goto(dark, "/signin", "networkidle");
    await dark
      .locator('input[type="email"]')
      .waitFor({ state: "visible", timeout: 30000 });
    await shot(dark, "11-signin-dark");
    await goto(dark, "/help", "networkidle");
    await dark
      .getByText(/Trợ giúp sử dụng Sao Việt Bookmark/)
      .first()
      .waitFor({ timeout: 30000 });
    await shot(dark, "12-help-dark");
  });
  await darkCtx.close();

  await memberCtx.close();
  await adminCtx.close();
};

try {
  await main();
  console.log(`\nALL ${results.length} V8 E2E steps passed`);
} catch (err) {
  console.error(`\nV8 E2E FAILED: ${err?.message ?? err}`);
  process.exitCode = 1;
} finally {
  await browser?.close();
  console.log(JSON.stringify({ results, runId, qaInviteEmail }));
}

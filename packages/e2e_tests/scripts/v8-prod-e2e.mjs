#!/usr/bin/env node
/**
 * V8 Sao Việt Bookmark production E2E (Playwright against the live stack).
 * Covers guest vi/en, no-SMTP honest auth/signup UI, Help/Downloads, API
 * metadata, /source + V8 archive, export v2, invite link flow, list creation
 * and explicit public-list warning, community/private bookmark saves and
 * cross-user visibility, mobile + dark screenshots, and QA cleanup.
 *
 * Env: E2E_BASE_URL (default https://topic.aisaoviet.com)
 *      E2E_ADMIN_EMAIL / E2E_MEMBER_EMAIL / E2E_OUTSIDER_EMAIL / E2E_PASSWORD
 *      QA_RUN_ID (unique suffix for QA records)
 *      E2E_SCREENSHOT_DIR (optional)
 *      EXPECTED_SOURCE_SIZE (optional exact byte size; otherwise > 95MB)
 */
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { chromium } from "playwright";

const BASE = (
  process.env.E2E_BASE_URL ?? "https://topic.aisaoviet.com"
).replace(/\/+$/, "");
const ADMIN_EMAIL = process.env.E2E_ADMIN_EMAIL;
const MEMBER_EMAIL = process.env.E2E_MEMBER_EMAIL;
const OUTSIDER_EMAIL = process.env.E2E_OUTSIDER_EMAIL;
const PASSWORD = process.env.E2E_PASSWORD;
const RUN_ID = process.env.QA_RUN_ID ?? "manual";
const SHOTS = process.env.E2E_SCREENSHOT_DIR ?? "";
const EXPECTED_SOURCE_SIZE = process.env.EXPECTED_SOURCE_SIZE
  ? Number(process.env.EXPECTED_SOURCE_SIZE)
  : null;

if (!ADMIN_EMAIL || !MEMBER_EMAIL || !OUTSIDER_EMAIL || !PASSWORD) {
  console.error(
    "Missing E2E_ADMIN_EMAIL / E2E_MEMBER_EMAIL / E2E_OUTSIDER_EMAIL / E2E_PASSWORD",
  );
  process.exit(2);
}

const communityMarker = `qa-v8-community-${RUN_ID}`;
const privateMarker = `qa-v8-private-${RUN_ID}`;
const inviteEmail = `qa-v8-invite-${RUN_ID}@example.invalid`;
const listName = `QA V8 List ${RUN_ID}`;
const editorSelector =
  'textarea[placeholder="Dán liên kết, viết ghi chú hoặc thả ảnh…"]';

const results = [];
const cleanupErrors = [];
const created = { bookmarkIds: [], listId: null };
let browser;
let admin;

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
      await shot(page, `fail-prod-${name.replace(/[^a-z0-9]+/gi, "-")}`).catch(
        (e) => console.error("screenshot failed:", e?.message ?? e),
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
async function trpcMutation(page, proc, input) {
  const resp = await page.evaluate(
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
  if (resp.status !== 200) {
    throw new Error(
      `tRPC ${proc} failed: ${resp.status} ${resp.text.slice(0, 300)}`,
    );
  }
  return resp.text;
}
async function probeArchiveSize(url) {
  const head = await fetch(url, { method: "HEAD" });
  if (head.status === 200) {
    await head.body?.cancel();
    return Number(head.headers.get("content-length") ?? 0);
  }
  const part = await fetch(url, { headers: { Range: "bytes=0-15" } });
  const total = part.headers.get("content-range")?.split("/")?.[1];
  const len = Number(total ?? part.headers.get("content-length") ?? 0);
  await part.body?.cancel();
  return len;
}
async function cleanup() {
  if (!admin || admin.isClosed()) return;
  for (const id of [...created.bookmarkIds].reverse()) {
    try {
      await trpcMutation(admin, "bookmarks.deleteBookmark", {
        bookmarkId: id,
      });
    } catch (err) {
      cleanupErrors.push(
        `deleteBookmark ${id}: ${String(err?.message ?? err)}`,
      );
    }
  }
  if (created.listId) {
    try {
      await trpcMutation(admin, "lists.delete", {
        listId: created.listId,
        deleteChildren: false,
      });
    } catch (err) {
      cleanupErrors.push(
        `lists.delete ${created.listId}: ${String(err?.message ?? err)}`,
      );
    }
  }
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
  guest.setDefaultTimeout(30000);

  try {
    await step(
      guest,
      "guest sees vi default, no-SMTP honest message, en switcher and signups disabled",
      async () => {
        await goto(guest, "/signin", "networkidle");
        assert.equal(await guest.locator("html").getAttribute("lang"), "vi");
        let body = await guest.locator("body").innerText();
        assert.match(body, /Đăng nhập/);
        assert.match(body, /khôi phục mật khẩu chưa khả dụng/i);
        assert.match(body, /Sao Việt/);
        assert.doesNotMatch(body, /karakeep\.com/i);
        await shot(guest, "prod-01-signin-vi");
        const switcher = guest.locator("select[aria-label]").first();
        await switcher.waitFor({ state: "visible" });
        await switcher.selectOption("en");
        await guest.waitForFunction(
          () => document.documentElement.lang === "en",
          undefined,
          { timeout: 15000 },
        );
        await guest.waitForFunction(
          () =>
            /Password recovery is unavailable/i.test(document.body.innerText),
          undefined,
          { timeout: 15000 },
        );
        await guest.locator("select[aria-label]").first().selectOption("vi");
        await guest.waitForFunction(
          () => document.documentElement.lang === "vi",
          undefined,
          { timeout: 15000 },
        );
        await goto(guest, "/signup", "networkidle");
        body = await guest.locator("body").innerText();
        assert.match(body, /Chưa thể đăng ký|Đăng ký hiện đang tắt/);
        await shot(guest, "prod-02-signup-disabled");
      },
    );

    await step(
      guest,
      "guest Help and Downloads render Vietnamese, no karakeep.com, artifacts downloadable; APK 404",
      async () => {
        await goto(guest, "/help", "networkidle");
        let body = await guest.locator("body").innerText();
        assert.match(body, /Trợ giúp sử dụng Sao Việt Bookmark/);
        assert.doesNotMatch(body, /karakeep\.com/i);
        await shot(guest, "prod-03-help");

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
        await shot(guest, "prod-04-downloads");
      },
    );

    await step(
      guest,
      "production API metadata, /source and V8 archive are served",
      async () => {
        const health = await fetch(`${BASE}/api/health`);
        assert.equal(health.status, 200);
        const healthJson = await health.json();
        assert.equal(healthJson.status, "ok");

        const versionResp = await fetch(`${BASE}/api/version`);
        assert.equal(versionResp.status, 200);
        assert.equal((await versionResp.json()).version, "v8.0.0");

        const openapiResp = await fetch(`${BASE}/openapi.json`);
        assert.equal(openapiResp.status, 200);
        const openapi = await openapiResp.json();
        assert.equal(openapi.info.title, "Sao Việt Bookmark API");
        assert.match(
          JSON.stringify(openapi.servers ?? []),
          /topic\.aisaoviet\.com/,
        );

        await goto(guest, "/source", "networkidle");
        const body = await guest.locator("body").innerText();
        assert.match(body, /AGPL-3\.0/);
        assert.match(body, /saoviet-v8\.0\.0-source\.tar\.gz/);
        assert.match(body, /Sao Việt Bookmark/);
        await shot(guest, "prod-05-source");

        const archiveUrl = `${BASE}/agpl/saoviet-v8.0.0-source.tar.gz`;
        const size = await probeArchiveSize(archiveUrl);
        if (EXPECTED_SOURCE_SIZE) {
          assert.equal(
            size,
            EXPECTED_SOURCE_SIZE,
            `V8 archive size ${size} != ${EXPECTED_SOURCE_SIZE}`,
          );
        } else {
          assert.ok(
            size > 95_000_000,
            `V8 archive suspiciously small: ${size}`,
          );
        }
      },
    );

    const adminCtx = await browser.newContext({
      viewport: { width: 1280, height: 900 },
    });
    await adminCtx.grantPermissions(["clipboard-read", "clipboard-write"], {
      origin: BASE,
    });
    admin = await adminCtx.newPage();
    admin.setDefaultTimeout(30000);

    await step(
      admin,
      "QA admin signs in, dashboard and admin background jobs render",
      async () => {
        await signIn(admin, ADMIN_EMAIL, PASSWORD);
        await goto(admin, "/dashboard/bookmarks", "networkidle");
        await admin
          .locator(editorSelector)
          .first()
          .waitFor({ state: "visible", timeout: 30000 });
        let body = await admin.locator("body").innerText();
        assert.match(body, /Sao Việt/);
        assert.doesNotMatch(body, /karakeep\.com/i);
        await shot(admin, "prod-06-dashboard-admin");

        await goto(admin, "/admin/background_jobs", "networkidle");
        await admin
          .getByText("Công việc suy luận")
          .first()
          .waitFor({ state: "visible", timeout: 30000 });
        await admin
          .getByText("Công việc nhúng")
          .first()
          .waitFor({ state: "visible", timeout: 30000 });
        await admin.waitForTimeout(1000);
        body = await admin.locator("body").innerText();
        assert.doesNotMatch(body, /karakeep\.com/i);
        await shot(admin, "prod-07-admin-background-jobs");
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
        await shot(admin, "prod-08-invite-dialog-no-smtp");
        await dialog.locator('input[type="email"]').fill(inviteEmail);
        await dialog.locator('button[type="submit"]').click();
        await dialog.waitFor({ state: "hidden", timeout: 30000 });
        await admin.getByText(inviteEmail).first().waitFor({ timeout: 30000 });
        await admin.waitForTimeout(800);
        await shot(admin, "prod-09-invite-created-row");

        const row = admin.locator("tr", { hasText: inviteEmail }).first();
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
          inviteEmail,
          { timeout: 30000 },
        );
      },
    );

    await step(
      admin,
      "list creation and share dialog warn that public list/RSS share private bookmarks",
      async () => {
        await goto(admin, "/dashboard/lists", "networkidle");
        const newListBtn = admin
          .getByRole("button", { name: "Danh sách mới" })
          .first();
        await newListBtn.waitFor({ state: "visible", timeout: 30000 });
        await newListBtn.click();
        const listDialog = admin
          .getByRole("dialog")
          .filter({ hasText: "Danh sách mới" })
          .first();
        await listDialog.waitFor({ state: "visible", timeout: 20000 });
        await listDialog.getByPlaceholder("Tên danh sách").fill(listName);
        await listDialog.getByRole("button", { name: "Tạo danh sách" }).click();
        await admin.waitForURL(/\/dashboard\/lists\/[^/]+/, {
          timeout: 30000,
        });
        created.listId = admin.url().split("/").pop() ?? null;
        assert.ok(created.listId, "created list id missing");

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
            return r.top > 60 && r.top < 220 && r.left > 900;
          });
        });
        assert.ok(targetIndex >= 0, "list options menu trigger not found");
        await admin
          .locator(
            "button:has(svg.lucide-ellipsis), button:has(svg.lucide-more-horizontal)",
          )
          .nth(targetIndex)
          .click();
        await admin
          .getByRole("menuitem", { name: "Chia sẻ danh sách" })
          .click();
        const shareDialog = admin.getByRole("dialog", {
          name: "Chia sẻ danh sách",
        });
        await shareDialog.waitFor({ state: "visible", timeout: 20000 });
        const shareText = await shareDialog.innerText();
        assert.match(shareText, /kể cả dấu trang riêng tư của chủ danh sách/);
        assert.match(shareText, /Nguồn cấp RSS/i);
        await shot(admin, "prod-10-list-public-rss-warning");
        await admin.keyboard.press("Escape");
      },
    );

    await step(
      admin,
      "admin saves community (default) and private bookmarks via UI",
      async () => {
        await goto(admin, "/dashboard/bookmarks", "networkidle");
        const editor = admin.locator(editorSelector).first();
        await editor.waitFor({ state: "visible", timeout: 30000 });
        const form = editor.locator("xpath=ancestor::form");
        const privateCheckbox = form.locator('input[type="checkbox"]');
        assert.equal(
          await privateCheckbox.isChecked(),
          false,
          "new saves must default to community",
        );
        assert.match(await form.innerText(), /Lưu riêng tư/);

        const createBookmark = async (text) => {
          await admin.waitForFunction(
            (sel) => {
              const el = document.querySelector(sel);
              return el && !el.disabled && el.value === "";
            },
            editorSelector,
            { timeout: 30000 },
          );
          await editor.fill(text);
          const [resp] = await Promise.all([
            admin.waitForResponse(
              (r) =>
                r.url().includes("bookmarks.createBookmark") &&
                r.request().method() === "POST",
              { timeout: 30000 },
            ),
            form.locator('button[type="submit"]').click(),
          ]);
          assert.equal(resp.status(), 200, "create bookmark status");
          const payload = await resp.json();
          const id = payload?.[0]?.result?.data?.json?.id;
          assert.ok(
            id,
            `create bookmark id missing: ${JSON.stringify(payload).slice(0, 200)}`,
          );
          await admin.waitForFunction(
            (sel) => {
              const el = document.querySelector(sel);
              return el && !el.disabled && el.value === "";
            },
            editorSelector,
            { timeout: 30000 },
          );
          return id;
        };

        const communityId = await createBookmark(
          `Ghi chú cộng đồng ${communityMarker} về thị trường vàng hôm nay`,
        );
        created.bookmarkIds.push(communityId);
        await privateCheckbox.check();
        assert.equal(await privateCheckbox.isChecked(), true);
        assert.match(await form.innerText(), /Lưu riêng tư/);
        const privateId = await createBookmark(
          `Ghi chú riêng tư ${privateMarker} chỉ quản trị viên xem`,
        );
        created.bookmarkIds.push(privateId);
        await admin.waitForTimeout(500);
        await shot(admin, "prod-11-bookmarks-saved");

        const exported = await admin.evaluate(async () => {
          const r = await fetch("/api/bookmarks/export?format=json");
          return { status: r.status, json: await r.json() };
        });
        assert.equal(exported.status, 200);
        const comm = exported.json.bookmarks.find((b) =>
          (b.content?.text ?? "").includes(communityMarker),
        );
        const priv = exported.json.bookmarks.find((b) =>
          (b.content?.text ?? "").includes(privateMarker),
        );
        assert.ok(comm, "community bookmark missing from export");
        assert.ok(priv, "private bookmark missing from export");
        assert.equal(comm.visibility, "community");
        assert.equal(priv.visibility, "private");
      },
    );

    const memberCtx = await browser.newContext({
      viewport: { width: 1280, height: 900 },
    });
    const member = await memberCtx.newPage();
    member.setDefaultTimeout(30000);
    const outsiderCtx = await browser.newContext({
      viewport: { width: 1280, height: 900 },
    });
    const outsider = await outsiderCtx.newPage();
    outsider.setDefaultTimeout(30000);

    try {
      await step(
        member,
        "member sees admin community bookmark in community feed but never the private one",
        async () => {
          await signIn(member, MEMBER_EMAIL, PASSWORD);
          await goto(member, "/dashboard/community", "networkidle");
          await member.getByRole("tab", { name: "Bookmark" }).click();
          const search = member.getByLabel("Tìm trong cộng đồng...").first();
          await search.waitFor({ state: "visible", timeout: 30000 });
          await search.fill(communityMarker);
          await member
            .getByRole("button", { name: "Lọc", exact: true })
            .click();
          await member.waitForFunction(
            (marker) => document.body.innerText.includes(marker),
            communityMarker,
            { timeout: 30000 },
          );
          let body = await member.locator("body").innerText();
          assert.ok(body.includes(communityMarker));
          assert.ok(!body.includes(privateMarker));
          await shot(member, "prod-12-community-member");

          await search.fill(privateMarker);
          await member
            .getByRole("button", { name: "Lọc", exact: true })
            .click();
          await member.waitForTimeout(2500);
          body = await member.locator("body").innerText();
          assert.ok(
            !body.includes(privateMarker),
            "private bookmark leaked into community feed",
          );

          const exported = await member.evaluate(async () => {
            const r = await fetch("/api/bookmarks/export?format=json");
            return { status: r.status, json: await r.json() };
          });
          assert.equal(exported.status, 200);
          const text = JSON.stringify(exported.json.bookmarks);
          assert.ok(!text.includes(communityMarker));
          assert.ok(!text.includes(privateMarker));
        },
      );

      await step(
        outsider,
        "outsider sees community bookmark but not the private one",
        async () => {
          await signIn(outsider, OUTSIDER_EMAIL, PASSWORD);
          await goto(outsider, "/dashboard/community", "networkidle");
          await outsider.getByRole("tab", { name: "Bookmark" }).click();
          const search = outsider.getByLabel("Tìm trong cộng đồng...").first();
          await search.waitFor({ state: "visible", timeout: 30000 });
          await search.fill(communityMarker);
          await outsider
            .getByRole("button", { name: "Lọc", exact: true })
            .click();
          await outsider.waitForFunction(
            (marker) => document.body.innerText.includes(marker),
            communityMarker,
            { timeout: 30000 },
          );
          await search.fill(privateMarker);
          await outsider
            .getByRole("button", { name: "Lọc", exact: true })
            .click();
          await outsider.waitForTimeout(2500);
          const body = await outsider.locator("body").innerText();
          assert.ok(!body.includes(privateMarker));
        },
      );
    } finally {
      await memberCtx.close();
      await outsiderCtx.close();
    }

    const mobileCtx = await browser.newContext({
      viewport: { width: 375, height: 812 },
    });
    const mobile = await mobileCtx.newPage();
    await step(
      mobile,
      "mobile viewport renders Help and Downloads",
      async () => {
        await goto(mobile, "/downloads", "networkidle");
        await mobile
          .getByText(/Tiện ích trình duyệt|Tải xuống/i)
          .first()
          .waitFor({ timeout: 30000 });
        await shot(mobile, "prod-13-downloads-mobile");
        await goto(mobile, "/help", "networkidle");
        await mobile
          .getByText(/Trợ giúp sử dụng Sao Việt Bookmark/)
          .first()
          .waitFor({ timeout: 30000 });
        await shot(mobile, "prod-14-help-mobile");
      },
    );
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
      await shot(dark, "prod-15-signin-dark");
      await goto(dark, "/help", "networkidle");
      await dark
        .getByText(/Trợ giúp sử dụng Sao Việt Bookmark/)
        .first()
        .waitFor({ timeout: 30000 });
      await shot(dark, "prod-16-help-dark");
    });
    await darkCtx.close();

    await guestCtx.close();
    await cleanup();
    await adminCtx.close();
  } finally {
    await cleanup();
  }
};

try {
  await main();
  if (cleanupErrors.length) {
    console.error("CLEANUP ERRORS:", cleanupErrors);
    process.exitCode = 1;
  }
  console.log(`\nALL ${results.length} V8 production E2E steps passed`);
} catch (err) {
  console.error(`\nV8 production E2E FAILED: ${err?.message ?? err}`);
  process.exitCode = 1;
} finally {
  await browser?.close();
  console.log(
    JSON.stringify({
      results,
      runId: RUN_ID,
      created,
      cleanupErrors,
    }),
  );
}

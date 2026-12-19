// Read-only production/parallel smoke for a deployed V6 stack.
// Uses an existing admin session; creates no data and triggers no scans.
// Env: E2E_BASE_URL, E2E_ADMIN_EMAIL, E2E_ADMIN_PASSWORD, E2E_CHROMIUM_PATH.
import { existsSync } from "node:fs";
import { chromium } from "playwright";

const BASE = (process.env.E2E_BASE_URL ?? "http://localhost:3100").replace(
  /\/+$/,
  "",
);
const EMAIL = process.env.E2E_ADMIN_EMAIL;
const PASSWORD = process.env.E2E_ADMIN_PASSWORD;
const CHROME =
  process.env.E2E_CHROMIUM_PATH ??
  ["/usr/bin/google-chrome", "/usr/bin/chromium"].find((p) => existsSync(p));
if (!EMAIL || !PASSWORD) {
  console.error("E2E_ADMIN_EMAIL and E2E_ADMIN_PASSWORD are required");
  process.exit(2);
}

const results = [];
const browser = await chromium.launch({
  executablePath: CHROME,
  args: ["--no-sandbox"],
});
const context = await browser.newContext({
  viewport: { width: 1280, height: 900 },
});
const page = await context.newPage();

async function step(name, fn) {
  try {
    await fn();
    results.push({ name, ok: true });
    console.log(`PASS ${name}`);
  } catch (err) {
    results.push({ name, ok: false, error: String(err?.message ?? err) });
    console.log(`FAIL ${name}: ${err?.message ?? err}`);
  }
}

try {
  await step("sign in as admin", async () => {
    await page.goto(`${BASE}/signin`, { waitUntil: "domcontentloaded" });
    const email = page
      .locator('input[type="email"], input[name="email"]')
      .first();
    await email.waitFor({ state: "visible", timeout: 30000 });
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
    await email.fill(EMAIL);
    await page
      .locator('input[type="password"], input[name="password"]')
      .first()
      .fill(PASSWORD);
    await page.locator('button[type="submit"]').first().click();
    await page.waitForURL((u) => !u.pathname.startsWith("/signin"), {
      timeout: 30000,
    });
  });

  await step("topics list loads with existing topics", async () => {
    await page.goto(`${BASE}/dashboard/topics`, {
      waitUntil: "domcontentloaded",
    });
    await page
      .getByRole("heading", { level: 1 })
      .first()
      .waitFor({ timeout: 30000 });
    const cards = page.locator(
      'a[href^="/dashboard/topics/"]:not([href$="/new"])',
    );
    await cards.first().waitFor({ timeout: 30000 });
    if ((await cards.count()) < 1) throw new Error("no topic cards");
  });

  await step("topic detail shows summary and citation", async () => {
    const href = await page
      .locator('a[href^="/dashboard/topics/"]:not([href$="/new"])')
      .first()
      .getAttribute("href");
    await page.goto(`${BASE}${href}`, { waitUntil: "domcontentloaded" });
    await page
      .getByRole("heading", { level: 1 })
      .first()
      .waitFor({ timeout: 30000 });
    await page
      .getByText(/Key points|Điểm chính/i)
      .first()
      .waitFor({ timeout: 30000 });
  });

  await step("library list and saved source detail", async () => {
    await page.goto(`${BASE}/dashboard/library`, {
      waitUntil: "domcontentloaded",
    });
    await page
      .getByRole("heading", { level: 1 })
      .first()
      .waitFor({ timeout: 30000 });
    const link = page.locator('a[href^="/dashboard/library/"]').first();
    if ((await link.count()) > 0) {
      await link.click();
      await page
        .getByRole("heading", { level: 1 })
        .first()
        .waitFor({ timeout: 30000 });
    }
  });

  await step("notifications page renders", async () => {
    await page.goto(`${BASE}/dashboard/notifications`, {
      waitUntil: "domcontentloaded",
    });
    await page
      .getByRole("heading", { level: 1 })
      .first()
      .waitFor({ timeout: 30000 });
  });

  await step("admin TopicScanner renders", async () => {
    await page.goto(`${BASE}/admin/topics`, { waitUntil: "domcontentloaded" });
    await page
      .getByRole("heading", { name: /TopicScanner/i })
      .waitFor({ timeout: 30000 });
  });

  await step("AGPL source offer page and archive reachable", async () => {
    const res = await page.goto(`${BASE}/source`, {
      waitUntil: "domcontentloaded",
    });
    if (!res || res.status() !== 200)
      throw new Error(`/source HTTP ${res?.status()}`);
    const href = await page
      .locator('a[href="/agpl/karakeep-v6-source.tar.gz"]')
      .getAttribute("href");
    if (!href) throw new Error("archive link missing");
    const head = await context.request.head(
      `${BASE}/agpl/karakeep-v6-source.tar.gz`,
    );
    if (!head.ok()) throw new Error(`archive HTTP ${head.status()}`);
  });
} finally {
  await browser.close();
}

const failed = results.filter((r) => !r.ok);
console.log(
  JSON.stringify({ base: BASE, total: results.length, failed: failed.length }),
);
if (failed.length) process.exit(1);

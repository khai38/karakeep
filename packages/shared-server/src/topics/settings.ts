import { eq } from "drizzle-orm";

import type { DB } from "@karakeep/db";
import { schema } from "@karakeep/db";
import serverConfig from "@karakeep/shared/config";

export const BUDGET_KEY = "monthly_budget_usd";
export const ALERT_STATE_KEY = "budget_alert_state";
export const LLM_MODEL_KEY = "llm_model";

export async function getSetting<T>(db: DB, key: string): Promise<T | null> {
  const row = await db.query.tsAppSettings.findFirst({
    where: eq(schema.tsAppSettings.key, key),
  });
  if (!row) return null;
  return row.value as T;
}

export function getSettingSync<T>(
  db: Pick<DB, "select">,
  key: string,
  table: typeof schema.tsAppSettings = schema.tsAppSettings,
): T | null {
  const row = db.select().from(table).where(eq(table.key, key)).get();
  if (!row) return null;
  return row.value as T;
}

export async function setSetting(
  db: DB,
  key: string,
  value: unknown,
  actorId?: string | null,
): Promise<void> {
  const now = new Date();
  await db
    .insert(schema.tsAppSettings)
    .values({ key, value, updatedAt: now, updatedBy: actorId ?? null })
    .onConflictDoUpdate({
      target: schema.tsAppSettings.key,
      set: { value, updatedAt: now, updatedBy: actorId ?? null },
    });
}

export function monthBounds(
  now: Date,
  timezone = serverConfig.topics.timezone,
): { start: Date; end: Date } {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: timezone,
    year: "numeric",
    month: "2-digit",
  }).formatToParts(now);
  const year = Number(parts.find((p) => p.type === "year")?.value);
  const month = Number(parts.find((p) => p.type === "month")?.value);
  // Find the UTC instant corresponding to local month start.
  const localStart = Date.UTC(year, month - 1, 1, 0, 0, 0);
  const offsetMs = timezoneOffsetMs(new Date(localStart), timezone);
  const start = new Date(localStart - offsetMs);
  const nextLocalStart = Date.UTC(year, month, 1, 0, 0, 0);
  const end = new Date(
    nextLocalStart - timezoneOffsetMs(new Date(nextLocalStart), timezone),
  );
  return { start, end };
}

function timezoneOffsetMs(date: Date, timezone: string): number {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: timezone,
    hourCycle: "h23",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  }).formatToParts(date);
  const get = (type: string) =>
    Number(parts.find((p) => p.type === type)?.value ?? 0);
  const asUtc = Date.UTC(
    get("year"),
    get("month") - 1,
    get("day"),
    get("hour"),
    get("minute"),
    get("second"),
  );
  return asUtc - date.getTime();
}

export function monthKey(
  now: Date,
  timezone = serverConfig.topics.timezone,
): string {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: timezone,
    year: "numeric",
    month: "2-digit",
  }).formatToParts(now);
  return `${parts.find((p) => p.type === "year")?.value}-${parts.find((p) => p.type === "month")?.value}`;
}

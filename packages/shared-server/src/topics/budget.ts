import { and, eq, gte, lt, sum } from "drizzle-orm";

import type { DB, KarakeepDBTransaction } from "@karakeep/db";
import { schema } from "@karakeep/db";
import serverConfig from "@karakeep/shared/config";

import {
  ALERT_STATE_KEY,
  BUDGET_KEY,
  getSettingSync,
  monthBounds,
  monthKey,
} from "./settings";

export const BUDGET_EXHAUSTED =
  "Ngân sách tháng của nhóm đã hết. Liên hệ quản trị viên để nâng trần chi phí.";

export class BudgetExhaustedError extends Error {
  status = 429;
  constructor() {
    super(BUDGET_EXHAUSTED);
    this.name = "BudgetExhaustedError";
  }
}

export type BudgetLevel = "none" | "ok" | "warn70" | "warn90" | "exceeded";

export interface BudgetStatus {
  limit: number | null;
  spent: number;
  ratio: number | null;
  exceeded: boolean;
  level: BudgetLevel;
}

const LEVEL_ORDER: Record<string, number> = {
  warn70: 1,
  warn90: 2,
  exceeded: 3,
};
type SyncDb = DB | KarakeepDBTransaction;

export function budgetStatusSync(db: SyncDb, now = new Date()): BudgetStatus {
  const { start, end } = monthBounds(now);
  const row = db
    .select({ total: sum(schema.tsUsage.costUsd) })
    .from(schema.tsUsage)
    .where(
      and(
        gte(schema.tsUsage.createdAt, start),
        lt(schema.tsUsage.createdAt, end),
      ),
    )
    .get();
  const spent = Number(row?.total ?? 0);
  const rawLimit = getSettingSync<number | string>(db as DB, BUDGET_KEY);
  const limit = rawLimit ?? serverConfig.topics.defaultMonthlyBudgetUsd ?? null;
  if (limit === null || limit === undefined) {
    return { limit: null, spent, ratio: null, exceeded: false, level: "none" };
  }
  const numericLimit = Number(limit);
  if (spent >= numericLimit) {
    return {
      limit: numericLimit,
      spent,
      ratio: numericLimit === 0 ? null : spent / numericLimit,
      exceeded: true,
      level: "exceeded",
    };
  }
  const exact = numericLimit === 0 ? Infinity : spent / numericLimit;
  const level: BudgetLevel =
    exact >= 0.9 ? "warn90" : exact >= 0.7 ? "warn70" : "ok";
  return { limit: numericLimit, spent, ratio: exact, exceeded: false, level };
}

export async function budgetStatus(
  db: DB,
  now = new Date(),
): Promise<BudgetStatus> {
  return budgetStatusSync(db, now);
}

export function requireBudgetSync(
  db: SyncDb,
  route = "scan",
  now = new Date(),
): void {
  if (budgetStatusSync(db, now).exceeded) {
    recordBudgetAlertSync(db, now, route);
    throw new BudgetExhaustedError();
  }
}

export async function requireBudget(
  db: DB,
  route = "scan",
  now = new Date(),
): Promise<void> {
  requireBudgetSync(db, route, now);
}

/**
 * Notify active admins once per level per month, escalating only upward.
 * Runs in a single SQLite write transaction so concurrent calls cannot double
 * notify.
 */
export function recordBudgetAlertSync(
  db: SyncDb,
  now = new Date(),
  route = "scan",
): BudgetLevel | null {
  if ("transaction" in db && typeof db.transaction === "function") {
    return (db as DB).transaction((tx) => recordBudgetAlertTx(tx, now, route));
  }
  return recordBudgetAlertTx(db, now, route);
}

function recordBudgetAlertTx(
  db: SyncDb,
  now: Date,
  route: string,
): BudgetLevel | null {
  const status = budgetStatusSync(db, now);
  const level = status.level;
  if (level === "none" || level === "ok") return null;
  const month = monthKey(now);
  const state =
    getSettingSync<{ month?: string; level?: string }>(
      db as DB,
      ALERT_STATE_KEY,
    ) ?? {};
  if (
    state.month === month &&
    (LEVEL_ORDER[state.level ?? ""] ?? 0) >= LEVEL_ORDER[level]
  ) {
    return null;
  }
  const nowMs = now;
  db.insert(schema.tsAppSettings)
    .values({
      key: ALERT_STATE_KEY,
      value: { month, level },
      updatedAt: nowMs,
      updatedBy: null,
    })
    .onConflictDoUpdate({
      target: schema.tsAppSettings.key,
      set: { value: { month, level }, updatedAt: nowMs },
    })
    .run();
  const percent = status.ratio !== null ? Math.floor(status.ratio * 100) : 100;
  const payload = { level, percent, month };
  const admins = db
    .select({ id: schema.users.id })
    .from(schema.users)
    .where(eq(schema.users.role, "admin"))
    .all();
  for (const admin of admins) {
    db.insert(schema.tsNotifications)
      .values({
        userId: admin.id,
        kind: "budget_alert",
        payload,
        dedupeKey: `budget:${month}:${level}`,
        createdAt: nowMs,
      })
      .onConflictDoNothing()
      .run();
  }
  if (level === "exceeded") {
    db.insert(schema.tsAnalyticsEvents)
      .values({
        event: "budget_blocked",
        props: { route, month },
        createdAt: nowMs,
      })
      .run();
  }
  return level;
}

export interface UsageInput {
  kind: "llm" | "source";
  provider: string;
  model?: string | null;
  step: string;
  inputTokens?: number;
  outputTokens?: number;
  cachedTokens?: number;
  costUsd: number;
  userId?: string | null;
  topicId?: number | null;
  scanId?: number | null;
}

export function recordUsageSync(
  db: DB,
  usage: UsageInput,
  now = new Date(),
): void {
  db.insert(schema.tsUsage)
    .values({
      kind: usage.kind,
      provider: usage.provider,
      model: usage.model ?? null,
      step: usage.step,
      inputTokens: usage.inputTokens ?? 0,
      outputTokens: usage.outputTokens ?? 0,
      cachedTokens: usage.cachedTokens ?? 0,
      costUsd: usage.costUsd,
      userId: usage.userId ?? null,
      topicId: usage.topicId ?? null,
      scanId: usage.scanId ?? null,
      createdAt: now,
    })
    .run();
  recordBudgetAlertSync(
    db,
    now,
    usage.step === "format"
      ? "format"
      : usage.step === "preview"
        ? "preview"
        : "scan",
  );
}

export async function recordUsage(
  db: DB,
  usage: UsageInput,
  now = new Date(),
): Promise<void> {
  recordUsageSync(db, usage, now);
}

// V5 built-in defaults (backend/app/services/settings_service.py) so a model
// deployed without an admin price row still counts against the budget.
const DEFAULT_MODEL_PRICES: Record<
  string,
  { inputUsdPer1m: number; outputUsdPer1m: number }
> = {
  "deepseek-ai/deepseek-v4.1-flash-1214": {
    inputUsdPer1m: 0.1,
    outputUsdPer1m: 0.35,
  },
  "deepseek-chat": { inputUsdPer1m: 0.28, outputUsdPer1m: 0.42 },
  "qwen-flash": { inputUsdPer1m: 0.05, outputUsdPer1m: 0.4 },
  "glm-4-flash": { inputUsdPer1m: 0, outputUsdPer1m: 0 },
};

export function modelCostSync(
  db: SyncDb,
  model: string,
  inputTokens: number,
  outputTokens: number,
  cachedTokens = 0,
): number {
  const price =
    db
      .select()
      .from(schema.tsModelPrices)
      .where(eq(schema.tsModelPrices.model, model))
      .get() ?? DEFAULT_MODEL_PRICES[model];
  if (!price) return 0;
  const cached = Math.min(Math.max(cachedTokens, 0), inputTokens);
  const fresh = inputTokens - cached;
  return (
    (fresh * price.inputUsdPer1m +
      cached * price.inputUsdPer1m +
      outputTokens * price.outputUsdPer1m) /
    1_000_000
  );
}

export function sourceCostSync(db: SyncDb, source: string): number {
  const price = db
    .select()
    .from(schema.tsSourcePrices)
    .where(eq(schema.tsSourcePrices.source, source))
    .get();
  return price?.unitCostUsd ?? 0;
}

import { and, eq, gte, lt, sum } from "drizzle-orm";

import type { DB, KarakeepDBTransaction } from "@karakeep/db";
import { schema } from "@karakeep/db";
import serverConfig from "@karakeep/shared/config";
import logger from "@karakeep/shared/logger";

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
  relatedWatchId?: number | null;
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
      relatedWatchId: usage.relatedWatchId ?? null,
      createdAt: now,
    })
    .run();
  recordBudgetAlertSync(
    db,
    now,
    usage.step.startsWith("related")
      ? "related"
      : usage.step === "format"
        ? "format"
        : usage.step === "preview"
          ? "preview"
          : usage.step.startsWith("karakeep_")
            ? usage.step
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
  // Upstream default image model (OpenAI list price, per 1M tokens).
  "gpt-4o-mini": { inputUsdPer1m: 0.15, outputUsdPer1m: 0.6 },
  // OpenAI embedding defaults (list price, per 1M input tokens).
  "text-embedding-3-small": { inputUsdPer1m: 0.02, outputUsdPer1m: 0 },
  "text-embedding-3-large": { inputUsdPer1m: 0.13, outputUsdPer1m: 0 },
  // Local CPU/ONNX embedding model: explicitly zero-cost, no external provider.
  "Xenova/paraphrase-multilingual-MiniLM-L12-v2": {
    inputUsdPer1m: 0,
    outputUsdPer1m: 0,
  },
};

export interface ModelPrice {
  inputUsdPer1m: number;
  outputUsdPer1m: number;
  cachedInputUsdPer1m?: number | null;
}

// Deliberately conservative price used only when a provider returns a model
// name we can't match to a configured price. Unknown models are rejected before
// the call; this covers response-side aliases after the call was already paid.
export const UNKNOWN_MODEL_FALLBACK_PRICE: ModelPrice = {
  inputUsdPer1m: 15,
  outputUsdPer1m: 60,
  cachedInputUsdPer1m: 15,
};

const warnedUnknownModels = new Set<string>();

function normalizeModelName(model: string): string {
  return model.trim().toLowerCase();
}

function baseModelName(model: string): string {
  const normalized = normalizeModelName(model);
  const slash = normalized.lastIndexOf("/");
  return slash >= 0 ? normalized.slice(slash + 1) : normalized;
}

export function resolveModelPriceSync(
  db: SyncDb,
  model: string,
): { price: ModelPrice; known: boolean; matchedModel?: string } {
  const rows = db.select().from(schema.tsModelPrices).all();
  const exactRow = rows.find((row) => row.model === model);
  if (exactRow)
    return { price: exactRow, known: true, matchedModel: exactRow.model };
  const exactDefault = DEFAULT_MODEL_PRICES[model];
  if (exactDefault)
    return { price: exactDefault, known: true, matchedModel: model };
  const normalized = normalizeModelName(model);
  const lowerRow = rows.find(
    (row) => normalizeModelName(row.model) === normalized,
  );
  if (lowerRow)
    return { price: lowerRow, known: true, matchedModel: lowerRow.model };
  const lowerDefault = Object.entries(DEFAULT_MODEL_PRICES).find(
    ([key]) => normalizeModelName(key) === normalized,
  );
  if (lowerDefault) {
    return {
      price: lowerDefault[1],
      known: true,
      matchedModel: lowerDefault[0],
    };
  }
  const base = baseModelName(model);
  const baseRow = rows.find((row) => baseModelName(row.model) === base);
  if (baseRow)
    return { price: baseRow, known: true, matchedModel: baseRow.model };
  const baseDefault = Object.entries(DEFAULT_MODEL_PRICES).find(
    ([key]) => baseModelName(key) === base,
  );
  if (baseDefault) {
    return { price: baseDefault[1], known: true, matchedModel: baseDefault[0] };
  }
  return { price: UNKNOWN_MODEL_FALLBACK_PRICE, known: false };
}

export class UnknownModelPriceError extends Error {
  constructor(model: string) {
    super(
      `Chưa cấu hình giá cho model "${model}". Quản trị viên cần thêm giá model trong Quản trị > Bảng giá AI trước khi sử dụng để tránh ghi nhận chi phí sai.`,
    );
    this.name = "UnknownModelPriceError";
  }
}

export function assertKnownModelPriceSync(db: SyncDb, model: string): void {
  const resolved = resolveModelPriceSync(db, model);
  if (!resolved.known) throw new UnknownModelPriceError(model);
}

export function modelCostSync(
  db: SyncDb,
  model: string,
  inputTokens: number,
  outputTokens: number,
  cachedTokens = 0,
): number {
  const { price, known } = resolveModelPriceSync(db, model);
  if (!known && !warnedUnknownModels.has(model)) {
    warnedUnknownModels.add(model);
    logger.warn(
      `[topics] Unknown model price for "${model}", billing with conservative fallback`,
    );
  }
  const cached = Math.min(Math.max(cachedTokens, 0), inputTokens);
  const fresh = inputTokens - cached;
  const cachedRate = price.cachedInputUsdPer1m ?? price.inputUsdPer1m;
  return (
    (fresh * price.inputUsdPer1m +
      cached * cachedRate +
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

import type { DB, KarakeepDBTransaction } from "@karakeep/db";
import serverConfig from "@karakeep/shared/config";
import logger from "@karakeep/shared/logger";

import {
  assertKnownModelPriceSync,
  modelCostSync,
  recordUsageSync,
  requireBudgetSync,
} from "./budget";

type SyncDb = DB | KarakeepDBTransaction;

export const AI_ROUTE_TAG = "karakeep_tag";
export const AI_ROUTE_IMAGE_TAG = "karakeep_image_tag";
export const AI_ROUTE_SUMMARY = "karakeep_summary";
export const AI_ROUTE_SUMMARY_MANUAL = "karakeep_summary_manual";
export const AI_ROUTE_OCR = "karakeep_ocr";
export const AI_ROUTE_EMBEDDING = "karakeep_embedding";
export const AI_ROUTE_SEARCH_EMBEDDING = "karakeep_search_embedding";

export interface AiProviderModel {
  provider: string;
  model: string;
}

export function resolveAiProviderModel(
  kind: "text" | "image",
): AiProviderModel {
  const model =
    kind === "image"
      ? serverConfig.inference.imageModel
      : serverConfig.inference.textModel;
  if (serverConfig.inference.openAIApiKey) {
    return {
      provider: serverConfig.inference.openAIBaseUrl
        ? "openai-compatible"
        : "openai",
      model,
    };
  }
  if (serverConfig.inference.ollamaBaseUrl) {
    return { provider: "ollama", model };
  }
  return { provider: "unknown", model };
}

export function resolveEmbeddingProviderModel(): AiProviderModel {
  if (serverConfig.embedding.localModel) {
    return { provider: "local", model: serverConfig.embedding.localModel };
  }
  if (
    serverConfig.embedding.openAIApiKey ||
    serverConfig.embedding.openAIBaseUrl
  ) {
    const baseUrl =
      serverConfig.embedding.openAIBaseUrl ??
      serverConfig.inference.openAIBaseUrl;
    return {
      provider: baseUrl ? "openai-compatible" : "openai",
      model: serverConfig.embedding.textModel,
    };
  }
  if (serverConfig.inference.openAIApiKey) {
    return {
      provider: serverConfig.inference.openAIBaseUrl
        ? "openai-compatible"
        : "openai",
      model: serverConfig.embedding.textModel,
    };
  }
  if (serverConfig.inference.ollamaBaseUrl) {
    return {
      provider: "ollama",
      model: serverConfig.embedding.textModel,
    };
  }
  return { provider: "unknown", model: serverConfig.embedding.textModel };
}

/**
 * Fail closed before a paid model call: the monthly cap must not be exceeded
 * and the model must have a known price (no silent zero-cost billing).
 */
export function assertAiBudgetSync(
  db: SyncDb,
  route: string,
  model: string,
): void {
  requireBudgetSync(db, route);
  assertKnownModelPriceSync(db, model);
}

export interface AiUsageRecordInput {
  route: string;
  provider: string;
  model: string;
  responseModel?: string;
  userId?: string | null;
  inputTokens?: number | null;
  outputTokens?: number | null;
  cachedTokens?: number | null;
}

export function recordAiUsageSync(db: DB, usage: AiUsageRecordInput): number {
  const model = usage.responseModel?.trim() || usage.model;
  const inputTokens = Math.max(0, Math.floor(usage.inputTokens ?? 0));
  const outputTokens = Math.max(0, Math.floor(usage.outputTokens ?? 0));
  const cachedTokens = Math.min(
    Math.max(0, Math.floor(usage.cachedTokens ?? 0)),
    inputTokens,
  );
  const costUsd = modelCostSync(
    db,
    model,
    inputTokens,
    outputTokens,
    cachedTokens,
  );
  if (!usage.inputTokens && !usage.outputTokens) {
    logger.warn(
      `[ai-budget] ${usage.route}: provider returned no token usage; recorded as 0 tokens`,
    );
  }
  recordUsageSync(db, {
    kind: "llm",
    provider: usage.provider,
    model,
    step: usage.route,
    inputTokens,
    outputTokens,
    cachedTokens,
    costUsd,
    userId: usage.userId ?? null,
  });
  return costUsd;
}

import type { DB } from "@karakeep/db";
import serverConfig from "@karakeep/shared/config";
import logger from "@karakeep/shared/logger";

import {
  assertKnownModelPriceSync,
  modelCostSync,
  recordUsageSync,
  requireBudgetSync,
} from "./budget";
import { LLM_MODEL_KEY, getSettingSync } from "./settings";

export class TopicLlmError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "TopicLlmError";
  }
}

export interface LlmUsageContext {
  userId?: string | null;
  topicId?: number | null;
  scanId?: number | null;
  relatedWatchId?: number | null;
}

export interface LlmJsonResult<T = unknown> {
  data: T;
  model: string;
  provider: string;
  inputTokens: number;
  outputTokens: number;
  costUsd: number;
  truncated: boolean;
}

export interface LlmDeps {
  fetchImpl?: typeof fetch;
  endpoint?: string;
  apiKey?: string;
  model?: string;
}

interface ResolvedClient {
  endpoint: string;
  apiKey?: string;
  model: string;
  provider: string;
}

export function resolveLlmClient(db: DB, deps: LlmDeps = {}): ResolvedClient {
  const settingModel = getSettingSync<string>(db, LLM_MODEL_KEY);
  const model =
    deps.model ??
    settingModel ??
    serverConfig.topics.llmModel ??
    serverConfig.inference.textModel;
  if (deps.endpoint) {
    return {
      endpoint: deps.endpoint,
      apiKey: deps.apiKey,
      model,
      provider: "custom",
    };
  }
  if (
    serverConfig.inference.openAIApiKey &&
    serverConfig.inference.openAIBaseUrl
  ) {
    const base = serverConfig.inference.openAIBaseUrl.replace(/\/+$/, "");
    return {
      endpoint: `${base}/chat/completions`,
      apiKey: serverConfig.inference.openAIApiKey,
      model,
      provider: "openai-compatible",
    };
  }
  if (serverConfig.inference.openAIApiKey) {
    return {
      endpoint: "https://api.openai.com/v1/chat/completions",
      apiKey: serverConfig.inference.openAIApiKey,
      model,
      provider: "openai",
    };
  }
  if (serverConfig.inference.ollamaBaseUrl) {
    const base = serverConfig.inference.ollamaBaseUrl.replace(/\/+$/, "");
    return {
      endpoint: `${base}/v1/chat/completions`,
      model,
      provider: "ollama",
    };
  }
  throw new TopicLlmError(
    "Chưa cấu hình nhà cung cấp AI (OPENAI_API_KEY/OPENAI_BASE_URL hoặc OLLAMA_BASE_URL).",
  );
}

export function llmConfigured(): boolean {
  return Boolean(
    serverConfig.inference.openAIApiKey || serverConfig.inference.ollamaBaseUrl,
  );
}

function stripFence(raw: string): string {
  const fence = raw.match(/^\s*```(?:json)?\s*([\s\S]*?)\s*```\s*$/i);
  return (fence ? fence[1] : raw).trim();
}

export function parseJsonLoose(raw: string): unknown {
  const text = stripFence(raw);
  try {
    return JSON.parse(text);
  } catch (err) {
    const first = text.indexOf("{");
    const last = text.lastIndexOf("}");
    if (first >= 0 && last > first) {
      try {
        return JSON.parse(text.slice(first, last + 1));
      } catch {
        // fall through
      }
    }
    throw err;
  }
}

export function salvageJsonArray(
  raw: string,
  key: string,
): Record<string, unknown> | null {
  const match = raw.match(
    new RegExp(`"${key.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}"\\s*:\\s*\\[`),
  );
  if (!match || match.index === undefined) return null;
  let pos = match.index + match[0].length;
  const decoder = new JsonDecoder();
  const items: unknown[] = [];
  while (pos < raw.length) {
    while (pos < raw.length && /\s/.test(raw[pos])) pos++;
    if (pos >= raw.length || raw[pos] === "]") break;
    try {
      const { value, end } = decoder.decode(raw, pos);
      items.push(value);
      pos = end;
    } catch {
      break;
    }
    while (pos < raw.length && /\s/.test(raw[pos])) pos++;
    if (raw[pos] === ",") pos++;
    else break;
  }
  return items.length > 0 ? { [key]: items } : null;
}

class JsonDecoder {
  decode(raw: string, pos: number): { value: unknown; end: number } {
    let i = pos;
    while (i < raw.length && /\s/.test(raw[i])) i++;
    if (raw.startsWith('"', i)) {
      let out = '"';
      i++;
      while (i < raw.length) {
        const ch = raw[i];
        out += ch;
        if (ch === "\\") {
          i++;
          if (i < raw.length) out += raw[i];
        } else if (ch === '"') {
          i++;
          break;
        }
        i++;
      }
      return { value: JSON.parse(out), end: i };
    }
    if (raw[i] === "{" || raw[i] === "[") {
      const start = i;
      let depth = 0;
      let inStr = false;
      for (; i < raw.length; i++) {
        const ch = raw[i];
        if (inStr) {
          if (ch === "\\") i++;
          else if (ch === '"') inStr = false;
        } else if (ch === '"') inStr = true;
        else if (ch === "{" || ch === "[") depth++;
        else if (ch === "}" || ch === "]") {
          depth--;
          if (depth === 0) {
            i++;
            return { value: JSON.parse(raw.slice(start, i)), end: i };
          }
        }
      }
      throw new Error("unterminated");
    }
    const m = raw
      .slice(i)
      .match(/^(-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?|true|false|null)/);
    if (!m) throw new Error("unexpected token");
    return { value: JSON.parse(m[1]), end: i + m[1].length };
  }
}

export async function callLlmJson<T = unknown>(
  db: DB,
  step: string,
  system: string,
  user: string,
  opts: {
    ctx?: LlmUsageContext;
    maxTokens?: number;
    deps?: LlmDeps;
    route?: string;
    timeoutMs?: number;
    salvageKey?: string;
  } = {},
): Promise<LlmJsonResult<T>> {
  const deps = opts.deps ?? {};
  const route = opts.route ?? step;
  requireBudgetSync(db, route);
  const client = resolveLlmClient(db, deps);
  assertKnownModelPriceSync(db, client.model);
  const fetchImpl = deps.fetchImpl ?? fetch;
  let maxTokens = opts.maxTokens ?? serverConfig.topics.llmMaxOutputTokens;
  const payloadBase: Record<string, unknown> = {
    model: client.model,
    messages: [
      { role: "system", content: system },
      { role: "user", content: user },
    ],
    temperature: 0.2,
    response_format: { type: "json_object" },
  };
  if (serverConfig.topics.llmReasoningEffort) {
    payloadBase.reasoning_effort = serverConfig.topics.llmReasoningEffort;
  }
  let lastErr: unknown = null;
  for (let attempt = 0; attempt < 2; attempt++) {
    // Re-check before every paid attempt: an earlier attempt or a concurrent
    // scan may have crossed the monthly cap.
    requireBudgetSync(db, route);
    const body = { ...payloadBase, max_tokens: maxTokens };
    let response: Response | null = null;
    for (let httpAttempt = 0; httpAttempt < 2; httpAttempt++) {
      try {
        response = await fetchImpl(client.endpoint, {
          method: "POST",
          headers: {
            "content-type": "application/json",
            ...(client.apiKey
              ? { authorization: `Bearer ${client.apiKey}` }
              : {}),
          },
          body: JSON.stringify(body),
          signal: AbortSignal.timeout(opts.timeoutMs ?? 90_000),
        });
        if (response.ok) break;
        const errText = await response.text().catch(() => "");
        if (response.status === 429 || response.status >= 500) {
          lastErr = new Error(
            `HTTP ${response.status}: ${errText.slice(0, 300)}`,
          );
          response = null;
          if (httpAttempt === 0) await new Promise((r) => setTimeout(r, 1500));
          continue;
        }
        throw new TopicLlmError(
          `AI trả lỗi HTTP ${response.status} ở bước ${step}: ${errText.slice(0, 300)}`,
        );
      } catch (err) {
        if (err instanceof TopicLlmError) throw err;
        lastErr = err;
        if (httpAttempt === 0) await new Promise((r) => setTimeout(r, 1500));
        response = null;
      }
    }
    if (!response || !response.ok) {
      throw new TopicLlmError(
        `Không gọi được AI ở bước ${step}: ${lastErr instanceof Error ? lastErr.message : String(lastErr)}`,
      );
    }
    const payload = (await response.json()) as {
      choices?: {
        message?: { content?: string };
        finish_reason?: string;
      }[];
      usage?: {
        prompt_tokens?: number;
        completion_tokens?: number;
        total_tokens?: number;
        prompt_tokens_details?: { cached_tokens?: number };
      };
      model?: string;
    };
    const choice = payload.choices?.[0];
    const content = choice?.message?.content ?? "";
    const inputTokens =
      payload.usage?.prompt_tokens ?? payload.usage?.total_tokens ?? 0;
    const outputTokens = payload.usage?.completion_tokens ?? 0;
    const cachedTokens =
      payload.usage?.prompt_tokens_details?.cached_tokens ?? 0;
    const usedModel = payload.model ?? client.model;
    const costUsd = modelCostSync(
      db,
      usedModel,
      inputTokens,
      outputTokens,
      cachedTokens,
    );
    if (!payload.usage) {
      logger.warn(
        `TopicScanner LLM step ${step}: response has no usage; tokens recorded as 0`,
      );
    }
    recordUsageSync(db, {
      kind: "llm",
      provider: client.provider,
      model: usedModel,
      step,
      inputTokens,
      outputTokens,
      cachedTokens,
      costUsd,
      userId: opts.ctx?.userId ?? null,
      topicId: opts.ctx?.topicId ?? null,
      scanId: opts.ctx?.scanId ?? null,
      relatedWatchId: opts.ctx?.relatedWatchId ?? null,
    });
    const truncated = choice?.finish_reason === "length";
    if (!content.trim()) {
      lastErr = new Error(
        truncated
          ? `AI bị cắt ở bước ${step} do giới hạn token đầu ra.`
          : `AI không trả nội dung ở bước ${step}.`,
      );
      if (truncated && attempt === 0) {
        maxTokens = Math.min(maxTokens * 2, 8192);
        continue;
      }
      throw new TopicLlmError(
        `Không gọi được AI ở bước ${step}: ${lastErr instanceof Error ? lastErr.message : String(lastErr)}`,
      );
    }
    try {
      const data = parseJsonLoose(content) as T;
      return {
        data,
        model: usedModel,
        provider: client.provider,
        inputTokens,
        outputTokens,
        costUsd,
        truncated,
      };
    } catch (err) {
      if (opts.salvageKey) {
        const salvaged = salvageJsonArray(content, opts.salvageKey);
        if (salvaged) {
          return {
            data: salvaged as T,
            model: usedModel,
            provider: client.provider,
            inputTokens,
            outputTokens,
            costUsd,
            truncated: true,
          };
        }
      }
      lastErr = new Error(
        `AI trả JSON không hợp lệ ở bước ${step}: ${err instanceof Error ? err.message : String(err)}`,
      );
      if (attempt === 0) {
        maxTokens = Math.min(maxTokens * 2, 8192);
        continue;
      }
      throw new TopicLlmError(
        lastErr instanceof Error ? lastErr.message : String(lastErr),
      );
    }
  }
  throw new TopicLlmError(
    `Không gọi được AI ở bước ${step}: ${lastErr instanceof Error ? lastErr.message : String(lastErr)}`,
  );
}

export async function getModelForPrice(db: DB): Promise<string> {
  const row = await db.query.tsModelPrices.findFirst();
  return (
    getSettingSync<string>(db, LLM_MODEL_KEY) ??
    row?.model ??
    serverConfig.topics.llmModel
  );
}

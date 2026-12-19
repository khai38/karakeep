import fs from "node:fs";
import path from "node:path";

import serverConfig from "./config";
import type { EmbeddingClient, EmbeddingResponse } from "./inference";
import logger from "./logger";

interface TokenizerEncoded {
  input_ids?: {
    data?: { length?: number };
    dims?: number[];
  };
}

interface FeatureExtractor {
  (
    texts: string[],
    opts: { pooling: "mean"; normalize: boolean },
  ): Promise<{ tolist(): unknown }>;
  tokenizer?: (
    texts: string[],
    opts: { truncation: boolean; padding?: boolean },
  ) => TokenizerEncoded | Promise<TokenizerEncoded>;
}

let extractorPromise: Promise<FeatureExtractor> | null = null;

function resolveLocalModelCacheDir(): string {
  return (
    serverConfig.embedding.localCacheDir ??
    path.join(serverConfig.dataDir || "./data", "models")
  );
}

async function getExtractor(): Promise<FeatureExtractor> {
  if (extractorPromise) {
    return await extractorPromise;
  }
  const model = serverConfig.embedding.localModel;
  if (!model) {
    throw new Error("EMBEDDING_LOCAL_MODEL chưa được cấu hình");
  }
  const cacheDir = resolveLocalModelCacheDir();
  extractorPromise = (async () => {
    fs.mkdirSync(cacheDir, { recursive: true });
    const transformers = await import("@huggingface/transformers");
    transformers.env.cacheDir = cacheDir;
    transformers.env.allowLocalModels = true;
    transformers.env.allowRemoteModels = true;
    logger.info(
      `[embeddings] Loading local embedding model ${model} (dtype ${serverConfig.embedding.localDtype}) from ${cacheDir}`,
    );
    const extractor = await transformers.pipeline("feature-extraction", model, {
      dtype: serverConfig.embedding.localDtype,
    });
    logger.info(`[embeddings] Local embedding model ${model} loaded`);
    return extractor as unknown as FeatureExtractor;
  })().catch((err) => {
    // Do not cache a failed load; a later job can retry after the model cache
    // or network is fixed.
    extractorPromise = null;
    throw err;
  });
  return await extractorPromise;
}

function parseEmbeddings(raw: unknown, expectedCount: number): number[][] {
  if (
    !Array.isArray(raw) ||
    !raw.every(
      (row) =>
        Array.isArray(row) &&
        row.every(
          (value) => typeof value === "number" && Number.isFinite(value),
        ),
    )
  ) {
    throw new Error("Local embedding model returned a non-numeric embedding");
  }
  const embeddings = raw as number[][];
  if (embeddings.length !== expectedCount) {
    throw new Error(
      `Local embedding model returned ${embeddings.length} embeddings for ${expectedCount} inputs`,
    );
  }
  const expectedDimensions = serverConfig.embedding.dimensions;
  for (const [index, embedding] of embeddings.entries()) {
    if (embedding.length !== expectedDimensions) {
      throw new Error(
        `Got embedding response item ${index} with ${embedding.length} dimensions from local model ${serverConfig.embedding.localModel}; expected ${expectedDimensions} configured by EMBEDDING_DIMENSIONS`,
      );
    }
  }
  return embeddings;
}

async function countTokens(
  extractor: FeatureExtractor,
  inputs: string[],
): Promise<number | undefined> {
  if (!extractor.tokenizer) {
    return undefined;
  }
  try {
    let total = 0;
    // Tokenize each input separately so padded batches don't inflate the count.
    for (const input of inputs) {
      const encoded = await Promise.resolve(
        extractor.tokenizer([input], { truncation: true }),
      );
      const length = encoded?.input_ids?.data?.length;
      if (typeof length !== "number") {
        return undefined;
      }
      total += length;
    }
    return total > 0 ? total : undefined;
  } catch (err) {
    logger.debug(
      `[embeddings] Could not count local model tokens: ${err instanceof Error ? err.message : String(err)}`,
    );
    return undefined;
  }
}

/**
 * CPU/ONNX embedding client backed by @huggingface/transformers. It makes no
 * external API calls at inference time once the model is cached locally, so it
 * is explicitly priced at zero in the budget ledger.
 */
export class LocalEmbeddingClient implements EmbeddingClient {
  async generateEmbeddingFromText(
    inputs: string[],
  ): Promise<EmbeddingResponse> {
    const extractor = await getExtractor();
    const tokens = await countTokens(extractor, inputs);
    const output = await extractor(inputs, {
      pooling: "mean",
      normalize: true,
    });
    const embeddings = parseEmbeddings(output.tolist(), inputs.length);
    return {
      embeddings,
      totalTokens: tokens,
      promptTokens: tokens,
      inputTokens: tokens,
      model: serverConfig.embedding.localModel,
    };
  }
}

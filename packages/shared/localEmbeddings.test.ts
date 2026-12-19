import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import serverConfig from "./config";

const pipelineMock = vi.hoisted(() => vi.fn());
const tokenizerMock = vi.hoisted(() => vi.fn());

vi.mock("@huggingface/transformers", () => ({
  env: { cacheDir: "", allowLocalModels: false, allowRemoteModels: true },
  pipeline: pipelineMock,
}));

describe("LocalEmbeddingClient", () => {
  const originalLocalModel = serverConfig.embedding.localModel;
  const originalDimensions = serverConfig.embedding.dimensions;

  beforeEach(() => {
    pipelineMock.mockReset();
    tokenizerMock.mockReset();
  });

  afterEach(() => {
    serverConfig.embedding.localModel = originalLocalModel;
    serverConfig.embedding.dimensions = originalDimensions;
  });

  it("returns normalized vectors and token counts from the local pipeline", async () => {
    serverConfig.embedding.localModel =
      "Xenova/paraphrase-multilingual-MiniLM-L12-v2";
    serverConfig.embedding.dimensions = 3;
    tokenizerMock.mockReturnValue({
      input_ids: { data: [1n, 2n, 3n, 4n, 5n] },
    });
    pipelineMock.mockResolvedValue(
      Object.assign(
        async (texts: string[]) => ({
          tolist: () =>
            texts.map((_, i) => [0.1 + i * 0.3, 0.2 + i * 0.3, 0.3 + i * 0.3]),
        }),
        { tokenizer: tokenizerMock },
      ),
    );
    const { LocalEmbeddingClient } = await import("./localEmbeddings");
    const client = new LocalEmbeddingClient();

    const result = await client.generateEmbeddingFromText([
      "xin chào",
      "hello",
    ]);

    expect(result.embeddings).toEqual([
      [0.1, 0.2, 0.3],
      [0.4, 0.5, 0.6],
    ]);
    expect(result.inputTokens).toBe(10);
    expect(result.promptTokens).toBe(10);
    expect(result.model).toBe("Xenova/paraphrase-multilingual-MiniLM-L12-v2");
    expect(pipelineMock).toHaveBeenCalledOnce();
  });

  it("rejects vectors whose dimensions do not match EMBEDDING_DIMENSIONS", async () => {
    serverConfig.embedding.localModel =
      "Xenova/paraphrase-multilingual-MiniLM-L12-v2";
    serverConfig.embedding.dimensions = 4;
    tokenizerMock.mockReturnValue({ input_ids: { data: [1n, 2n] } });
    pipelineMock.mockResolvedValue(
      Object.assign(
        async (texts: string[]) => ({
          tolist: () => texts.map(() => [0.1, 0.2, 0.3]),
        }),
        { tokenizer: tokenizerMock },
      ),
    );
    const { LocalEmbeddingClient } = await import("./localEmbeddings");
    const client = new LocalEmbeddingClient();

    await expect(client.generateEmbeddingFromText(["một"])).rejects.toThrow(
      /expected 4 configured by EMBEDDING_DIMENSIONS/,
    );
  });
});

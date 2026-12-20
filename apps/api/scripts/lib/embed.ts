// Node-only: calls a Workers AI embedding model from a script, using the AI binding that wrangler
// proxies for us (it reuses your `wrangler login`, so no API token is needed).
import { getPlatformProxy } from "wrangler";
import {
  buildEmbeddingInput,
  parseEmbeddingResponse,
  type EmbeddingKind,
  type EmbeddingSettings,
} from "../../src/kb/embedding";

type AiBinding = { run(model: string, input: unknown): Promise<unknown> };

export type EmbedderSettings = EmbeddingSettings;

export type Embedder = {
  /** Embeds chunk text as it is. */
  embedDocuments(texts: string[]): Promise<Float32Array[]>;
  /** Embeds questions the way the Worker will (query prefix or instruction included). */
  embedQueries(texts: string[]): Promise<Float32Array[]>;
  dispose(): Promise<void>;
};

/** Workers AI accepts at most 100 texts per call. */
const BATCH_SIZE = 100;

function explain(error: unknown): Error {
  const message = error instanceof Error ? error.message : String(error);
  const hint = /auth|login|token|credential|401|403/i.test(message)
    ? " (are you signed in? run `npx wrangler login`)"
    : "";
  return new Error(`Workers AI call failed: ${message}${hint}`);
}

export async function createEmbedder(settings: EmbedderSettings): Promise<Embedder> {
  const proxy = await getPlatformProxy<{ AI?: AiBinding }>({
    configPath: "wrangler.ingest.jsonc",
    persist: false,
  }).catch((error) => {
    throw explain(error);
  });
  const ai = proxy.env.AI;
  if (!ai) {
    await proxy.dispose();
    throw new Error("the AI binding is unavailable; run `npx wrangler login` and try again");
  }

  async function embedBatch(kind: EmbeddingKind, batch: string[]): Promise<Float32Array[]> {
    for (let attempt = 1; ; attempt++) {
      try {
        const response = await ai!.run(settings.model, buildEmbeddingInput(settings, kind, batch));
        return parseEmbeddingResponse(response, batch.length);
      } catch (error) {
        if (attempt >= 2) throw explain(error);
        await new Promise((resolve) => setTimeout(resolve, 1500));
      }
    }
  }

  async function embedAll(kind: EmbeddingKind, texts: string[]): Promise<Float32Array[]> {
    const vectors: Float32Array[] = [];
    for (let i = 0; i < texts.length; i += BATCH_SIZE) {
      vectors.push(...(await embedBatch(kind, texts.slice(i, i + BATCH_SIZE))));
    }
    return vectors;
  }

  return {
    embedDocuments: (texts) => embedAll("document", texts),
    embedQueries: (texts) => embedAll("query", texts),
    dispose: () => proxy.dispose(),
  };
}

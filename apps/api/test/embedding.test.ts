import { describe, expect, it } from "vitest";
import {
  QWEN_QUERY_INSTRUCTION,
  buildEmbeddingInput,
  parseEmbeddingResponse,
  type EmbeddingSettings,
} from "../src/kb/embedding";

const bge: EmbeddingSettings = {
  model: "@cf/baai/bge-base-en-v1.5",
  pooling: "cls",
  queryPrefix: "Q: ",
};
const gemma: EmbeddingSettings = {
  model: "@cf/google/embeddinggemma-300m",
  pooling: "none",
  queryPrefix: "",
};
const qwen: EmbeddingSettings = {
  model: "@cf/qwen/qwen3-embedding-0.6b",
  pooling: "none",
  queryPrefix: "",
};

describe("buildEmbeddingInput", () => {
  it("sends bge text with its pooling, and adds the prefix to queries only", () => {
    expect(buildEmbeddingInput(bge, "document", ["a", "b"])).toEqual({
      text: ["a", "b"],
      pooling: "cls",
    });
    expect(buildEmbeddingInput(bge, "query", ["a"])).toEqual({ text: ["Q: a"], pooling: "cls" });
  });

  it("omits pooling for models without that option", () => {
    expect(buildEmbeddingInput(gemma, "document", ["a"])).toEqual({ text: ["a"] });
  });

  it("sends Qwen3 documents as documents and questions as queries with an instruction", () => {
    expect(buildEmbeddingInput(qwen, "document", ["a"])).toEqual({ documents: ["a"] });
    expect(buildEmbeddingInput(qwen, "query", ["a"])).toEqual({
      queries: ["a"],
      instruction: QWEN_QUERY_INSTRUCTION,
    });
  });
});

describe("parseEmbeddingResponse", () => {
  it("returns one unit-length vector per input", () => {
    const [first, second] = parseEmbeddingResponse(
      {
        data: [
          [3, 4],
          [0, 2],
        ],
      },
      2,
    );
    expect(Array.from(first)).toEqual([expect.closeTo(0.6), expect.closeTo(0.8)]);
    expect(Array.from(second)).toEqual([0, 1]);
  });

  it.each([
    ["a missing data field", {}],
    ["null", null],
    ["the wrong number of vectors", { data: [[1, 2]] }],
    ["an empty vector", { data: [[], [1]] }],
    ["non-numeric values", { data: [["x"], [1]] }],
  ])("rejects %s", (_name, response) => {
    expect(() => parseEmbeddingResponse(response, 2)).toThrow(/unexpected response shape/);
  });
});

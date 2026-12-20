import { env } from "cloudflare:workers";
import { describe, expect, it, vi } from "vitest";
import { withChain, type ChainLink } from "../src/llm/fallback";
import { LlmError, type LlmChunk, type LlmProvider } from "../src/llm/groq";
import { reportLlmFailure } from "../src/llm/health";
import { fakeLlm, fakeMailer } from "./helpers";

const named = (llm: LlmProvider, id: string): LlmProvider => ({ ...llm, id, model: `${id}-model` });
const link = (llm: LlmProvider, id: string, spent = false): ChainLink => ({
  provider: named(llm, id),
  spent,
});
const collect = async (llm: LlmProvider, signal = new AbortController().signal) => {
  const out: LlmChunk[] = [];
  for await (const c of llm.stream([], signal)) out.push(c);
  return out;
};
const texts = async (llm: LlmProvider) =>
  (await collect(llm)).flatMap((c) => ("text" in c ? [c.text] : [])).join("");

describe("withChain", () => {
  it("serves from the first link, tags it with servedBy, and never touches the second", async () => {
    const second = fakeLlm(["never"]);
    const llm = withChain([
      link(fakeLlm(["a", "b"], ["a", "b"]).llm, "one"),
      link(second.llm, "two"),
    ]);
    const chunks = await collect(llm);
    expect(chunks[0]).toEqual({ servedBy: { provider: "one", model: "one-model" } });
    expect(chunks.flatMap((c) => ("text" in c ? [c.text] : [])).join("")).toBe("ab");
    expect(second.calls).toHaveLength(0);
  });

  it("skips a spent link without calling it or reporting a failure", async () => {
    const spent = fakeLlm(["never"]);
    const onFailure = vi.fn();
    const llm = withChain([link(spent.llm, "one", true), link(fakeLlm(["ok"]).llm, "two")], {
      onFailure,
    });
    expect((await collect(llm))[0]).toEqual({ servedBy: { provider: "two", model: "two-model" } });
    expect(spent.calls).toHaveLength(0);
    expect(onFailure).not.toHaveBeenCalled();
  });

  it("moves on after a 429, asks for a cooldown, and reports the failure", async () => {
    const err = new LlmError("rate_limited", "one 429", 30);
    const onFailure = vi.fn();
    const onRateLimited = vi.fn();
    const llm = withChain([link(fakeLlm(err).llm, "one"), link(fakeLlm(["ok"]).llm, "two")], {
      onFailure,
      onRateLimited,
    });
    expect(await texts(llm)).toBe("ok");
    expect(onRateLimited).toHaveBeenCalledWith("one", 30);
    expect(onFailure).toHaveBeenCalledWith("one", err);
  });

  it("moves on after unavailable with no cooldown", async () => {
    const onRateLimited = vi.fn();
    const llm = withChain(
      [
        link(fakeLlm(new LlmError("unavailable", "one 503")).llm, "one"),
        link(fakeLlm(["ok"]).llm, "two"),
      ],
      { onRateLimited },
    );
    expect(await texts(llm)).toBe("ok");
    expect(onRateLimited).not.toHaveBeenCalled();
  });

  it("walks the whole chain: 429, 503, then the last link", async () => {
    const llm = withChain([
      link(fakeLlm(new LlmError("rate_limited", "a")).llm, "a"),
      link(fakeLlm(new LlmError("unavailable", "b")).llm, "b"),
      link(fakeLlm(["end"]).llm, "c"),
    ]);
    expect(await texts(llm)).toBe("end");
  });

  it("throws rate_limited when every link is spent", async () => {
    const llm = withChain([link(fakeLlm().llm, "a", true), link(fakeLlm().llm, "b", true)]);
    await expect(texts(llm)).rejects.toMatchObject({ kind: "rate_limited" });
  });

  it("throws rate_limited when one link was 429 and another unavailable", async () => {
    const llm = withChain([
      link(fakeLlm(new LlmError("rate_limited", "a")).llm, "a"),
      link(fakeLlm(new LlmError("unavailable", "b")).llm, "b"),
    ]);
    await expect(texts(llm)).rejects.toMatchObject({ kind: "rate_limited" });
  });

  it("throws the first link's error when all are unavailable", async () => {
    const llm = withChain([
      link(fakeLlm(new LlmError("unavailable", "e1")).llm, "a"),
      link(fakeLlm(new LlmError("unavailable", "e2")).llm, "b"),
    ]);
    await expect(texts(llm)).rejects.toMatchObject({ kind: "unavailable", message: "e1" });
  });

  it("throws unavailable for an empty chain", async () => {
    await expect(texts(withChain([]))).rejects.toMatchObject({ kind: "unavailable" });
  });

  it("re-throws at once when the visitor pressed Stop", async () => {
    const controller = new AbortController();
    controller.abort();
    const onFailure = vi.fn();
    const second = fakeLlm(["never"]);
    const llm = withChain(
      [link(fakeLlm(new LlmError("unavailable", "x")).llm, "a"), link(second.llm, "b")],
      { onFailure },
    );
    await expect(collect(llm, controller.signal)).rejects.toBeInstanceOf(LlmError);
    expect(onFailure).not.toHaveBeenCalled();
    expect(second.calls).toHaveLength(0);
  });

  it("re-throws a plain Error without touching the next link", async () => {
    const second = fakeLlm(["never"]);
    const llm = withChain([link(fakeLlm().llm, "a"), link(second.llm, "b")]); // no replies: plain Error
    await expect(texts(llm)).rejects.toThrow("unexpected LLM call");
    expect(second.calls).toHaveLength(0);
  });

  it("does not switch once text is out", async () => {
    const broken: LlmProvider = {
      ...fakeLlm().llm,
      async *stream() {
        yield { text: "a" };
        throw new LlmError("unavailable", "cut off");
      },
    };
    const second = fakeLlm(["never"]);
    const llm = withChain([link(broken, "a"), link(second.llm, "b")]);
    await expect(texts(llm)).rejects.toMatchObject({ message: "cut off" });
    expect(second.calls).toHaveLength(0);
  });
});

describe("reportLlmFailure (real local D1)", () => {
  it("counts every failure and emails the owner exactly once a day", async () => {
    const day = new Date().toISOString().slice(0, 10);
    await env.DB.prepare("DELETE FROM usage_daily WHERE day = ?").bind(day).run();
    const { mailer, sent } = fakeMailer();
    for (let i = 0; i < 4; i++) {
      await reportLlmFailure(env, mailer, "groq", new LlmError("unavailable", "groq 503"));
    }
    expect(sent.map((s) => s.kind)).toEqual(["provider_alert"]);
    expect(sent[0].email.subject).toContain("groq");
    const row = await env.DB.prepare("SELECT llm_failures FROM usage_daily WHERE day = ?")
      .bind(day)
      .first();
    expect(row).toEqual({ llm_failures: 4 });
  });
});

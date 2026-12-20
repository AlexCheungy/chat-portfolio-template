import { describe, expect, it } from "vitest";
import { builtIn, fetchChips } from "./suggested";

const reply = (body: unknown, status = 200) => async () => new Response(JSON.stringify(body), { status });

describe("fetchChips", () => {
  it("returns the owner's chips", async () => {
    const chips = [{ question: "Hi?", topic: null }];
    expect(await fetchChips(reply({ chips }) as typeof fetch)).toEqual(chips);
  });

  it("returns null for an empty list, an error status, and a failed call", async () => {
    expect(await fetchChips(reply({ chips: [] }) as typeof fetch)).toBeNull();
    expect(await fetchChips(reply({ error: "x" }, 500) as typeof fetch)).toBeNull();
    expect(
      await fetchChips((async () => {
        throw new Error("offline");
      }) as typeof fetch),
    ).toBeNull();
  });

  it("the built-in list pairs each question with its topic", () => {
    expect(builtIn[0]).toEqual({ question: "What roles is Pat looking for?", topic: "Roles" });
  });
});

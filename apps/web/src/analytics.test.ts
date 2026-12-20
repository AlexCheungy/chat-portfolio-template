import { describe, expect, it } from "vitest";
import { eventBody, sessionId } from "./analytics";

const UUID = /^[0-9a-f-]{36}$/;

describe("eventBody", () => {
  it("takes the ref from the query and turns an empty referrer into null", () => {
    const body = eventBody("pageview", { pathname: "/", search: "?ref=acme&x=1" }, "", "s");
    expect(body).toEqual({ kind: "pageview", sessionId: "s", path: "/", ref: "acme", referrer: null });
  });

  it("has no ref without one", () => {
    expect(eventBody("chat_start", { pathname: "/", search: "" }, "https://a.com/", "s")).toMatchObject({
      ref: null,
      referrer: "https://a.com/",
    });
  });
});

describe("sessionId", () => {
  const store = () => {
    const map = new Map<string, string>();
    return { getItem: (k: string) => map.get(k) ?? null, setItem: (k: string, v: string) => void map.set(k, v) };
  };

  it("creates and stores an id, then reuses it", () => {
    const s = store();
    const id = sessionId(s);
    expect(id).toMatch(UUID);
    expect(sessionId(s)).toBe(id);
  });

  it("returns a fresh id when storage throws", () => {
    const broken = {
      getItem: () => {
        throw new Error("blocked");
      },
      setItem: () => {},
    };
    expect(sessionId(broken)).toMatch(UUID);
  });
});

import { describe, expect, it } from "vitest";
import { ago, isOverdue } from "./format";

const now = Date.parse("2026-12-03T12:00:00.000Z");
const before = (ms: number) => new Date(now - ms).toISOString();
const MIN = 60_000;
const HOUR = 60 * MIN;

describe("ago", () => {
  it("formats minutes, hours and days", () => {
    expect(ago(before(5 * MIN), now)).toBe("5m");
    expect(ago(before(3 * HOUR + 20 * MIN), now)).toBe("3h");
    expect(ago(before(52 * HOUR), now)).toBe("2d 4h");
    expect(ago(before(48 * HOUR), now)).toBe("2d");
    expect(ago(before(-MIN), now)).toBe("0m");
  });
});

describe("isOverdue", () => {
  it("turns over at 48 hours", () => {
    expect(isOverdue(before(47 * HOUR + 59 * MIN), now)).toBe(false);
    expect(isOverdue(before(48 * HOUR + MIN), now)).toBe(true);
  });
});

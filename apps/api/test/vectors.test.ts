import { describe, expect, it } from "vitest";
import { decodeVector, dot, encodeVector, normalize } from "../src/kb/vectors";

describe("normalize", () => {
  it("scales a vector to unit length", () => {
    const unit = normalize([3, 4]);
    expect(unit[0]).toBeCloseTo(0.6);
    expect(unit[1]).toBeCloseTo(0.8);
    expect(dot(unit, unit)).toBeCloseTo(1);
  });

  it("rejects the zero vector", () => {
    expect(() => normalize([0, 0, 0])).toThrow(/zero/);
  });

  it("rejects non-finite values", () => {
    expect(() => normalize([1, Number.NaN])).toThrow();
    expect(() => normalize([1, Number.POSITIVE_INFINITY])).toThrow();
  });
});

describe("dot", () => {
  it("is 1 for identical unit vectors, 0 for perpendicular ones, -1 for opposite ones", () => {
    const x = normalize([1, 0]);
    const y = normalize([0, 1]);
    expect(dot(x, x)).toBeCloseTo(1);
    expect(dot(x, y)).toBeCloseTo(0);
    expect(dot(x, normalize([-1, 0]))).toBeCloseTo(-1);
  });

  it("throws on a length mismatch", () => {
    expect(() => dot(new Float32Array(2), new Float32Array(3))).toThrow(/mismatch/);
  });
});

describe("encodeVector / decodeVector", () => {
  it("roundtrips float32 values exactly", () => {
    const original = Float32Array.from([0, 1, -1, 0.123456789, -3.4e38, 1.5e-30]);
    expect(Array.from(decodeVector(encodeVector(original)))).toEqual(Array.from(original));
  });

  it("roundtrips a realistic 768-dimension vector", () => {
    const original = normalize(Array.from({ length: 768 }, (_, i) => Math.sin(i + 1)));
    expect(decodeVector(encodeVector(original))).toEqual(original);
  });

  it("uses little-endian bytes (1.0 is 00 00 80 3f)", () => {
    const bytes = atob(encodeVector(Float32Array.from([1])))
      .split("")
      .map((c) => c.charCodeAt(0));
    expect(bytes).toEqual([0x00, 0x00, 0x80, 0x3f]);
  });

  it("rejects input whose byte length isn't a multiple of 4", () => {
    expect(() => decodeVector(btoa("abc"))).toThrow(/multiple of 4/);
  });
});

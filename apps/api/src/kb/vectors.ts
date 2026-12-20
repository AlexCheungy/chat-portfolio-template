// Pure vector helpers. No Buffer or Node APIs, so the Worker can import this unchanged.

/** Scales a vector to length 1, so a dot product between two of them is their cosine similarity. */
export function normalize(v: ArrayLike<number>): Float32Array {
  let sumOfSquares = 0;
  for (let i = 0; i < v.length; i++) sumOfSquares += v[i] * v[i];
  const length = Math.sqrt(sumOfSquares);
  if (!Number.isFinite(length) || length === 0) {
    throw new Error("cannot normalize a zero or non-finite vector");
  }
  const out = new Float32Array(v.length);
  for (let i = 0; i < v.length; i++) out[i] = v[i] / length;
  return out;
}

export function dot(a: Float32Array, b: Float32Array): number {
  if (a.length !== b.length) {
    throw new Error(`vector length mismatch: ${a.length} vs ${b.length}`);
  }
  let sum = 0;
  for (let i = 0; i < a.length; i++) sum += a[i] * b[i];
  return sum;
}

/** Float32 values as little-endian bytes, base64-encoded (compact and easy to put in JSON). */
export function encodeVector(v: Float32Array): string {
  const bytes = new Uint8Array(v.length * 4);
  const view = new DataView(bytes.buffer);
  for (let i = 0; i < v.length; i++) view.setFloat32(i * 4, v[i], true);
  let binary = "";
  for (let i = 0; i < bytes.length; i++) binary += String.fromCharCode(bytes[i]);
  return btoa(binary);
}

/** x86 and ARM (so Workers and your laptop) store numbers little-endian, matching our encoding. */
const HOST_IS_LITTLE_ENDIAN = new Uint8Array(new Uint16Array([1]).buffer)[0] === 1;

export function decodeVector(base64: string): Float32Array {
  const binary = atob(base64);
  if (binary.length % 4 !== 0) {
    throw new Error(`encoded vector has ${binary.length} bytes, expected a multiple of 4`);
  }
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  // Fast path: reinterpret the bytes as floats in one step. A Worker has only 10 ms of CPU per
  // request on the free plan, and decoding every chunk's vector happens on a cold start.
  if (HOST_IS_LITTLE_ENDIAN) return new Float32Array(bytes.buffer);
  const view = new DataView(bytes.buffer);
  const out = new Float32Array(binary.length / 4);
  for (let i = 0; i < out.length; i++) out[i] = view.getFloat32(i * 4, true);
  return out;
}

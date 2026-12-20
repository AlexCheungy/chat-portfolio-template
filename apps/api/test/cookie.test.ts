import { describe, expect, it } from "vitest";
import {
  readCookie,
  signReopenToken,
  signVisitorId,
  verifyReopenToken,
  verifyVisitorCookie,
  visitorCookie,
} from "../src/lib/cookie";

const SECRET = "secret-a";
const ID = "0f8fad5b-d9cb-469f-a165-70867728950e";

describe("visitor cookie", () => {
  it("round-trips a signed id", async () => {
    expect(await verifyVisitorCookie(await signVisitorId(ID, SECRET), SECRET)).toBe(ID);
  });

  it("rejects a tampered id or signature", async () => {
    const signed = await signVisitorId(ID, SECRET);
    const otherId = `1${signed.slice(1)}`;
    const dot = signed.lastIndexOf(".");
    const sig = signed.slice(dot + 1);
    const otherSig = `${signed.slice(0, dot + 1)}${sig[0] === "A" ? "B" : "A"}${sig.slice(1)}`;
    expect(await verifyVisitorCookie(otherId, SECRET)).toBeNull();
    expect(await verifyVisitorCookie(otherSig, SECRET)).toBeNull();
  });

  it("rejects a wrong secret, no dot, a non-uuid id and bad base64", async () => {
    const signed = await signVisitorId(ID, SECRET);
    expect(await verifyVisitorCookie(signed, "secret-b")).toBeNull();
    expect(await verifyVisitorCookie(ID, SECRET)).toBeNull();
    expect(await verifyVisitorCookie(`not-a-uuid.${signed.split(".")[1]}`, SECRET)).toBeNull();
    expect(await verifyVisitorCookie(`${ID}.!!!`, SECRET)).toBeNull();
    expect(await verifyVisitorCookie(null, SECRET)).toBeNull();
  });

  it("reads one cookie from the header", () => {
    const request = new Request("https://x", { headers: { cookie: "a=1; vid=x.y; b=2" } });
    expect(readCookie(request, "vid")).toBe("x.y");
    expect(readCookie(request, "c")).toBeNull();
  });

  it("is HttpOnly, Secure, Lax and scoped to /api", () => {
    expect(visitorCookie("v", 10)).toBe(
      "vid=v; Path=/api; Max-Age=10; HttpOnly; Secure; SameSite=Lax",
    );
  });
});

describe("reopen token", () => {
  const NOW = 1_800_000_000;
  const valid = () => signReopenToken(ID, NOW + 60, SECRET);

  it("round-trips until it expires", async () => {
    const token = await valid();
    expect(token.split(".")).toHaveLength(3);
    expect(await verifyReopenToken(token, SECRET, NOW)).toBe(ID);
    expect(await verifyReopenToken(token, SECRET, NOW + 60)).toBeNull();
    expect(await verifyReopenToken(token, "secret-b", NOW)).toBeNull();
  });

  it("rejects a tampered id or expiry", async () => {
    const [, exp, sig] = (await valid()).split(".");
    const otherId = "1f8fad5b-d9cb-469f-a165-70867728950e";
    expect(await verifyReopenToken(`${otherId}.${exp}.${sig}`, SECRET, NOW)).toBeNull();
    expect(await verifyReopenToken(`${ID}.${Number(exp) + 1}.${sig}`, SECRET, NOW)).toBeNull();
  });

  it("rejects a visitor cookie and garbage", async () => {
    const cookie = await signVisitorId(ID, SECRET);
    const cookieSig = cookie.split(".")[1];
    expect(await verifyReopenToken(cookie, SECRET, NOW)).toBeNull();
    expect(await verifyReopenToken(`${ID}.${NOW + 60}.${cookieSig}`, SECRET, NOW)).toBeNull();
    for (const junk of [null, 5, "", "a.b.c", `${ID}.x.${cookieSig}`, "x".repeat(300)]) {
      expect(await verifyReopenToken(junk, SECRET, NOW)).toBeNull();
    }
  });
});

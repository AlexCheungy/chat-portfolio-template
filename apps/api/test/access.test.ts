import { createLocalJWKSet, exportJWK, generateKeyPair, SignJWT } from "jose";
import { describe, expect, it } from "vitest";
import { identify, parseList, type AccessConfig } from "../src/lib/access";

const config: AccessConfig = {
  teamDomain: "https://test.cloudflareaccess.com",
  audiences: ["test-aud"],
  allowedEmails: ["owner@example.com"],
};

const { publicKey, privateKey } = await generateKeyPair("RS256");
const jwks = createLocalJWKSet({
  keys: [{ ...(await exportJWK(publicKey)), kid: "k1", alg: "RS256" }],
});
const other = await generateKeyPair("RS256");

type Opts = { iss?: string; aud?: string; exp?: string | number; key?: CryptoKey };
const token = (claims: Record<string, unknown>, opts: Opts = {}) =>
  new SignJWT(claims)
    .setProtectedHeader({ alg: "RS256", kid: "k1" })
    .setIssuer(opts.iss ?? config.teamDomain)
    .setAudience(opts.aud ?? "test-aud")
    .setIssuedAt()
    .setExpirationTime(opts.exp ?? "5m")
    .sign(opts.key ?? privateKey);

const request = (
  jwt?: string,
  url = "https://chat-portfolio-web.example.workers.dev/api/admin/me",
) => new Request(url, { headers: jwt ? { "cf-access-jwt-assertion": jwt } : {} });

describe("identify (Access JWT)", () => {
  it("accepts a valid token and lowercases the email", async () => {
    const jwt = await token({ email: "Owner@Example.com" });
    expect(await identify(request(jwt), config, jwks)).toEqual({ email: "owner@example.com" });
  });

  it("rejects a missing header", async () => {
    expect(await identify(request(), config, jwks)).toBeNull();
  });

  it("rejects a token signed by another key", async () => {
    const jwt = await token({ email: "owner@example.com" }, { key: other.privateKey });
    expect(await identify(request(jwt), config, jwks)).toBeNull();
  });

  it("rejects the wrong audience or issuer", async () => {
    const wrongAud = await token({ email: "owner@example.com" }, { aud: "other" });
    const wrongIss = await token(
      { email: "owner@example.com" },
      { iss: "https://evil.cloudflareaccess.com" },
    );
    expect(await identify(request(wrongAud), config, jwks)).toBeNull();
    expect(await identify(request(wrongIss), config, jwks)).toBeNull();
  });

  it("rejects an expired token", async () => {
    const jwt = await token(
      { email: "owner@example.com" },
      { exp: Math.floor(Date.now() / 1000) - 60 },
    );
    expect(await identify(request(jwt), config, jwks)).toBeNull();
  });

  it("rejects an HS256 token even with the right claims", async () => {
    const secret = new TextEncoder().encode("a-shared-secret-of-at-least-32-bytes!!");
    const jwt = await new SignJWT({ email: "owner@example.com" })
      .setProtectedHeader({ alg: "HS256", kid: "k1" })
      .setIssuer(config.teamDomain)
      .setAudience("test-aud")
      .setExpirationTime("5m")
      .sign(secret);
    expect(await identify(request(jwt), config, jwks)).toBeNull();
  });

  it("rejects an email that isn't on the allowlist, or no email", async () => {
    expect(
      await identify(request(await token({ email: "stranger@example.com" })), config, jwks),
    ).toBeNull();
    expect(await identify(request(await token({})), config, jwks)).toBeNull();
  });

  it("fails closed when config is missing", async () => {
    const jwt = await token({ email: "owner@example.com" });
    expect(await identify(request(jwt), { ...config, audiences: [] }, jwks)).toBeNull();
    expect(await identify(request(jwt), { ...config, teamDomain: "" }, jwks)).toBeNull();
    expect(await identify(request(jwt), { ...config, allowedEmails: [] }, jwks)).toBeNull();
  });

  it("accepts any of several audiences", async () => {
    const jwt = await token({ email: "owner@example.com" }, { aud: "second-aud" });
    const two = { ...config, audiences: ["test-aud", "second-aud"] };
    expect(await identify(request(jwt), two, jwks)).toEqual({ email: "owner@example.com" });
  });

  it("honors the dev email on localhost only", async () => {
    const dev = { ...config, devEmail: "Owner@example.com" };
    expect(
      await identify(request(undefined, "http://localhost:5173/api/admin/me"), dev, jwks),
    ).toEqual({ email: "owner@example.com" });
    expect(await identify(request(undefined), dev, jwks)).toBeNull();
  });
});

describe("parseList", () => {
  it("splits, trims and drops empties", () => {
    expect(parseList(" a, b ,,c ")).toEqual(["a", "b", "c"]);
    expect(parseList(undefined)).toEqual([]);
  });
});

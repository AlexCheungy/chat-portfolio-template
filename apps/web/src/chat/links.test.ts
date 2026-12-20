import { describe, expect, it } from "vitest";
import { isAllowedLink } from "./links";

const policy = { ownerDomains: ["pat.example"], sourceUrls: ["https://employer.example/post/1"] };

describe("isAllowedLink", () => {
  it("allows the owner host and its subdomains", () => {
    expect(isAllowedLink("https://pat.example/x", policy)).toBe(true);
    expect(isAllowedLink("https://www.pat.example/", policy)).toBe(true);
  });
  it("rejects look-alike hosts", () => {
    expect(isAllowedLink("https://pat.example.evil.com/", policy)).toBe(false);
    expect(isAllowedLink("https://evilpat.example/", policy)).toBe(false);
  });
  it("rejects non-https schemes", () => {
    expect(isAllowedLink("http://pat.example/", policy)).toBe(false);
    expect(isAllowedLink("javascript:alert(1)", policy)).toBe(false);
    expect(isAllowedLink("not a url", policy)).toBe(false);
  });
  it("rejects userinfo tricks, look-alikes, relative and dangerous schemes in any case", () => {
    const site = { ownerDomains: ["example.com"], sourceUrls: [] };
    for (const href of [
      "https://example.com@evil.com/",
      "https://example.com.evil.com/",
      "//evil.com/",
      "/relative",
      "javascript:alert(1)",
      "JaVaScRiPt:alert(1)",
      " javascript:alert(1)",
      "data:text/html,<script>alert(1)</script>",
      "DATA:text/html,x",
      "vbscript:x",
      "HTTP://example.com/",
    ]) {
      expect(isAllowedLink(href, site), href).toBe(false);
    }
    expect(isAllowedLink("HTTPS://Example.COM/x", site)).toBe(true); // case doesn't change the host
  });
  it("allows the exact source URL only", () => {
    expect(isAllowedLink("https://employer.example/post/1", policy)).toBe(true);
    expect(isAllowedLink("https://employer.example/post/2", policy)).toBe(false);
  });
});

import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { Markdown } from "./Markdown";

// The model's answer is untrusted (a prompt injection can shape it), so this is the XSS boundary.
const render = (text: string, sourceUrls: string[] = []) =>
  renderToStaticMarkup(createElement(Markdown, { text, sourceUrls }));

describe("Markdown", () => {
  it("drops raw HTML instead of rendering it", () => {
    const html = render('hi <img src=x onerror="alert(1)"> <script>alert(1)</script> <b>bold</b>');
    expect(html).not.toMatch(/<img|<script|<b>|onerror/);
  });

  it("renders no images (a tracking pixel or a data: image is dropped)", () => {
    const html = render("![pixel](https://example.com/p.png) ![x](data:image/png;base64,AAAA)");
    expect(html).not.toMatch(/<img|example\.com\/p\.png|data:/);
  });

  it("links only allowlisted https URLs, and opens them without an opener", () => {
    const html = render(
      "[ok](https://example.com/x) [a](https://example.com@evil.com) [b](javascript:alert(1)) [c](data:text/html,x)",
    );
    expect(html).toContain('<a href="https://example.com/x" target="_blank" rel="noopener noreferrer">ok</a>');
    expect(html.match(/<a /g)).toHaveLength(1);
    expect(html).not.toMatch(/evil\.com"|javascript:|data:/);
  });

  it("links a cited source's exact URL", () => {
    const html = render("[post](https://employer.example/post/1)", ["https://employer.example/post/1"]);
    expect(html).toContain('href="https://employer.example/post/1"');
  });
});

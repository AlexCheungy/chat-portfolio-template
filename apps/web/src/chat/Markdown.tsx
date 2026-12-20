import { memo } from "react";
import ReactMarkdown from "react-markdown";
import { site } from "../site";
import { isAllowedLink } from "./links";

// No HTML plugin, no images, and links only when the allowlist says so; otherwise the text renders plain.
function MarkdownImpl({ text, sourceUrls }: { text: string; sourceUrls: string[] }) {
  return (
    <ReactMarkdown
      skipHtml
      disallowedElements={["img"]}
      unwrapDisallowed
      components={{
        a: ({ href, children }) =>
          href && isAllowedLink(href, { ownerDomains: site.ownerDomains, sourceUrls }) ? (
            <a href={href} target="_blank" rel="noopener noreferrer">
              {children}
            </a>
          ) : (
            <span>{children}</span>
          ),
      }}
    >
      {text}
    </ReactMarkdown>
  );
}

// Finished messages keep the same props, so memo skips re-parsing them while a new answer streams.
export const Markdown = memo(MarkdownImpl);

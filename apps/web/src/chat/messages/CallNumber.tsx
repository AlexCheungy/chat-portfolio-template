import type { ChatSource } from "../../contract";
import { site } from "../../site";
import { isAllowedLink } from "../links";
import "./CallNumber.css";

const MATCH_LABEL = { 1: "weak match", 2: "partial match", 3: "strong match" } as const;

// The signature line: KB/<ENTRY-ID> · REVIEWED <YYYY>, then a fixed three-step match mark.
export function CallNumber({ source }: { source: ChatSource }) {
  const year = source.asOf?.slice(0, 4);
  const href = source.source;
  const linked = isAllowedLink(href, { ownerDomains: site.ownerDomains, sourceUrls: [href] });
  return (
    <li className="call-number">
      <span className="call-number__id">
        KB/{source.entryId.toUpperCase()} · {year ? `REVIEWED ${year}` : "UNDATED"}
      </span>
      <span className="call-number__mark" role="img" aria-label={MATCH_LABEL[source.match]}>
        {[1, 2, 3].map((n) => (
          <i key={n} className={n <= source.match ? "call-number__pip call-number__pip--on" : "call-number__pip"} />
        ))}
      </span>
      <span className="call-number__title">
        {linked ? (
          <a href={href} target="_blank" rel="noopener noreferrer">
            {source.title}
          </a>
        ) : (
          source.title
        )}
      </span>
    </li>
  );
}

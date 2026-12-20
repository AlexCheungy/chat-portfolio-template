import type { AdminConversation, ProviderStatus } from "../contract";
import { ago, isOverdue, REASON_LABEL } from "./format";

export type View = "flagged" | "all";

type Props = {
  view: View;
  onView: (view: View) => void;
  conversations: AdminConversation[] | null;
  providers: ProviderStatus[];
  selectedId: string | null;
  onSelect: (id: string) => void;
  nowMs: number;
};

export function Inbox({ view, onView, conversations, providers, selectedId, onSelect, nowMs }: Props) {
  return (
    <section className="adm-inbox" aria-label="Conversations">
      <div className="adm-toggle" role="group" aria-label="Show">
        {(["flagged", "all"] as const).map((v) => (
          <button key={v} type="button" aria-pressed={view === v} onClick={() => onView(v)}>
            {v === "flagged" ? "Flagged" : "All"}
          </button>
        ))}
      </div>
      {providers.length > 0 && (
        <p className="adm-empty">
          Today:{" "}
          {providers
            .map((p) => `${p.label} ${p.requests}/${p.dailyRequests ?? "∞"} req${p.paused ? " (paused)" : ""}`)
            .join(" · ")}
        </p>
      )}
      {conversations === null ? (
        <p className="adm-empty">Loading…</p>
      ) : conversations.length === 0 ? (
        <p className="adm-empty">{view === "flagged" ? "No open flags." : "No conversations yet."}</p>
      ) : (
        <ul className="adm-list">
          {conversations.map((c) => {
            const flagged = c.openFlags > 0 && c.oldestOpenFlagAt !== null;
            const overdue = flagged && isOverdue(c.oldestOpenFlagAt!, nowMs);
            const classes = ["adm-row", flagged && "adm-row--flagged", overdue && "adm-row--overdue"];
            return (
              <li key={c.id}>
                <button
                  type="button"
                  className={classes.filter(Boolean).join(" ")}
                  aria-current={c.id === selectedId ? "true" : undefined}
                  onClick={() => onSelect(c.id)}
                >
                  <span className="adm-row__top">
                    <span className="adm-row__age">
                      {flagged ? `Flagged ${ago(c.oldestOpenFlagAt!, nowMs)} ago` : `Active ${ago(c.updatedAt, nowMs)} ago`}
                    </span>
                    {overdue && <span className="adm-tag adm-tag--overdue">OVERDUE</span>}
                    {c.humanMode && <span className="adm-tag">Human mode</span>}
                  </span>
                  <span className="adm-row__q">{c.lastQuestion ?? "(no question)"}</span>
                  <span className="adm-row__meta">
                    {c.reasons.map((r) => REASON_LABEL[r] ?? r).join(", ") || "No open flags"} · {c.messageCount}{" "}
                    {c.messageCount === 1 ? "message" : "messages"}
                    {c.lastAnsweredBy && ` · ${c.lastAnsweredBy}`}
                  </span>
                </button>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}

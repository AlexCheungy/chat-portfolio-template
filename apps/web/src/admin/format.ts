import type { FlagReason } from "../contract";
import { site } from "../site";

/** "5m", "3h", "2d 4h" since `iso`. */
export function ago(iso: string, nowMs: number): string {
  const mins = Math.max(0, Math.floor((nowMs - Date.parse(iso)) / 60_000));
  if (mins < 60) return `${mins}m`;
  const hours = Math.floor(mins / 60);
  if (hours < 24) return `${hours}h`;
  const rest = hours % 24;
  return `${Math.floor(hours / 24)}d${rest ? ` ${rest}h` : ""}`;
}

/** Past the 2-day promise made to the visitor (48 hours by default). */
export const isOverdue = (iso: string, nowMs: number, hours = 48) => nowMs - Date.parse(iso) > hours * 3_600_000;

export const REASON_LABEL: Record<FlagReason, string> = {
  no_match: "No match",
  no_valid_citations: "No valid citation",
  sensitive_topic: "Sensitive topic",
  asked_for_human: `Asked for ${site.ownerName}`,
  trick_attempt: "Trick attempt",
  budget_exhausted: "Budget exhausted",
  follow_up: "Follow-up",
  audit_suspect: "Audit: unsupported claim",
};

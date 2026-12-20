// Rows written straight into the test D1, for the route tests.
import { env } from "cloudflare:workers";
import { signVisitorId } from "../src/lib/cookie";

/** A verified visitor with a valid cookie. */
export async function knownVisitor() {
  const id = crypto.randomUUID();
  await env.DB.prepare("INSERT INTO visitors (id, created_at, verified_at) VALUES (?1, ?2, ?2)")
    .bind(id, new Date().toISOString())
    .run();
  return { id, cookie: `vid=${await signVisitorId(id, env.VISITOR_COOKIE_SECRET)}` };
}

type SeedMessage = {
  sender: "visitor" | "assistant" | "owner";
  text: string;
  outcome?: string;
  reason?: string;
  sources?: string[];
  topScore?: number;
  provider?: string;
  model?: string;
};
type SeedFlag = { message: number; reason: string; status?: string; createdAt?: string };

const ago = (ms: number) => new Date(Date.now() - ms).toISOString();
export const DAY = 86_400_000;
export const hoursAgo = (h: number) => ago(h * 3_600_000);

/** A conversation with messages (one second apart, oldest first) and flags on them. */
export async function seedThread(
  opts: {
    visitorId?: string;
    humanMode?: boolean;
    updatedAt?: string;
    messages?: SeedMessage[];
    flags?: SeedFlag[];
  } = {},
) {
  const visitor = opts.visitorId ? { id: opts.visitorId, cookie: "" } : await knownVisitor();
  const id = crypto.randomUUID();
  const created = ago(DAY * 30);
  const messages = opts.messages ?? [];
  const messageIds = messages.map(() => crypto.randomUUID());
  const statements = [
    env.DB.prepare(
      "INSERT INTO conversations (id, visitor_id, created_at, updated_at, human_mode) VALUES (?, ?, ?, ?, ?)",
    ).bind(id, visitor.id, created, opts.updatedAt ?? created, opts.humanMode ? 1 : 0),
    ...messages.map((m, i) =>
      env.DB.prepare(
        "INSERT INTO messages (id, conversation_id, sender, text, outcome, reason, sources, top_score, provider, model, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
      ).bind(
        messageIds[i],
        id,
        m.sender,
        m.text,
        m.outcome ?? null,
        m.reason ?? null,
        m.sources ? JSON.stringify(m.sources) : null,
        m.topScore ?? null,
        m.provider ?? null,
        m.model ?? null,
        new Date(Date.parse(created) + i * 1000).toISOString(),
      ),
    ),
    ...(opts.flags ?? []).map((f) =>
      env.DB.prepare(
        "INSERT INTO flags (id, conversation_id, message_id, reason, status, created_at) VALUES (?, ?, ?, ?, ?, ?)",
      ).bind(
        crypto.randomUUID(),
        id,
        messageIds[f.message],
        f.reason,
        f.status ?? "open",
        f.createdAt ?? hoursAgo(1),
      ),
    ),
  ];
  await env.DB.batch(statements);
  return { id, visitor, messageIds };
}

export const flagsOf = async (conversationId: string) =>
  (
    await env.DB.prepare(
      "SELECT status, resolution, resolved_at FROM flags WHERE conversation_id = ? ORDER BY created_at",
    )
      .bind(conversationId)
      .all<{ status: string; resolution: string | null; resolved_at: string | null }>()
  ).results;

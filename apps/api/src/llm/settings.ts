// The owner's provider order and on/off switches, saved from the admin Providers page. One JSON value
// in `meta`, so a save is atomic; nothing saved means the order and `enabled` in CHAT.providers.
import { CHAT, type ProviderSpec } from "../chat/config";
import type { ProviderChoice } from "../contract";

const KEY = "provider_order";

/** Saved links first, in the saved order; links added to the config since then follow, as configured. */
export function applyChoices(
  saved: ProviderChoice[],
  specs: readonly ProviderSpec[] = CHAT.providers,
): ProviderSpec[] {
  const known = saved.flatMap(({ id, enabled }) => {
    const spec = specs.find((s) => s.id === id); // undefined: removed from the config since
    return spec ? [{ ...spec, enabled }] : [];
  });
  return [...known, ...specs.filter((s) => !saved.some((c) => c.id === s.id))];
}

export async function loadProviderSpecs(db: D1Database): Promise<ProviderSpec[]> {
  const value = await db
    .prepare("SELECT value FROM meta WHERE key = ?")
    .bind(KEY)
    .first<string>("value");
  return applyChoices(value ? (JSON.parse(value) as ProviderChoice[]) : []);
}

export async function saveProviderChoices(db: D1Database, choices: ProviderChoice[]) {
  await db
    .prepare(
      "INSERT INTO meta (key, value) VALUES (?1, ?2) ON CONFLICT(key) DO UPDATE SET value = excluded.value",
    )
    .bind(KEY, JSON.stringify(choices))
    .run();
}

/** Every configured provider exactly once, each with a boolean switch; null otherwise. */
export function parseChoices(value: unknown): ProviderChoice[] | null {
  if (!Array.isArray(value) || value.length !== CHAT.providers.length) return null;
  const choices: ProviderChoice[] = [];
  for (const spec of value as unknown[]) {
    if (typeof spec !== "object" || spec === null) return null;
    const { id, enabled } = spec as Record<string, unknown>;
    if (typeof id !== "string" || typeof enabled !== "boolean") return null;
    if (!CHAT.providers.some((p) => p.id === id) || choices.some((c) => c.id === id)) return null;
    choices.push({ id, enabled });
  }
  return choices;
}

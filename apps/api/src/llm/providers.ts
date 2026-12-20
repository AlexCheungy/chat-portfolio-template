// Builds the chain's links from CHAT.providers, in config order. Shared with scripts/chat-eval.ts.
import { CHAT, type ProviderSpec } from "../chat/config";
import type { ChainLink } from "./fallback";
import { createOpenAiProvider, type LlmProvider } from "./groq";
import { isSpent, type UsageRow } from "./usage";
import { createWorkersAiProvider } from "./workers-ai";

type Secrets = Record<string, string | undefined>;

/** The provider for one link, or null when its secret is missing or blank. */
export function buildProvider(spec: ProviderSpec, env: { AI: Ai }): LlmProvider | null {
  const label = `${spec.modelLabel} via ${spec.providerLabel}`;
  if (spec.kind === "workers-ai") {
    return createWorkersAiProvider({ ai: env.AI, model: spec.model, label });
  }
  // Optional secrets aren't in the generated Env type, so read them by name.
  const apiKey = spec.keyName ? (env as unknown as Secrets)[spec.keyName]?.trim() : undefined;
  if (!apiKey || !spec.url) return null;
  return createOpenAiProvider({
    id: spec.id,
    label,
    url: spec.url,
    apiKey,
    model: spec.model,
    extraBody: spec.extraBody,
  });
}

/** Enabled links that have their secret, with the ones already spent today marked. */
export function buildChainLinks(
  env: { AI: Ai },
  usage: Map<string, UsageRow>,
  nowIso: string,
  specs: readonly ProviderSpec[] = CHAT.providers,
): ChainLink[] {
  const links: ChainLink[] = [];
  for (const spec of specs) {
    if (!spec.enabled) continue;
    const provider = buildProvider(spec, env);
    if (provider) links.push({ provider, spent: isSpent(spec, usage.get(spec.id), nowIso) });
  }
  return links;
}

/** Enabled links with a secret, for the admin usage strip. */
export const configuredProviders = (
  env: { AI: Ai },
  specs: readonly ProviderSpec[] = CHAT.providers,
): ProviderSpec[] => specs.filter((s) => s.enabled && buildProvider(s, env) !== null);

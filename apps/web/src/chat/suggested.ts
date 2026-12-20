// Suggested questions: the owner's list from GET /api/chips, or the built-in list when it is
// empty or the call fails.
import { useEffect, useState } from "react";
import type { Chip, ChipsResponse } from "../contract";
import { site } from "../site";

export const builtIn: Chip[] = site.suggestedQuestions.map((question, i) => ({
  question,
  topic: site.suggestedTopics[i] ?? null,
}));

/** The owner's chips, or null to keep the built-in ones. Never throws. */
export async function fetchChips(doFetch: typeof fetch = (input, init) => fetch(input, init)): Promise<Chip[] | null> {
  try {
    const res = await doFetch("/api/chips");
    if (!res.ok) return null;
    const { chips } = (await res.json()) as ChipsResponse;
    return Array.isArray(chips) && chips.length > 0 ? chips : null;
  } catch {
    return null;
  }
}

export function useSuggested(): Chip[] {
  const [chips, setChips] = useState<Chip[]>(builtIn);
  useEffect(() => {
    let live = true;
    void fetchChips().then((owner) => live && owner && setChips(owner));
    return () => {
      live = false;
    };
  }, []);
  return chips;
}

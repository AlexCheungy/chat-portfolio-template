// The owner's inbox API. Access sits in front of /api/admin; the back end checks its token on every call.
import type {
  AdminAnalyticsResponse,
  AdminInboxResponse,
  AdminLearningResponse,
  AdminMe,
  AdminProvidersResponse,
  AdminThreadResponse,
  Chip,
  CorrectRequest,
  ProviderChoice,
  SaveAnswerRequest,
} from "../contract";

/** The Access session ended (403), or Access redirected to its login host, which fetch can't follow. */
export class SignedOut extends Error {}

async function call<T>(path: string, init?: RequestInit): Promise<T> {
  let res: Response;
  try {
    res = await fetch(`/api/admin${path}`, init);
  } catch {
    throw new SignedOut();
  }
  if (res.status === 403) throw new SignedOut();
  if (!res.ok) {
    const body = (await res.json().catch(() => null)) as { error?: string } | null;
    throw new Error(body?.error ?? `HTTP ${res.status}`);
  }
  return (await res.json()) as T;
}

// The browser adds Origin; the back end requires it and JSON (its CSRF check).
const post = (id: string, action: string, body: object) =>
  call<AdminThreadResponse>(`/conversations/${id}/${action}`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });

export const adminApi = {
  me: () => call<AdminMe>("/me"),
  inbox: (view: "flagged" | "all") => call<AdminInboxResponse>(`/conversations?view=${view}`),
  thread: (id: string) => call<AdminThreadResponse>(`/conversations/${id}`),
  reply: (id: string, text: string) => post(id, "reply", { text }),
  dismiss: (id: string) => post(id, "dismiss", {}),
  handBack: (id: string) => post(id, "handback", {}),
  saveAnswer: (id: string, body: SaveAnswerRequest) => post(id, "save-answer", body),
  correct: (id: string, body: CorrectRequest) => post(id, "correct", body),
  analytics: (days: number) => call<AdminAnalyticsResponse>(`/analytics?days=${days}`),
  providers: () => call<AdminProvidersResponse>("/providers"),
  saveProviders: (providers: ProviderChoice[]) =>
    call<AdminProvidersResponse>("/providers", {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ providers }),
    }),
  learning: () => call<AdminLearningResponse>("/learning"),
  retire: (answerId: string) =>
    call<AdminLearningResponse>(`/answers/${answerId}/retire`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: "{}",
    }),
  saveChips: (chips: Chip[]) =>
    call<AdminLearningResponse>("/chips", {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ chips }),
    }),
};

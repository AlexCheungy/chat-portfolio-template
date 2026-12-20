// The visitor's thread id and which owner replies they've seen, kept across reloads.
// Every access is wrapped: private windows and blocked storage throw.
const THREAD = "chatportfolio.thread";
const SEEN = "chatportfolio.ownerSeen";
const MAX_SEEN = 50;

export function loadThreadId(): string | null {
  try {
    return localStorage.getItem(THREAD);
  } catch {
    return null;
  }
}

export function saveThreadId(id: string | null) {
  try {
    if (id) localStorage.setItem(THREAD, id);
    else localStorage.removeItem(THREAD);
  } catch {
    // storage unavailable: the thread just won't survive a reload
  }
}

export function loadSeenOwnerIds(): Set<string> {
  try {
    const ids: unknown = JSON.parse(localStorage.getItem(SEEN) ?? "[]");
    return new Set(Array.isArray(ids) ? ids.filter((id): id is string => typeof id === "string") : []);
  } catch {
    return new Set();
  }
}

export function saveSeenOwnerId(id: string) {
  try {
    const ids = [...loadSeenOwnerIds()].filter((x) => x !== id);
    localStorage.setItem(SEEN, JSON.stringify([...ids, id].slice(-MAX_SEEN)));
  } catch {
    // storage unavailable: NEW shows again after a reload
  }
}

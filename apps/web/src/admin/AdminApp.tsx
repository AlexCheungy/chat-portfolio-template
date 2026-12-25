import { useCallback, useEffect, useState } from "react";
import type { AdminConversation, AdminThreadResponse, ProviderStatus } from "../contract";
import { useLive } from "../live";
import { Analytics } from "./Analytics";
import { adminApi, SignedOut } from "./api";
import { Inbox, type View } from "./Inbox";
import { Learning } from "./Learning";
import { Providers } from "./Providers";
import { ThreadView } from "./ThreadView";

const INBOX_REFRESH_MS = 30_000;
const hashId = () => window.location.hash.slice(1) || null;
type Page = "inbox" | "analytics" | "learning" | "providers";
const TITLE: Record<Page, string> = {
  inbox: "Inbox",
  analytics: "Analytics",
  learning: "Learning",
  providers: "Providers",
};
const initialPage = (): Page => {
  const page = new URLSearchParams(window.location.search).get("page");
  return page === "analytics" || page === "learning" || page === "providers" ? page : "inbox";
};

// The owner's inbox: conversations on the left, the selected thread on the right.
// The selected id lives in the URL hash so a reload keeps it.
export function AdminApp() {
  const [email, setEmail] = useState<string | null>(null);
  const [signedOut, setSignedOut] = useState(false);
  const [view, setView] = useState<View>("flagged");
  const [conversations, setConversations] = useState<AdminConversation[] | null>(null);
  const [providers, setProviders] = useState<ProviderStatus[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(hashId);
  const [thread, setThread] = useState<AdminThreadResponse | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [nowMs, setNowMs] = useState(() => Date.now());
  const [tick, setTick] = useState(0);
  const [page, setPage] = useState<Page>(initialPage);

  const fail = useCallback((err: unknown) => {
    if (err instanceof SignedOut) setSignedOut(true);
    else setError(err instanceof Error ? err.message : String(err));
  }, []);

  useEffect(() => {
    adminApi
      .me()
      .then((me) => setEmail(me.email))
      .catch(fail);
  }, [fail]);

  const refreshInbox = useCallback(async () => {
    try {
      const { conversations, providers } = await adminApi.inbox(view);
      setConversations(conversations);
      setProviders(providers);
      setNowMs(Date.now());
    } catch (err) {
      fail(err);
    }
  }, [view, fail]);

  const showPage = (next: Page) => {
    setPage(next);
    setError(null);
    // ?page= keeps the page across a reload; the hash still holds the thread id.
    const query = next === "inbox" ? "" : `?page=${next}`;
    history.replaceState(null, "", window.location.pathname + query + window.location.hash);
  };

  // A socket rings on every saved chat turn; the 30 s poll runs only while it's down.
  const live = useLive(email && page === "inbox" ? "/api/admin/live" : null, () => {
    void refreshInbox();
    setTick((t) => t + 1);
  });

  useEffect(() => {
    if (!email || page !== "inbox") return; // no inbox polling while on analytics
    void refreshInbox();
    if (live) return;
    const timer = setInterval(() => {
      if (document.visibilityState !== "visible") return;
      void refreshInbox();
      setTick((t) => t + 1); // reloads the open thread too, so a visitor's follow-up shows up
    }, INBOX_REFRESH_MS);
    return () => clearInterval(timer);
  }, [email, page, refreshInbox, live]);

  useEffect(() => {
    const onHash = () => {
      setSelectedId(hashId());
      setError(null);
    };
    window.addEventListener("hashchange", onHash);
    return () => window.removeEventListener("hashchange", onHash);
  }, []);

  useEffect(() => {
    if (!email || !selectedId) return;
    let live = true;
    adminApi
      .thread(selectedId)
      .then((t) => live && setThread(t))
      .catch((err) => live && fail(err));
    return () => {
      live = false;
    };
  }, [email, selectedId, tick, fail]);

  const act = async (request: () => Promise<AdminThreadResponse>) => {
    setBusy(true);
    setError(null);
    try {
      setThread(await request());
      void refreshInbox();
      return true;
    } catch (err) {
      fail(err);
      return false;
    } finally {
      setBusy(false);
    }
  };

  if (signedOut) {
    return (
      <main className="adm adm--message">
        <p>
          Your Access session ended. <a href="/admin/">Sign in again</a>
        </p>
      </main>
    );
  }
  if (!email) {
    return (
      <main className="adm adm--message">
        <p>{error ?? "Checking your session…"}</p>
      </main>
    );
  }

  const current = thread && thread.conversation.id === selectedId ? thread : null;
  return (
    <main className="adm">
      <header className="adm__bar">
        <h1>{TITLE[page]}</h1>
        <nav className="adm-toggle" aria-label="Admin pages">
          <button type="button" aria-pressed={page === "inbox"} onClick={() => showPage("inbox")}>
            Inbox
          </button>
          <button type="button" aria-pressed={page === "analytics"} onClick={() => showPage("analytics")}>
            Analytics
          </button>
          <button type="button" aria-pressed={page === "learning"} onClick={() => showPage("learning")}>
            Learning
          </button>
          <button type="button" aria-pressed={page === "providers"} onClick={() => showPage("providers")}>
            Providers
          </button>
        </nav>
        <span>Signed in as {email}</span>
      </header>
      {page === "analytics" ? (
        <>
          {error && <p className="adm-an adm-an__note">{error}</p>}
          <Analytics onError={fail} />
        </>
      ) : page === "learning" ? (
        <>
          {error && <p className="adm-an adm-an__note">{error}</p>}
          <Learning onError={fail} />
        </>
      ) : page === "providers" ? (
        <>
          {error && <p className="adm-an adm-an__note">{error}</p>}
          <Providers onError={fail} />
        </>
      ) : (
      <div className="adm__panes">
        <Inbox
          view={view}
          onView={setView}
          conversations={conversations}
          providers={providers}
          selectedId={selectedId}
          onSelect={(id) => (window.location.hash = id)}
          nowMs={nowMs}
        />
        {current ? (
          <ThreadView
            key={current.conversation.id}
            thread={current}
            busy={busy}
            error={error}
            onReply={(text) => act(() => adminApi.reply(current.conversation.id, text))}
            onSaveAnswer={(body) => act(() => adminApi.saveAnswer(current.conversation.id, body))}
            onCorrect={(body) => act(() => adminApi.correct(current.conversation.id, body))}
            onDismiss={() => void act(() => adminApi.dismiss(current.conversation.id))}
            onHandBack={() => void act(() => adminApi.handBack(current.conversation.id))}
          />
        ) : (
          <section className="adm-thread adm-thread--empty" aria-label="Thread">
            <p>{selectedId ? (error ?? "Loading…") : "Pick a conversation."}</p>
          </section>
        )}
      </div>
      )}
    </main>
  );
}

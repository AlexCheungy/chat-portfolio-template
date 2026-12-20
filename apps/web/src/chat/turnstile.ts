// Cloudflare Turnstile: proves a person is asking, on a new visitor's first question only.
// "interaction-only" keeps the widget invisible unless Cloudflare needs a click.
const SCRIPT_URL = "https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit";
const WAIT_MS = 10_000;

type Turnstile = {
  render(el: HTMLElement, options: Record<string, unknown>): string;
  reset(id: string): void;
  remove(id: string): void;
};
declare global {
  interface Window {
    turnstile?: Turnstile;
  }
}

let loading: Promise<Turnstile> | null = null;
function loadTurnstile(): Promise<Turnstile> {
  loading ??= new Promise((resolve, reject) => {
    const script = document.createElement("script");
    script.src = SCRIPT_URL;
    script.async = true;
    script.onload = () => (window.turnstile ? resolve(window.turnstile) : reject(new Error("turnstile missing")));
    script.onerror = () => {
      loading = null; // let a later mount try again
      reject(new Error("turnstile failed to load"));
    };
    document.head.appendChild(script);
  });
  return loading;
}

export type TurnstileHandle = { take(): Promise<string | null>; remove(): void };

export function mountTurnstile(el: HTMLElement, siteKey: string): TurnstileHandle {
  let token: string | null = null;
  let waiters: ((t: string | null) => void)[] = [];
  let widget: { api: Turnstile; id: string } | null = null;
  let removed = false;

  const settle = (value: string | null) => {
    token = value;
    if (value) for (const resolve of waiters.splice(0)) resolve(value);
  };

  loadTurnstile()
    .then((api) => {
      if (removed) return;
      const id = api.render(el, {
        sitekey: siteKey,
        appearance: "interaction-only",
        callback: (t: string) => settle(t),
        "expired-callback": () => settle(null),
        "error-callback": () => settle(null),
      });
      widget = { api, id };
    })
    .catch(() => {}); // the server answers 403 verification_failed, which the UI explains

  return {
    async take() {
      const current =
        token ??
        (await new Promise<string | null>((resolve) => {
          const timer = setTimeout(() => {
            waiters = waiters.filter((w) => w !== done);
            resolve(null);
          }, WAIT_MS);
          const done = (t: string | null) => {
            clearTimeout(timer);
            resolve(t);
          };
          waiters.push(done);
        }));
      // Tokens are single-use: hand this one out and fetch a fresh one for a retry.
      token = null;
      if (current && widget) widget.api.reset(widget.id);
      return current;
    },
    remove() {
      removed = true;
      if (widget) widget.api.remove(widget.id);
      widget = null;
    },
  };
}

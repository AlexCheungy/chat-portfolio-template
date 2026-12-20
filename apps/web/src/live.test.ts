import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { connectLive, type LiveDeps } from "./live";

class FakeSocket {
  static all: FakeSocket[] = [];
  sent: string[] = [];
  closed: number | null = null;
  onopen: ((e: unknown) => void) | null = null;
  onmessage: ((e: { data: unknown }) => void) | null = null;
  onclose: ((e: unknown) => void) | null = null;
  onerror: ((e: unknown) => void) | null = null;
  url: string;
  constructor(url: string) {
    this.url = url;
    FakeSocket.all.push(this);
  }
  send(data: string) {
    this.sent.push(data);
  }
  close(code: number) {
    this.closed = code;
  }
  emit(type: "open" | "message" | "close" | "error", data?: unknown) {
    this[`on${type}`]?.({ data });
  }
}

function setup(protocol = "https:") {
  let visibility: DocumentVisibilityState = "visible";
  let onVisibility: (() => void) | null = null;
  const doc = {
    get visibilityState() {
      return visibility;
    },
    addEventListener: (_: string, fn: () => void) => (onVisibility = fn),
    removeEventListener: () => (onVisibility = null),
  };
  const deps = { WebSocket: FakeSocket, doc, location: { protocol, host: "example.com" } } as unknown as LiveDeps;
  const onChange = vi.fn();
  const onStatus = vi.fn();
  const stop = connectLive("/api/admin/live", { onChange, onStatus }, deps);
  const setVisible = (v: DocumentVisibilityState) => {
    visibility = v;
    onVisibility?.();
  };
  const last = () => FakeSocket.all[FakeSocket.all.length - 1];
  return { onChange, onStatus, stop, setVisible, last };
}

beforeEach(() => {
  FakeSocket.all = [];
  vi.useFakeTimers();
});
afterEach(() => vi.useRealTimers());

describe("connectLive", () => {
  it("opens wss on https, reports open, catches up and pings every 30 s", () => {
    const { onChange, onStatus, last } = setup();
    expect(last().url).toBe("wss://example.com/api/admin/live");
    last().emit("open");
    expect(onStatus).toHaveBeenLastCalledWith(true);
    expect(onChange).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(60_000);
    expect(last().sent).toEqual(["ping", "ping"]);
  });

  it("uses ws on http", () => {
    expect(setup("http:").last().url).toBe("ws://example.com/api/admin/live");
  });

  it("calls onChange for changed only, ignoring pong and junk", () => {
    const { onChange, last } = setup();
    last().emit("open");
    onChange.mockClear();
    last().emit("message", "pong");
    last().emit("message", "{bad");
    last().emit("message", JSON.stringify({ type: "other" }));
    expect(onChange).not.toHaveBeenCalled();
    last().emit("message", JSON.stringify({ type: "changed" }));
    expect(onChange).toHaveBeenCalledTimes(1);
  });

  it("reconnects after 1, 2, 4 … s, capped at 30 s, and resets after an open", () => {
    const { onStatus, last } = setup();
    const delays: number[] = [];
    for (let i = 0; i < 7; i++) {
      const before = FakeSocket.all.length;
      last().emit("close");
      expect(onStatus).toHaveBeenLastCalledWith(false);
      let waited = 0;
      while (FakeSocket.all.length === before) {
        vi.advanceTimersByTime(1000);
        waited += 1000;
      }
      delays.push(waited);
    }
    expect(delays).toEqual([1000, 2000, 4000, 8000, 16000, 30000, 30000]);
    last().emit("open");
    last().emit("error");
    vi.advanceTimersByTime(1000);
    expect(FakeSocket.all).toHaveLength(9);
  });

  it("closes when hidden without reconnecting, and reopens at once when visible", () => {
    const { onStatus, setVisible, last } = setup();
    const first = last();
    first.emit("open");
    setVisible("hidden");
    expect(first.closed).toBe(1000);
    expect(onStatus).toHaveBeenLastCalledWith(false);
    vi.advanceTimersByTime(120_000);
    expect(FakeSocket.all).toHaveLength(1);
    setVisible("visible");
    expect(FakeSocket.all).toHaveLength(2);
  });

  it("stop closes the socket and never reconnects", () => {
    const { stop, last } = setup();
    const first = last();
    stop();
    expect(first.closed).toBe(1000);
    first.emit("close");
    vi.advanceTimersByTime(120_000);
    expect(FakeSocket.all).toHaveLength(1);
  });
});

import { act, render, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { CanonicalSessionProvider } from "@/components/auth/canonical-session-provider";
import {
  getNotificationStreamReconnectDelayMs,
  useAuthenticatedNotificationStream,
} from "@/components/notifications/use-authenticated-notification-stream";
import type { ClientSessionUser } from "@/lib/client-session-user";

class MockEventSource {
  static instances: MockEventSource[] = [];

  readonly close = vi.fn();
  private readonly listeners = new Map<string, Set<EventListener>>();

  constructor(readonly url: string) {
    MockEventSource.instances.push(this);
  }

  addEventListener(type: string, listener: EventListener) {
    const listeners = this.listeners.get(type) ?? new Set<EventListener>();
    listeners.add(listener);
    this.listeners.set(type, listeners);
  }

  removeEventListener(type: string, listener: EventListener) {
    this.listeners.get(type)?.delete(listener);
  }

  emit(type: string, event: Event = new Event(type)) {
    for (const listener of this.listeners.get(type) ?? []) listener(event);
  }
}

const seller: ClientSessionUser = {
  id: "seller-1",
  fullName: "Seller",
  email: "seller@example.test",
  role: "approved_seller",
  roles: ["approved_seller"],
  sellerStatus: "approved_seller",
  whatsappNumber: "",
  preferredNetworks: [],
  profilePhotoUrl: "",
  languages: [],
  bio: "",
  onlineStatus: "offline",
  createdAt: "2026-01-01",
};

function StreamProbe({ onNotifications = () => undefined, onMarketplaceChanged }: { onNotifications?: (event: Event, firstSnapshot?: boolean) => void; onMarketplaceChanged?: () => void }) {
  useAuthenticatedNotificationStream({ onNotifications, onMarketplaceChanged });
  return null;
}

describe("useAuthenticatedNotificationStream", () => {
  afterEach(() => {
    MockEventSource.instances = [];
    vi.useRealTimers();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it("marks only the first snapshot after each foreground connection", async () => {
    vi.stubGlobal("EventSource", MockEventSource as unknown as typeof EventSource);
    const visibility = vi.spyOn(document, "visibilityState", "get").mockReturnValue("visible");
    const onNotifications = vi.fn();
    render(<StreamProbe onNotifications={onNotifications} />);
    await waitFor(() => expect(MockEventSource.instances).toHaveLength(1));
    const snapshot = new MessageEvent("notifications", { data: "{}" });
    act(() => { MockEventSource.instances[0].emit("notifications", snapshot); MockEventSource.instances[0].emit("notifications", snapshot); });
    expect(onNotifications.mock.calls.map(call => call[1])).toEqual([true, false]);
    act(() => { visibility.mockReturnValue("hidden"); document.dispatchEvent(new Event("visibilitychange")); });
    expect(MockEventSource.instances[0].close).toHaveBeenCalled();
    act(() => { visibility.mockReturnValue("visible"); document.dispatchEvent(new Event("visibilitychange")); });
    await waitFor(() => expect(MockEventSource.instances).toHaveLength(2));
    act(() => { MockEventSource.instances[1].emit("notifications", snapshot); });
    expect(onNotifications.mock.calls.map(call => call[1])).toEqual([true, false, true]);
  });

  it("uses capped exponential backoff for stream recovery", () => {
    expect(getNotificationStreamReconnectDelayMs(1)).toBe(1_000);
    expect(getNotificationStreamReconnectDelayMs(2)).toBe(2_000);
    expect(getNotificationStreamReconnectDelayMs(3)).toBe(4_000);
    expect(getNotificationStreamReconnectDelayMs(4)).toBe(8_000);
    expect(getNotificationStreamReconnectDelayMs(5)).toBe(16_000);
    expect(getNotificationStreamReconnectDelayMs(6)).toBe(30_000);
    expect(getNotificationStreamReconnectDelayMs(50)).toBe(30_000);
  });

  it("keeps recovering after more than three consecutive pre-open stream failures", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const fetchMock = vi.fn().mockResolvedValue({ ok: true, json: async () => ({ user: seller }) });
    vi.stubGlobal("fetch", fetchMock);
    vi.stubGlobal("EventSource", MockEventSource as unknown as typeof EventSource);

    render(<CanonicalSessionProvider initialSessionUser={seller}><StreamProbe /></CanonicalSessionProvider>);
    await vi.waitFor(() => expect(MockEventSource.instances).toHaveLength(1));

    const delays = [1_000, 2_000, 4_000, 8_000, 16_000];
    for (const [index, delayMs] of delays.entries()) {
      await act(async () => {
        MockEventSource.instances[index]?.emit("error");
        await vi.advanceTimersByTimeAsync(delayMs);
      });
      await vi.waitFor(() => expect(MockEventSource.instances).toHaveLength(index + 2));
    }

    expect(fetchMock).toHaveBeenCalledTimes(6);
  });

  it("reconnects a database snapshot error without restarting the site session", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const fetchMock = vi.fn().mockResolvedValue({ ok: true, json: async () => ({ user: seller }) });
    vi.stubGlobal("fetch", fetchMock);
    vi.stubGlobal("EventSource", MockEventSource as unknown as typeof EventSource);
    render(<CanonicalSessionProvider initialSessionUser={seller}><StreamProbe /></CanonicalSessionProvider>);
    await vi.waitFor(() => expect(MockEventSource.instances).toHaveLength(1));
    await act(async () => {
      MockEventSource.instances[0].emit("error", new MessageEvent("error", { data: '{"message":"Query read timeout"}' }));
      await vi.advanceTimersByTimeAsync(1_000);
    });
    expect(MockEventSource.instances).toHaveLength(2);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("continues reconnecting when the session check is temporarily unavailable", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const fetchMock = vi.fn()
      .mockResolvedValueOnce({ ok: true, json: async () => ({ user: seller }) })
      .mockResolvedValue({ ok: false, status: 503, json: async () => ({}) });
    vi.stubGlobal("fetch", fetchMock);
    vi.stubGlobal("EventSource", MockEventSource as unknown as typeof EventSource);
    render(<CanonicalSessionProvider initialSessionUser={seller}><StreamProbe /></CanonicalSessionProvider>);
    await act(async () => { await Promise.resolve(); });
    await act(async () => {
      MockEventSource.instances[0].emit("error");
      await vi.advanceTimersByTimeAsync(1_000);
    });
    expect(MockEventSource.instances).toHaveLength(2);
    expect(MockEventSource.instances[1].close).not.toHaveBeenCalled();
  });

  it("rotates a healthy connection without an auth refresh or duplicate reconnect", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const fetchMock = vi.fn().mockResolvedValue({ ok: true, json: async () => ({ user: seller }) });
    vi.stubGlobal("fetch", fetchMock);
    vi.stubGlobal("EventSource", MockEventSource as unknown as typeof EventSource);
    render(<CanonicalSessionProvider initialSessionUser={seller}><StreamProbe /></CanonicalSessionProvider>);
    await vi.waitFor(() => expect(MockEventSource.instances).toHaveLength(1));
    await act(async () => {
      MockEventSource.instances[0].emit("reconnect", new MessageEvent("reconnect", { data: "{}" }));
      MockEventSource.instances[0].emit("error");
      await vi.advanceTimersByTimeAsync(1_000);
    });
    expect(MockEventSource.instances).toHaveLength(2);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("reopens after iOS restores the same document from the back-forward cache", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue({ ok: true, json: async () => ({ user: seller }) }));
    vi.stubGlobal("EventSource", MockEventSource as unknown as typeof EventSource);
    render(<CanonicalSessionProvider initialSessionUser={seller}><StreamProbe /></CanonicalSessionProvider>);
    await act(async () => { await Promise.resolve(); });
    act(() => window.dispatchEvent(new Event("pagehide")));
    expect(MockEventSource.instances[0].close).toHaveBeenCalledTimes(1);
    await act(async () => { window.dispatchEvent(new PageTransitionEvent("pageshow", { persisted: true })); });
    expect(MockEventSource.instances).toHaveLength(2);
    expect(MockEventSource.instances[1].close).not.toHaveBeenCalled();
  });

  it("refreshes the marketplace on the existing authenticated connection", async () => {
    const refresh = vi.fn();
    vi.stubGlobal("EventSource", MockEventSource as unknown as typeof EventSource);
    const { unmount } = render(<StreamProbe onMarketplaceChanged={refresh} />);
    await waitFor(() => expect(MockEventSource.instances).toHaveLength(1));
    const stream = MockEventSource.instances[0];
    expect(stream.url).toBe("/api/alpha-exchange/notifications/stream?marketplace=1");
    act(() => stream.emit("marketplace-changed"));
    expect(refresh).toHaveBeenCalledTimes(1);
    unmount();
    act(() => stream.emit("marketplace-changed"));
    expect(refresh).toHaveBeenCalledTimes(1);
  });

  it("opens immediately from a server-authenticated session while canonical verification runs", async () => {
    let resolveSession: ((response: Response) => void) | undefined;
    vi.stubGlobal("fetch", vi.fn().mockReturnValue(new Promise<Response>((resolve) => { resolveSession = resolve; })));
    vi.stubGlobal("EventSource", MockEventSource as unknown as typeof EventSource);

    render(<CanonicalSessionProvider initialSessionUser={seller}><StreamProbe /></CanonicalSessionProvider>);
    expect(MockEventSource.instances).toHaveLength(1);
    expect(MockEventSource.instances[0]?.url).toBe("/api/alpha-exchange/notifications/stream");

    await act(async () => {
      resolveSession?.({ ok: true, json: async () => ({ user: seller }) } as Response);
      await Promise.resolve();
    });

    expect(MockEventSource.instances).toHaveLength(1);
  });

  it("closes an errored stream and stops instead of retrying after canonical auth is lost", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const replaceSpy = vi.fn();
    const originalLocation = window.location;
    Object.defineProperty(window, "location", {
      configurable: true,
      value: { ...originalLocation, pathname: "/en/usdt-exchange", search: "", hash: "", replace: replaceSpy },
    });
    vi.stubGlobal("fetch", vi.fn()
      .mockResolvedValueOnce({ ok: true, json: async () => ({ user: seller }) })
      .mockResolvedValueOnce({ ok: true, json: async () => ({ user: null }) }));
    vi.stubGlobal("EventSource", MockEventSource as unknown as typeof EventSource);

    try {
      render(<CanonicalSessionProvider initialSessionUser={seller}><StreamProbe /></CanonicalSessionProvider>);
      await waitFor(() => expect(MockEventSource.instances).toHaveLength(1));

      await act(async () => {
        MockEventSource.instances[0]?.emit("error");
        MockEventSource.instances[0]?.emit("error");
        await vi.advanceTimersByTimeAsync(1_000);
      });

      await waitFor(() => expect(MockEventSource.instances[0]?.close).toHaveBeenCalled());
      await waitFor(() => expect(replaceSpy).toHaveBeenCalledTimes(1));
      expect(MockEventSource.instances).toHaveLength(1);
      expect(fetch).toHaveBeenCalledTimes(2);
      expect(replaceSpy).toHaveBeenCalledWith("/en/login?redirectTo=%2Fen%2Fusdt-exchange");
    } finally {
      Object.defineProperty(window, "location", { configurable: true, value: originalLocation });
    }
  });

  it("does not refresh canonical auth when an outgoing document emits a late stream error", async () => {
    const fetchMock = vi.fn().mockResolvedValue({ ok: true, json: async () => ({ user: seller }) });
    vi.stubGlobal("fetch", fetchMock);
    vi.stubGlobal("EventSource", MockEventSource as unknown as typeof EventSource);

    render(<CanonicalSessionProvider initialSessionUser={seller}><StreamProbe /></CanonicalSessionProvider>);
    await waitFor(() => expect(MockEventSource.instances).toHaveLength(1));
    expect(fetchMock).toHaveBeenCalledTimes(1);

    await act(async () => {
      window.dispatchEvent(new Event("pagehide"));
      // Mirror the browser race: an EventSource error can arrive after the
      // page-exit event but before component cleanup has run.
      MockEventSource.instances[0]?.emit("error");
      await Promise.resolve();
    });

    expect(MockEventSource.instances[0]?.close).toHaveBeenCalled();
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("closes the stream while hidden and opens one fresh stream when the tab is visible again", async () => {
    let visibility = "visible";
    const originalVisibilityDescriptor = Object.getOwnPropertyDescriptor(document, "visibilityState");
    Object.defineProperty(document, "visibilityState", {
      configurable: true,
      get: () => visibility,
    });
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue({ ok: true, json: async () => ({ user: seller }) }));
    vi.stubGlobal("EventSource", MockEventSource as unknown as typeof EventSource);

    try {
      render(<CanonicalSessionProvider initialSessionUser={seller}><StreamProbe /></CanonicalSessionProvider>);
      await waitFor(() => expect(MockEventSource.instances).toHaveLength(1));

      await act(async () => {
        visibility = "hidden";
        document.dispatchEvent(new Event("visibilitychange"));
      });
      await waitFor(() => expect(MockEventSource.instances[0]?.close).toHaveBeenCalledTimes(1));

      await act(async () => {
        visibility = "visible";
        document.dispatchEvent(new Event("visibilitychange"));
      });
      await waitFor(() => expect(MockEventSource.instances).toHaveLength(2));
    } finally {
      if (originalVisibilityDescriptor) {
        Object.defineProperty(document, "visibilityState", originalVisibilityDescriptor);
      } else {
        delete (document as { visibilityState?: string }).visibilityState;
      }
    }
  });
});

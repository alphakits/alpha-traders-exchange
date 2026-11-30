import { afterEach, describe, expect, it, vi } from "vitest";
import { installNativeNotificationBridge } from "./native-notification-bridge";

const scope = { userId: "user-1", bridgeSessionId: "document-1", isCurrent: () => true };
const request = { type: "alpha.native.notification-state-request", version: 1, userId: scope.userId,
  bridgeSessionId: scope.bridgeSessionId, requestId: "unpredictable-request-1", notificationIds: ["notice-1"] };
const revision = "2026-11-28T10:00:00.000Z";
const payload = { userId: scope.userId, sessionStartedAt: revision,
  notifications: [{ id: "notice-1", userId: scope.userId, revision, isRead: true }] };
const stops: (() => void)[] = [];
const send = (data: unknown = request) => window.dispatchEvent(new MessageEvent("message", { data: JSON.stringify(data) }));
const settle = async () => { for (let i = 0; i < 12; i++) await Promise.resolve(); };
const setup = (isCurrent = () => true) => {
  const post = vi.fn();
  const stop = installNativeNotificationBridge({ ...scope, isCurrent }, post);
  stops.push(stop);
  return { post, stop };
};
afterEach(() => { for (const stop of stops.splice(0)) stop(); vi.unstubAllGlobals(); });

describe("authenticated native notification bridge", () => {
  it("forwards only a fresh canonical response using the current cookie and expected owner", async () => {
    const fetcher = vi.fn().mockResolvedValue(new Response(JSON.stringify(payload)));
    vi.stubGlobal("fetch", fetcher);
    const { post } = setup();
    send();
    await settle();
    expect(fetcher).toHaveBeenCalledWith("/api/alpha-exchange/browser-push-state", expect.objectContaining({
      method: "POST", credentials: "same-origin", cache: "no-store",
      body: JSON.stringify({ expectedUserId: scope.userId, notificationIds: ["notice-1"] }),
    }));
    expect(post).toHaveBeenCalledExactlyOnceWith({ type: "alpha.web.notification-state", version: 1,
      userId: scope.userId, bridgeSessionId: scope.bridgeSessionId, requestId: request.requestId,
      notifications: [{ id: "notice-1", revision, isRead: true }] });
  });

  it.each([401, 409, 429, 503])("does not turn HTTP %s into an OS acknowledgement", async status => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response(JSON.stringify(payload), { status })));
    const { post } = setup(); send(); await settle();
    expect(post).not.toHaveBeenCalled();
  });

  it.each([
    { ...payload, userId: "another-user" },
    { ...payload, sessionStartedAt: "invalid" },
    { ...payload, notifications: [{ ...payload.notifications[0], userId: "another-user" }] },
    { ...payload, notifications: [{ ...payload.notifications[0], id: "unrequested" }] },
    { ...payload, notifications: [{ ...payload.notifications[0], isRead: "yes" }] },
    { ...payload, notifications: [payload.notifications[0], payload.notifications[0]] },
  ])("rejects unowned or malformed canonical data %j", async data => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response(JSON.stringify(data))));
    const { post } = setup(); send(); await settle();
    expect(post).not.toHaveBeenCalled();
  });

  it("passes canonical unread state through so the phone retains a newer unread card", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response(JSON.stringify({ ...payload,
      notifications: [{ ...payload.notifications[0], isRead: false }] }))));
    const { post } = setup(); send(); await settle();
    expect(post.mock.calls[0]?.[0].notifications).toEqual([{ id: "notice-1", revision, isRead: false }]);
  });

  it("deduplicates Android document/window delivery and rejects foreign account or document requests", async () => {
    const fetcher = vi.fn().mockResolvedValue(new Response(JSON.stringify(payload)));
    vi.stubGlobal("fetch", fetcher);
    const { post } = setup();
    send({ ...request, userId: "other" }); send({ ...request, bridgeSessionId: "previous-document" });
    send(); document.dispatchEvent(new MessageEvent("message", { data: JSON.stringify(request) }));
    await settle(); send(); await settle();
    expect(fetcher).toHaveBeenCalledOnce(); expect(post).toHaveBeenCalledOnce();
  });

  it("fences account changes and aborts document cleanup while the server response is delayed", async () => {
    let release!: (response: Response) => void;
    let active = true;
    const fetcher = vi.fn<(url: string, init: RequestInit) => Promise<Response>>(() => new Promise<Response>(resolve => { release = resolve; }));
    vi.stubGlobal("fetch", fetcher);
    const { post, stop } = setup(() => active);
    send(); active = false; stop();
    release(new Response(JSON.stringify(payload)));
    await settle();
    expect(fetcher.mock.calls[0]?.[1].signal?.aborted).toBe(true);
    expect(post).not.toHaveBeenCalled();
  });

  it("uses a confirmed-read event only as an account-scoped recheck hint", async () => {
    const fetcher = vi.fn(); vi.stubGlobal("fetch", fetcher);
    const { post } = setup();
    const hint = (detail: unknown) => window.dispatchEvent(new CustomEvent("alpha:notification-read-confirmed", { detail }));
    hint({ userId: "other", notifications: [{ id: "notice-1", revision }] });
    hint({ userId: scope.userId, notifications: [{ id: "notice-1" }] });
    hint({ userId: scope.userId, notifications: [] });
    expect(post).not.toHaveBeenCalled();
    hint({ userId: scope.userId, notifications: [{ id: "notice-1", revision }] });
    expect(post).toHaveBeenCalledExactlyOnceWith({ type: "alpha.web.notifications-changed", version: 1,
      userId: scope.userId, bridgeSessionId: scope.bridgeSessionId });
    expect(fetcher).not.toHaveBeenCalled();
  });
});

// @vitest-environment node
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import { beforeEach, expect, it, vi } from "vitest";

type NotificationEvent = { notification?: { close: () => void; data?: Record<string, unknown>; tag?: string; timestamp?: number }; data?: { json: () => unknown }; waitUntil: (promise: Promise<unknown>) => void };
const source = readFileSync(new URL("../../public/alpha-push-sw.js", import.meta.url), "utf8");
let handlers: Record<string, (event: NotificationEvent) => void>;
let show: ReturnType<typeof vi.fn>, match: ReturnType<typeof vi.fn>, open: ReturnType<typeof vi.fn>, fetchState: ReturnType<typeof vi.fn>, listed: ReturnType<typeof vi.fn>, skip: ReturnType<typeof vi.fn>, claim: ReturnType<typeof vi.fn>;
let displayed: { title: string; body: string; tag: string; data: Record<string, unknown>; close: ReturnType<typeof vi.fn> }[];
const createdAt = "2026-11-30T06:00:00.000Z";
const newerAt = "2026-11-30T06:02:00.000Z";
const payload = { title: "Alpha Traders", body: "Trade update", tag: "notice", notificationId: "notice", userId: "owner", notificationRevision: createdAt, url: "/en/notifications" };
const stateFor = (revision = createdAt, isRead = false) => ({ userId: "owner", sessionStartedAt: "2026-11-30T05:00:00Z", notifications: [{ id: "notice", userId: "owner", revision, isRead, pushAllowed: true }] });
beforeEach(() => {
  handlers = {}; displayed = [];
  show = vi.fn().mockImplementation(async (_title: string, options: { body: string; tag: string; data: Record<string, unknown> }) => {
    const item = { title: _title, body: options.body, tag: options.tag, data: options.data, close: vi.fn() };
    item.close.mockImplementation(() => { displayed = displayed.filter(other => other !== item); });
    displayed = displayed.filter(other => other.tag !== item.tag); displayed.push(item);
  });
  match = vi.fn().mockResolvedValue([]); open = vi.fn().mockResolvedValue({});
  listed = vi.fn().mockImplementation(async ({ tag }: { tag?: string } = {}) => displayed.filter(item => !tag || item.tag === tag));
  fetchState = vi.fn().mockImplementation(async () => new Response(JSON.stringify(stateFor()), { status: 200 }));
  skip = vi.fn().mockResolvedValue(undefined); claim = vi.fn().mockResolvedValue(undefined);
  runInNewContext(source, { URL, AbortController, setTimeout, clearTimeout, fetch: fetchState, self: {
    location: { origin: "https://www.alphatraders.co.il" },
    addEventListener: (type: string, callback: (event: NotificationEvent) => void) => { handlers[type] = callback; },
    skipWaiting: skip, registration: { showNotification: show, getNotifications: listed }, clients: { matchAll: match, openWindow: open, claim },
  } });
});
async function click(url?: unknown) {
  const promises: Promise<unknown>[] = [];
  const close = vi.fn();
  handlers.notificationclick({ notification: { close, data: { url } }, waitUntil: promise => promises.push(promise) });
  await Promise.all(promises); expect(close).not.toHaveBeenCalled();
}
it.each([null, [], "text", 42])("shows a safe notification for malformed payload %j", async value => {
  const promises: Promise<unknown>[] = [];
  handlers.push({ data: { json: () => value }, waitUntil: promise => promises.push(promise) });
  await Promise.all(promises);
  expect(show).toHaveBeenCalledWith("Alpha Traders update", expect.objectContaining({ body: "Open Alpha Traders to see your update." }));
});
it.each(["https://evil.test/ar/trade-room/secret", "//evil.test/en/notifications", "javascript:alert(1)", "/api/account/delete"])("rejects unsafe click destination %s", async url => {
  await click(url); expect(open).toHaveBeenCalledWith("https://www.alphatraders.co.il/en/notifications");
});
it("opens the exact Arabic trade destination including query and fragment", async () => {
  await click("/ar/trade-room/request-1?view=payment#receipt");
  expect(open).toHaveBeenCalledWith("https://www.alphatraders.co.il/ar/trade-room/request-1?view=payment#receipt");
});
it("focuses an existing destination without reloading it", async () => {
  const focus = vi.fn().mockResolvedValue({}); const navigate = vi.fn();
  match.mockResolvedValue([{ url: "https://www.alphatraders.co.il/en/notifications", focus, navigate }]);
  await click("/en/notifications"); expect(focus).toHaveBeenCalledOnce(); expect(navigate).not.toHaveBeenCalled(); expect(open).not.toHaveBeenCalled();
});
it.each(["reject", "null"])("opens a fresh window if tab navigation returns %s", async outcome => {
  const navigate = outcome === "reject" ? vi.fn().mockRejectedValue(new Error("closed")) : vi.fn().mockResolvedValue(null);
  match.mockResolvedValue([{ url: "https://www.alphatraders.co.il/en", navigate }]);
  await click("/en/notifications"); expect(open).toHaveBeenCalledWith("https://www.alphatraders.co.il/en/notifications");
});
it("does not install a fetch interceptor for authenticated pages", () => { expect(Object.keys(handlers).sort()).toEqual(["activate", "install", "notificationclick", "push"]); });

async function push(value: unknown = payload) {
  const promises: Promise<unknown>[] = [];
  handlers.push({ data: { json: () => value }, waitUntil: promise => promises.push(promise) });
  await Promise.all(promises);
}
it("upgrades existing notification-only registrations promptly", async () => {
  const promises: Promise<unknown>[] = [];
  for (const type of ["install", "activate"]) handlers[type]({ waitUntil: promise => promises.push(promise) });
  await Promise.all(promises); expect(skip).toHaveBeenCalledOnce(); expect(claim).toHaveBeenCalledOnce();
});
it("shows every delivered push while repeated generations do not alert again", async () => {
  await push();
  expect(show).toHaveBeenCalledExactlyOnceWith("Alpha Traders", expect.objectContaining({
    renotify: true, timestamp: Date.parse(createdAt), data: expect.objectContaining({ notificationId: "notice", userId: "owner", notificationRevision: createdAt }),
  }));
  await push(); expect(show).toHaveBeenCalledTimes(2);
  expect(show.mock.calls[1][1].renotify).toBe(false); expect(displayed).toHaveLength(1);
  expect(fetchState).not.toHaveBeenCalled();
});
it("does not depend on network confirmation before satisfying the visible-push contract", async () => {
  fetchState.mockRejectedValue(new TypeError("offline"));
  await push(); expect(show).toHaveBeenCalledOnce(); expect(fetchState).not.toHaveBeenCalled();
});
it("keeps newer visible content when an old push arrives late", async () => {
  await push({ ...payload, title: "Newer event", body: "Newer details", notificationRevision: newerAt });
  await push();
  expect(show).toHaveBeenCalledTimes(2); expect(displayed).toHaveLength(1);
  expect(displayed[0]).toMatchObject({ title: "Newer event", body: "Newer details", data: { notificationRevision: newerAt } });
  expect(show.mock.calls[1][1].renotify).toBe(false);
});
it("serializes overlapping pushes without letting the older payload replace a newer generation", async () => {
  let finish!: () => void;
  listed.mockImplementationOnce(() => new Promise(resolve => { finish = () => resolve([]); }));
  const newer = push({ ...payload, title: "Newest", notificationRevision: newerAt });
  await vi.waitFor(() => expect(listed).toHaveBeenCalledTimes(1));
  const older = push();
  await Promise.resolve(); expect(show).not.toHaveBeenCalled();
  finish(); await Promise.all([newer, older]);
  expect(show).toHaveBeenCalledTimes(2); expect(displayed[0]).toMatchObject({ title: "Newest", data: { notificationRevision: newerAt } });
  expect(show.mock.calls[1][1].renotify).toBe(false);
});
it("shows the visible notification even if inspecting the existing tray fails", async () => {
  listed.mockRejectedValueOnce(new Error("tray unavailable"));
  await push(); expect(show).toHaveBeenCalledOnce();
});
it("keeps a render failure from poisoning subsequent push handlers", async () => {
  show.mockRejectedValueOnce(new Error("temporary display failure"));
  await push(); await push(); expect(show).toHaveBeenCalledTimes(2); expect(displayed).toHaveLength(1);
});
it.each([false, true])("a notification click dismisses only after canonical read confirmation: %s", async isRead => {
  const close = vi.fn(); const promises: Promise<unknown>[] = [];
  fetchState.mockResolvedValueOnce(new Response(JSON.stringify(stateFor(newerAt, isRead))));
  handlers.notificationclick({ notification: { close, tag: "notice", data: payload }, waitUntil: promise => promises.push(promise) });
  await Promise.all(promises);
  expect(close).toHaveBeenCalledTimes(isRead ? 1 : 0); expect(open).toHaveBeenCalledOnce();
});
it("navigates a click without dismissing it when canonical confirmation fails", async () => {
  const close = vi.fn(); const promises: Promise<unknown>[] = [];
  fetchState.mockRejectedValueOnce(new Error("offline"));
  handlers.notificationclick({ notification: { close, tag: "notice", data: payload }, waitUntil: promise => promises.push(promise) });
  await Promise.all(promises); expect(close).not.toHaveBeenCalled(); expect(open).toHaveBeenCalledOnce();
});

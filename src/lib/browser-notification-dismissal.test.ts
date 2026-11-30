import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { CONFIRMED_NOTIFICATION_READS_EVENT, dismissConfirmedBrowserNotifications, reconcilePresentedBrowserNotifications } from "./browser-notification-dismissal";
import { saveNotificationReadAction } from "./notification-read-reconciliation";

const eventAt = "2026-11-30T06:00:00.000Z";
const readAt = "2026-11-30T06:01:00.000Z";
const newerAt = "2026-11-30T06:02:00.000Z";
const receipt = { notification: { id: "notice", userId: "owner", isRead: true, state: "read" as const, createdAt: eventAt, updatedAt: readAt } };
const state = { userId: "owner", notifications: [{ id: "notice", userId: "owner", isRead: true, revision: readAt }] };
const displayed = (id = "notice", userId = "owner", revision = eventAt) => ({
  tag: id, timestamp: Date.parse(revision), data: { notificationId: id, userId, notificationRevision: revision }, close: vi.fn(),
});
const registration = { active: { scriptURL: "https://localhost:3000/alpha-push-sw.js" }, getNotifications: vi.fn(), update: vi.fn() };
beforeEach(() => {
  registration.active.scriptURL = new URL("/alpha-push-sw.js", window.location.origin).href;
  registration.update.mockReset().mockResolvedValue(undefined);
  registration.getNotifications.mockReset().mockResolvedValue([]);
  Object.defineProperty(navigator, "serviceWorker", { configurable: true, value: { getRegistrations: vi.fn().mockResolvedValue([registration]) } });
  vi.stubGlobal("fetch", vi.fn().mockImplementation(async () => new Response(JSON.stringify(state), { status: 200 })));
});
afterEach(() => { vi.unstubAllGlobals(); delete (navigator as unknown as Record<string, unknown>).serviceWorker; });

it("closes only a committed matching generation and leaves newer, unrelated and other-account notifications", async () => {
  const read = displayed(); const newer = displayed("notice", "owner", newerAt); const other = displayed("notice", "other"); const unrelated = displayed("unrelated");
  registration.getNotifications.mockResolvedValue([read, newer, other, unrelated]);
  await dismissConfirmedBrowserNotifications(receipt, { userId: "owner" });
  expect(read.close).toHaveBeenCalledOnce();
  for (const untouched of [newer, other, unrelated]) expect(untouched.close).not.toHaveBeenCalled();
  expect(registration.update).toHaveBeenCalledOnce();
});

it.each([null, {}, { notification: { ...receipt.notification, isRead: false, state: "unread" as const } },
  { notification: { ...receipt.notification, userId: "other" } }, { success: true, notificationIds: ["notice"], updatedAt: readAt }])(
  "does not dismiss without a complete authenticated read receipt %j", async invalid => {
    await dismissConfirmedBrowserNotifications(invalid, { userId: "owner" });
    expect(fetch).not.toHaveBeenCalled(); expect(registration.getNotifications).not.toHaveBeenCalled();
  });

it("waits for a successful server read response instead of optimistic UI state", async () => {
  let finish!: (response: Response) => void;
  const note = displayed(); registration.getNotifications.mockResolvedValue([note]);
  vi.mocked(fetch).mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
  const reading = saveNotificationReadAction("/api/alpha-exchange/notifications/notice", { isRead: true }, { userId: "owner" });
  await Promise.resolve(); expect(note.close).not.toHaveBeenCalled();
  finish(new Response(JSON.stringify(receipt), { status: 200 })); await reading;
  await vi.waitFor(() => expect(note.close).toHaveBeenCalledOnce());
});

it.each([400, 401, 500])("does not dismiss after failed read status %s", async status => {
  const note = displayed(); registration.getNotifications.mockResolvedValue([note]);
  vi.mocked(fetch).mockResolvedValueOnce(new Response("{}", { status }));
  await expect(saveNotificationReadAction("/api/alpha-exchange/notifications/notice", { isRead: true }, { userId: "owner" })).rejects.toThrow();
  expect(note.close).not.toHaveBeenCalled(); expect(registration.getNotifications).not.toHaveBeenCalled();
});

it.each(["offline", "state-unavailable", "reopened", "account-changed"])("retains the device notification after %s", async mode => {
  const note = displayed(); registration.getNotifications.mockResolvedValue([note]);
  if (mode === "offline") vi.mocked(fetch).mockRejectedValueOnce(new TypeError("offline"));
  if (mode === "state-unavailable") vi.mocked(fetch).mockResolvedValueOnce(new Response("{}", { status: 503 }));
  if (mode === "reopened") vi.mocked(fetch).mockResolvedValueOnce(new Response(JSON.stringify({ userId: "owner", notifications: [{ ...state.notifications[0], isRead: false, revision: newerAt }] })));
  if (mode === "account-changed") vi.mocked(fetch).mockResolvedValueOnce(new Response(JSON.stringify({ ...state, userId: "other" })));
  await dismissConfirmedBrowserNotifications(receipt, { userId: "owner" });
  expect(note.close).not.toHaveBeenCalled();
});

it("fences a delayed state read after the account changes", async () => {
  const note = displayed(); registration.getNotifications.mockResolvedValue([note]);
  let current = true;
  vi.mocked(fetch).mockImplementationOnce(async () => { current = false; return new Response(JSON.stringify(state)); });
  await dismissConfirmedBrowserNotifications(receipt, { userId: "owner", isCurrent: () => current });
  expect(note.close).not.toHaveBeenCalled();
});

it("fences account changes while the device list is pending", async () => {
  const note = displayed(); let current = true;
  registration.getNotifications.mockImplementationOnce(async () => { current = false; return [note]; });
  await dismissConfirmedBrowserNotifications(receipt, { userId: "owner", isCurrent: () => current });
  expect(note.close).not.toHaveBeenCalled();
});

it("handles exact legacy tags conservatively during worker upgrade", async () => {
  const old = { tag: "notice", timestamp: Date.parse(eventAt), data: { url: "/en/notifications" }, close: vi.fn() };
  const late = { ...old, timestamp: Date.parse(newerAt), close: vi.fn() };
  const unknown = { ...old, timestamp: 0, close: vi.fn() };
  const prefix = { ...old, tag: "not", close: vi.fn() };
  registration.getNotifications.mockResolvedValue([old, late, unknown, prefix]);
  await dismissConfirmedBrowserNotifications(receipt, { userId: "owner" });
  expect(old.close).toHaveBeenCalledOnce();
  for (const note of [late, unknown, prefix]) expect(note.close).not.toHaveBeenCalled();
});

it("uses only exact acknowledged IDs from mark-all, including beyond the visible page", async () => {
  const one = displayed(); const two = displayed("off-page"); const untouched = displayed("new");
  registration.getNotifications.mockResolvedValue([one, two, untouched]);
  vi.mocked(fetch).mockResolvedValueOnce(new Response(JSON.stringify({ userId: "owner", notifications: [
    ...state.notifications, { ...state.notifications[0], id: "off-page" }, { ...state.notifications[0], id: "new" },
  ] })));
  await dismissConfirmedBrowserNotifications({ success: true, userId: "owner", updatedAt: readAt, notificationIds: ["notice", "off-page"] }, { userId: "owner" });
  expect(one.close).toHaveBeenCalledOnce(); expect(two.close).toHaveBeenCalledOnce(); expect(untouched.close).not.toHaveBeenCalled();
});

it("does not inspect notifications from a different worker", async () => {
  registration.active.scriptURL = new URL("/another-worker.js", window.location.origin).href;
  await dismissConfirmedBrowserNotifications(receipt, { userId: "owner" });
  expect(fetch).not.toHaveBeenCalled(); expect(registration.getNotifications).not.toHaveBeenCalled();
});

it("exposes a confirmed read hint to native shells even without service-worker support", async () => {
  delete (navigator as unknown as Record<string, unknown>).serviceWorker;
  const observed: unknown[] = [];
  const listener = (event: Event) => observed.push((event as CustomEvent).detail);
  window.addEventListener(CONFIRMED_NOTIFICATION_READS_EVENT, listener);
  try {
    await dismissConfirmedBrowserNotifications(receipt, { userId: "owner" });
    await dismissConfirmedBrowserNotifications(receipt, { userId: "owner", isCurrent: () => false });
    await dismissConfirmedBrowserNotifications({ notification: { ...receipt.notification, isRead: false, state: "unread" } }, { userId: "owner" });
    await dismissConfirmedBrowserNotifications(receipt, { userId: "other" });
    expect(observed).toEqual([{ userId: "owner", notifications: [{ id: "notice", revision: readAt }] }]);
    expect(fetch).not.toHaveBeenCalled();
  } finally { window.removeEventListener(CONFIRMED_NOTIFICATION_READS_EVENT, listener); }
});

it("reconciles already-read tray entries on inbox resume without issuing another read mutation", async () => {
  const old = displayed(); const newer = displayed("notice", "owner", newerAt); const other = displayed("notice", "other");
  const unread = displayed("unread"); const unknown = displayed("unknown");
  registration.getNotifications.mockResolvedValue([old, newer, other, unread, unknown]);
  vi.mocked(fetch).mockResolvedValueOnce(new Response(JSON.stringify({ ...state, notifications: [
    ...state.notifications, { id: "unread", userId: "owner", isRead: false, revision: readAt },
  ] })));
  await reconcilePresentedBrowserNotifications({ userId: "owner" });
  expect(old.close).toHaveBeenCalledOnce();
  for (const note of [newer, other, unread, unknown]) expect(note.close).not.toHaveBeenCalled();
  expect(fetch).toHaveBeenCalledOnce();
  expect(fetch).toHaveBeenCalledWith("/api/alpha-exchange/browser-push-state", expect.objectContaining({
    method: "POST", body: JSON.stringify({ expectedUserId: "owner", notificationIds: ["notice", "unread", "unknown"] }),
  }));
});

it("rechecks the tray after the canonical response so a newly arrived newer revision survives", async () => {
  const old = displayed(); const newer = displayed("notice", "owner", newerAt);
  registration.getNotifications.mockResolvedValueOnce([old]).mockResolvedValueOnce([newer]);
  await reconcilePresentedBrowserNotifications({ userId: "owner" });
  expect(old.close).not.toHaveBeenCalled(); expect(newer.close).not.toHaveBeenCalled();
});

it.each(["registration", "snapshot", "state", "close"])("fences the account epoch during foreground %s", async stage => {
  const note = displayed(); let epoch = 1;
  registration.getNotifications.mockResolvedValue([note]);
  const changeAccountAndReturn = () => { epoch += 2; };
  if (stage === "registration") vi.mocked(navigator.serviceWorker.getRegistrations).mockImplementationOnce(async () => { changeAccountAndReturn(); return [registration as unknown as ServiceWorkerRegistration]; });
  if (stage === "snapshot") registration.getNotifications.mockImplementationOnce(async () => { changeAccountAndReturn(); return [note]; });
  if (stage === "state") vi.mocked(fetch).mockImplementationOnce(async () => { changeAccountAndReturn(); return new Response(JSON.stringify(state)); });
  if (stage === "close") registration.getNotifications.mockResolvedValueOnce([note]).mockImplementationOnce(async () => { changeAccountAndReturn(); return [note]; });
  await reconcilePresentedBrowserNotifications({ userId: "owner", isCurrent: () => epoch === 1 });
  expect(note.close).not.toHaveBeenCalled();
});

it("bounds foreground reconciliation to 200 distinct exact IDs and leaves unrequested entries", async () => {
  const notes = Array.from({ length: 202 }, (_, index) => displayed(`notice-${index}`));
  registration.getNotifications.mockResolvedValue(notes);
  vi.mocked(fetch).mockResolvedValueOnce(new Response(JSON.stringify({ userId: "owner", notifications: notes.map(note => ({
    id: note.tag, userId: "owner", isRead: true, revision: readAt,
  })) })));
  await reconcilePresentedBrowserNotifications({ userId: "owner" });
  expect(JSON.parse(vi.mocked(fetch).mock.calls[0][1]!.body as string).notificationIds).toHaveLength(200);
  for (const note of notes.slice(0, 200)) expect(note.close).toHaveBeenCalledOnce();
  for (const note of notes.slice(200)) expect(note.close).not.toHaveBeenCalled();
});

it("clears exact owned legacy tags on resume while retaining unknown timestamps and unmatched prefixes", async () => {
  const legacy = { tag: "notice", timestamp: Date.parse(eventAt), data: { url: "/en/notifications" }, close: vi.fn() };
  const noTimestamp = { ...legacy, timestamp: undefined, close: vi.fn() };
  const prefix = { ...legacy, tag: "not", close: vi.fn() };
  registration.getNotifications.mockResolvedValue([legacy, noTimestamp, prefix]);
  await reconcilePresentedBrowserNotifications({ userId: "owner" });
  expect(legacy.close).toHaveBeenCalledOnce(); expect(noTimestamp.close).not.toHaveBeenCalled(); expect(prefix.close).not.toHaveBeenCalled();
});

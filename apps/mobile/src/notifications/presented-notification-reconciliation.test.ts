// @vitest-environment node
import { afterEach, describe, expect, it, vi } from "vitest";
import type { NativeNotificationStateReply, NativeNotificationStateRequest } from "@alpha-traders/contracts";
import { createNativeNotificationReconciler, type PresentedNativeNotification } from "./presented-notification-reconciliation";

const oldRevision = "2026-11-28T10:00:00.000Z";
const readRevision = "2026-11-28T10:01:00.000Z";
const newRevision = "2026-11-28T10:02:00.000Z";
const session = { userId: "user-1", bridgeSessionId: "document-1" };
const card = (identifier = "os-1", id = "notice-1", revision = oldRevision, userId = session.userId): PresentedNativeNotification => ({
  request: { identifier, content: { data: { userId, notificationId: id, notificationRevision: revision } } },
});
function setup(presented = [card()]) {
  const requests: NativeNotificationStateRequest[] = [];
  let active = true;
  const getPresented = vi.fn(async () => presented);
  const dismiss = vi.fn(async () => undefined);
  let requestNumber = 0;
  const coordinator = createNativeNotificationReconciler({
    getPresented, dismiss, sendStateRequest: request => { requests.push(request); },
    isActive: () => active, createRequestId: () => `random-request-${++requestNumber}`,
  });
  coordinator.setSession(session);
  const reply = (overrides: Partial<NativeNotificationStateReply> = {}) => {
    const request = requests.at(-1)!;
    coordinator.handleState({ type: "alpha.web.notification-state", version: 1,
      userId: request.userId, bridgeSessionId: request.bridgeSessionId, requestId: request.requestId,
      notifications: request.notificationIds.map(id => ({ id, revision: readRevision, isRead: true })), ...overrides });
  };
  return { coordinator, requests, getPresented, dismiss, reply, inactive: () => { active = false; } };
}
const flush = async () => { await Promise.resolve(); await Promise.resolve(); };
afterEach(() => vi.useRealTimers());

describe("native presented notification reconciliation", () => {
  it("only dismisses the exact owned snapshot after canonical read or archive confirmation", async () => {
    const state = setup([card(), card("unread", "notice-unread"), card("other", "notice-1", oldRevision, "user-2"),
      card("newer", "notice-1", newRevision), { request: { identifier: "legacy", content: { data: { notificationId: "notice-1" } } } }]);
    const task = state.coordinator.reconcile();
    await flush();
    expect(state.dismiss).not.toHaveBeenCalled();
    expect(state.requests[0]?.notificationIds).toEqual(["notice-1", "notice-unread"]);
    state.reply({ notifications: [{ id: "notice-1", revision: readRevision, isRead: true },
      { id: "notice-unread", revision: readRevision, isRead: false }] });
    await task;
    expect(state.dismiss).toHaveBeenCalledExactlyOnceWith("os-1");
  });

  it("retains a replacement with the same OS identifier and newer revision", async () => {
    const state = setup();
    const task = state.coordinator.reconcile();
    await flush();
    state.getPresented.mockResolvedValue([card("os-1", "notice-1", newRevision)]);
    state.reply();
    await task;
    expect(state.dismiss).not.toHaveBeenCalled();
    expect(state.getPresented).toHaveBeenCalledTimes(2);
  });

  it("does not dismiss a newly arrived OS card absent from the verified snapshot", async () => {
    const state = setup();
    const task = state.coordinator.reconcile();
    await flush();
    state.getPresented.mockResolvedValue([card(), card("new-os-id")]);
    state.reply();
    await task;
    expect(state.dismiss).toHaveBeenCalledExactlyOnceWith("os-1");
  });

  it.each(["wrong-request", "wrong-user", "wrong-document"])("ignores unsolicited %s replies", async mismatch => {
    const state = setup();
    const task = state.coordinator.reconcile();
    await flush();
    state.reply(mismatch === "wrong-request" ? { requestId: "guessed-request" }
      : mismatch === "wrong-user" ? { userId: "user-2" } : { bridgeSessionId: "document-2" });
    await flush();
    expect(state.dismiss).not.toHaveBeenCalled();
    state.reply();
    await task;
    expect(state.dismiss).toHaveBeenCalledOnce();
  });

  it.each([null, { userId: "user-2", bridgeSessionId: "document-2" },
    { userId: "user-1", bridgeSessionId: "new-login-document" }])("rejects a response after session change %j", async next => {
    const state = setup();
    const task = state.coordinator.reconcile();
    await flush();
    state.coordinator.setSession(next);
    state.reply();
    await task;
    expect(state.dismiss).not.toHaveBeenCalled();
  });

  it("fences logout while the final OS snapshot is pending", async () => {
    const state = setup();
    let release!: (value: PresentedNativeNotification[]) => void;
    const task = state.coordinator.reconcile();
    await flush();
    state.getPresented.mockImplementationOnce(() => new Promise(resolve => { release = resolve; }));
    state.reply();
    await flush();
    state.coordinator.setSession(null);
    release([card()]);
    await task;
    expect(state.dismiss).not.toHaveBeenCalled();
  });

  it("stops between individual dismissals when account ownership changes", async () => {
    const state = setup([card(), card("os-2", "notice-2")]);
    state.dismiss.mockImplementationOnce(async () => { state.coordinator.setSession(null); });
    const task = state.coordinator.reconcile();
    await flush();
    state.reply();
    await task;
    expect(state.dismiss).toHaveBeenCalledExactlyOnceWith("os-1");
  });

  it("does nothing when the canonical server says unread or omits the row", async () => {
    const state = setup([card(), card("deleted", "deleted-notice")]);
    const task = state.coordinator.reconcile();
    await flush();
    state.reply({ notifications: [{ id: "notice-1", revision: newRevision, isRead: false }] });
    await task;
    expect(state.dismiss).not.toHaveBeenCalled();
  });

  it("never treats a changed hint as read authority and ignores foreign hint scopes", async () => {
    const state = setup();
    state.coordinator.requestReconciliation({ ...session, bridgeSessionId: "stale" });
    state.coordinator.requestReconciliation({ ...session, userId: "user-2" });
    await flush();
    expect(state.requests).toEqual([]);
    state.coordinator.requestReconciliation(session);
    await flush();
    expect(state.requests).toHaveLength(1);
    expect(state.dismiss).not.toHaveBeenCalled();
    state.coordinator.dispose();
  });

  it("bounds the snapshot to 100 cards and verifies batches of at most 25", async () => {
    const state = setup(Array.from({ length: 140 }, (_, index) => card(`os-${index}`, `notice-${index}`)));
    const task = state.coordinator.reconcile();
    for (let index = 0; index < 4; index++) {
      await flush();
      expect(state.requests).toHaveLength(index + 1);
      expect(state.requests[index]?.notificationIds).toHaveLength(25);
      state.reply({ notifications: [] });
    }
    await task;
    expect(state.requests).toHaveLength(4);
    expect(state.dismiss).not.toHaveBeenCalled();
  });

  it("times out missing/failed server confirmations without any dismissal", async () => {
    vi.useFakeTimers();
    const state = setup();
    const task = state.coordinator.reconcile();
    await flush();
    await vi.advanceTimersByTimeAsync(5_000);
    await task;
    state.reply();
    expect(state.dismiss).not.toHaveBeenCalled();
  });

  it("invalidates outstanding work on background and preserves old payloads", async () => {
    const state = setup();
    const task = state.coordinator.reconcile();
    await flush();
    state.inactive();
    state.coordinator.pause();
    state.reply();
    await task;
    await state.coordinator.reconcile();
    expect(state.requests).toHaveLength(1);
    expect(state.dismiss).not.toHaveBeenCalled();
  });

  it("contains an OS read failure and never invokes a clear-all API", async () => {
    const state = setup();
    state.getPresented.mockRejectedValue(new Error("OS unavailable"));
    await expect(state.coordinator.reconcile()).resolves.toBeUndefined();
    expect(state.requests).toEqual([]);
    expect(state.dismiss).not.toHaveBeenCalled();
  });
});

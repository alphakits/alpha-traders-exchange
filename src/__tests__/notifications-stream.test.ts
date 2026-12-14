import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { RealtimeEvent } from "@/lib/realtime";

const mocks = vi.hoisted(() => {
  const unsubscribe = vi.fn();
  return {
    getNotificationsForUser: vi.fn(),
    getNotificationRevisionForUser: vi.fn(),
    requireApiUser: vi.fn(),
    subscribeRealtimeEvents: vi.fn<(handler: (event: RealtimeEvent) => void) => typeof unsubscribe>(() => unsubscribe),
    unsubscribe,
  };
});

vi.mock("@/lib/api-auth", () => ({
  requireApiUser: mocks.requireApiUser,
}));

vi.mock("@/lib/alpha-exchange-store", () => ({
  getNotificationsForUser: mocks.getNotificationsForUser,
  getNotificationRevisionForUser: mocks.getNotificationRevisionForUser,
}));

vi.mock("@/lib/realtime", () => ({
  subscribeRealtimeEvents: mocks.subscribeRealtimeEvents,
}));

import { NextRequest } from "next/server";
import { GET } from "@/app/api/alpha-exchange/notifications/stream/route";

const emptySnapshot = { notifications: [], unreadCount: 0, revision: "0:0:" };

describe("notification SSE reconciliation", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.clearAllMocks();
    mocks.requireApiUser.mockResolvedValue({ user: { id: "buyer-1", role: "buyer" }, unauthorized: null });
    mocks.getNotificationsForUser.mockResolvedValue(emptySnapshot);
    mocks.getNotificationRevisionForUser.mockResolvedValue(emptySnapshot.revision);
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("coalesces slow canonical reads to one queued reconciliation per active connection", async () => {
    let resolveFirstRead: ((value: typeof emptySnapshot) => void) | undefined;
    const firstRead = new Promise<typeof emptySnapshot>((resolve) => {
      resolveFirstRead = resolve;
    });
    mocks.getNotificationsForUser
      .mockReset()
      .mockReturnValueOnce(firstRead)
      .mockResolvedValue(emptySnapshot);
    const controller = new AbortController();

    await GET(new NextRequest("http://localhost/api/alpha-exchange/notifications/stream", { signal: controller.signal }));
    expect(mocks.getNotificationsForUser).toHaveBeenCalledTimes(1);

    await vi.advanceTimersByTimeAsync(60_000);
    expect(mocks.getNotificationsForUser).toHaveBeenCalledTimes(1);

    resolveFirstRead?.(emptySnapshot);
    await Promise.resolve();
    await Promise.resolve();
    expect(mocks.getNotificationsForUser).toHaveBeenCalledTimes(2);

    controller.abort();
  });

  it("stops its per-connection reconciliation and realtime listener after disconnect", async () => {
    const controller = new AbortController();

    await GET(new NextRequest("http://localhost/api/alpha-exchange/notifications/stream", { signal: controller.signal }));
    await Promise.resolve();
    expect(mocks.getNotificationsForUser).toHaveBeenCalledTimes(1);

    controller.abort();
    await vi.advanceTimersByTimeAsync(60_000);

    expect(mocks.getNotificationsForUser).toHaveBeenCalledTimes(1);
    expect(mocks.unsubscribe).toHaveBeenCalledTimes(1);
  });

  it("emits a changed list even when unread count and the first notification are unchanged", async () => {
    const first = {
      notifications: [
        { id: "notification-one", state: "read", createdAt: "2026-09-05T10:00:00.000Z", updatedAt: "2026-09-05T10:00:00.000Z" },
        { id: "notification-two", state: "read", createdAt: "2026-09-05T09:00:00.000Z", updatedAt: "2026-09-05T09:00:00.000Z" },
      ],
      unreadCount: 0,
      revision: "2:0:2026-09-05T10:00:00.000Z",
    };
    const afterDelete = {
      notifications: [first.notifications[0]],
      unreadCount: 0,
      revision: "1:0:2026-09-05T10:00:00.000Z",
    };
    mocks.getNotificationsForUser
      .mockReset()
      .mockResolvedValueOnce(first)
      .mockResolvedValueOnce(afterDelete);
    const controller = new AbortController();

    const response = await GET(new NextRequest("http://localhost/api/alpha-exchange/notifications/stream", { signal: controller.signal }));
    const reader = response.body!.getReader();
    const initialChunk = await reader.read();
    expect(new TextDecoder().decode(initialChunk.value)).toContain("notification-two");

    mocks.getNotificationRevisionForUser.mockResolvedValue(afterDelete.revision);
    await vi.advanceTimersByTimeAsync(30_000);
    let updatedText = "";
    for (let index = 0; index < 4 && !updatedText.includes("notification-one"); index += 1) {
      const updatedChunk = await reader.read();
      updatedText += new TextDecoder().decode(updatedChunk.value);
    }
    expect(updatedText).toContain("notification-one");
    expect(updatedText).not.toContain("notification-two");

    controller.abort();
    await reader.cancel();
  });

  it.each([false, true])("sends a public listing refresh signal only on opted-in market connections (%s)", async optedIn => {
    const controller = new AbortController();
    const url = "http://localhost/api/alpha-exchange/notifications/stream" + (optedIn ? "?marketplace=1" : "");
    const response = await GET(new NextRequest(url, { signal: controller.signal }));
    const reader = response.body!.getReader();
    await reader.read(); // Initial notification snapshot.
    const handler = mocks.subscribeRealtimeEvents.mock.calls[0][0];
    handler({ type: "listing.status_changed", recipientUserId: "private-seller", payload: { listingId: "private", status: "active" } });
    handler({ type: "listing.status_changed", payload: { listingId: "draft", status: "draft" } });
    handler({ type: "listing.status_changed", payload: { listingId: "new-live-listing", status: "active" } });
    controller.abort();
    if (optedIn) {
      expect(new TextDecoder().decode((await reader.read()).value)).toBe("event: marketplace-changed\ndata: {}\n\n");
    }
    expect((await reader.read()).done).toBe(true);
    expect(mocks.getNotificationsForUser).toHaveBeenCalledTimes(1);
  });

  it("skips the enriched snapshot while the recipient revision is unchanged", async () => {
    const controller = new AbortController();

    await GET(new NextRequest("http://localhost/api/alpha-exchange/notifications/stream", { signal: controller.signal }));
    await Promise.resolve();
    await vi.advanceTimersByTimeAsync(90_000);

    expect(mocks.getNotificationRevisionForUser).toHaveBeenCalledTimes(3);
    expect(mocks.getNotificationsForUser).toHaveBeenCalledTimes(1);

    controller.abort();
  });
});

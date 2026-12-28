import { afterEach, describe, expect, it, vi } from "vitest";
import { seed, input, now, completed } from "@/test/completed-trade-correction-fixture";
import { AlphaExchangeRepository } from "./alpha-exchange-repository";
import { publishCompletedTradeCorrection } from "./alpha-exchange-store";
import * as browser from "./browser-push";
import * as mobile from "./mobile-push";
import { prepareCompletedTradeCorrection } from "./completed-trade-correction";
import { subscribeRealtimeEvents, type RealtimeEvent } from "./realtime";
import { realtimeEventForUser } from "./realtime-event-visibility";

function withUnreadCompletion() {
  const db = seed();
  const request = db.purchaseRequests[0];
  db.notifications.push({
    id: "original-completion", userId: request.buyerId, category: "trade", title: "Trade completed", message: "Trade completed.",
    relatedRequestId: request.id, relatedTradeId: request.tradeId, createdAt: completed, updatedAt: completed, state: "unread", isRead: false,
    tradeSnapshot: { requestId: request.id, sellerId: request.sellerId, buyerId: request.buyerId, counterpartyName: "Seller",
      usdtAmount: request.usdtAmount, fiatAmount: request.fiatAmount, currency: request.currency, currentStage: "completed", requiredAction: "Review" },
  }, {
    id: "old-invoice", userId: request.sellerId, category: "trade", title: "Commission payment required", message: "Original fee",
    relatedRequestId: request.id, reason: "commission_payment_due", createdAt: completed, updatedAt: completed, state: "unread", isRead: false,
  });
  return db;
}

describe("committed correction publication", () => {
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it("refreshes the original receipt in the notification center without making it a fresh push", () => {
    const before = withUnreadCompletion();
    const original = before.notifications[0];
    const after = prepareCompletedTradeCorrection(before, input, now).snapshot;
    const refreshed = after.notifications.find(n => n.id === original.id)!;
    expect(refreshed).toMatchObject({ isRead: false, state: "unread", tradeSnapshot: { usdtAmount: "5390", fiatAmount: "18999.21" } });
    expect(after.notifications.find(n => n.id === "old-invoice")).toMatchObject({ state: "archived", isRead: true, archivedAt: now });
    expect(browser.browserDeliveryKey(refreshed)).toBe(browser.browserDeliveryKey(original));
    expect(mobile.mobilePushDeliveryKey(refreshed)).toBe(mobile.mobilePushDeliveryKey(original));
    const captured: RealtimeEvent[] = [];
    const stop = subscribeRealtimeEvents(e => captured.push(e));
    try { publishCompletedTradeCorrection(before, after, input.requestId); }
    finally { stop(); }
    const updated = captured.flatMap(e => e.type === "notification.updated" ? [e.payload.notification.id] : []);
    expect(updated.sort()).toEqual(["old-invoice", "original-completion"]);
  });

  it("schedules only the two new participant corrections after commit and never on preview, rejection or replay", async () => {
    vi.stubGlobal("__alphaExchangeMemorySnapshot", withUnreadCompletion());
    vi.stubGlobal("__alphaExchangeMemoryEvidenceContent", new Map());
    const repository = new AlphaExchangeRepository(null);
    const publish = vi.fn((before, after) => publishCompletedTradeCorrection(before, after, input.requestId));
    const browserQueue = vi.spyOn(browser, "scheduleBrowserPushDelivery").mockImplementation(() => undefined);
    const persisted: boolean[] = [];
    const mobileQueue = vi.spyOn(mobile, "scheduleMobilePushDelivery").mockImplementation(notice => {
      persisted.push(globalThis.__alphaExchangeMemorySnapshot!.notifications.some(n => n.id === notice.id));
    });
    const preview = await repository.correctCompletedTrade(input, undefined, publish);
    await expect(repository.correctCompletedTrade(input, "stale", publish)).rejects.toThrow(/preview/i);
    expect(publish).not.toHaveBeenCalled();
    expect(browserQueue).not.toHaveBeenCalled();
    expect(mobileQueue).not.toHaveBeenCalled();
    await repository.correctCompletedTrade(input, preview.previewHash, publish);
    const replay = await repository.correctCompletedTrade(input, preview.previewHash, publish);
    expect(replay.replayed).toBe(true);
    expect(publish).toHaveBeenCalledTimes(1);
    expect(browserQueue).toHaveBeenCalledTimes(2);
    expect(persisted).toEqual([true, true]);
    const scheduled = mobileQueue.mock.calls.map(([n]) => n);
    expect(scheduled.map(n => n.userId).sort()).toEqual(["buyer", "seller"]);
    for (const n of scheduled) {
      expect(n).toMatchObject({ title: "Completed trade corrected", relatedRequestId: input.requestId, actionHref: "/trade-room/trade-one" });
      expect(n.whatsappEvent).toBeUndefined();
    }
  });

  it("refreshes both parties and filters private updates from other buyers despite a failed listener", () => {
    const before = seed();
    before.users.find(u => u.id === "seller")!.isProfileHidden = true;
    const after = prepareCompletedTradeCorrection(before,input,now).snapshot;
    const captured: RealtimeEvent[] = [];
    const failing = subscribeRealtimeEvents(() => { throw Error("unavailable"); });
    const working = subscribeRealtimeEvents(e => captured.push(e));
    try { publishCompletedTradeCorrection(before,after,input.requestId); }
    finally { failing(); working(); }
    const buyer = before.users.find(u => u.id === "buyer")!, seller = before.users.find(u => u.id === "seller")!;
    const outsider = {...buyer,id:"unrelated"};
    const visible = (viewer: typeof buyer) => captured.map(e => realtimeEventForUser(e,viewer)).filter(e => e !== null);
    expect(visible(outsider)).toEqual([]);
    for (const actor of [buyer,seller]) {
      const own = visible(actor);
      expect(own.some(e => e.type === "trade.status_changed" && e.payload.request?.usdtAmount === "5390")).toBe(true);
      expect(own.filter(e => e.type === "notification.created")).toHaveLength(1);
    }
    expect(visible(buyer).some(e=>e.type === "listing.quantity_changed")).toBe(false);
    expect(visible(seller).some(e=>e.type === "listing.quantity_changed")).toBe(true);
  });
});

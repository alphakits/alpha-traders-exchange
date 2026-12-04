import { describe, expect, it } from "vitest";
import { seed, input, now } from "@/test/completed-trade-correction-fixture";
import { publishCompletedTradeCorrection } from "./alpha-exchange-store";
import { prepareCompletedTradeCorrection } from "./completed-trade-correction";
import { subscribeRealtimeEvents, type RealtimeEvent } from "./realtime";
import { realtimeEventForUser } from "./realtime-event-visibility";

describe("committed correction publication", () => {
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

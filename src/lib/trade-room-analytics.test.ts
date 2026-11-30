import { describe, expect, it, vi } from "vitest";
import { allowsTradeRoomAnalytics, createTradeRoomUxRecorder, tradeRoomUxSchema, type TradeRoomUxContext } from "./trade-room-analytics";

const context: TradeRoomUxContext = { role: "buyer", status: "accepted", method: "bank", locale: "he", viewport: "compact" };

describe("private Trade Room UX measurements", () => {
  it("counts entry and meaningful action once, ignores cached snapshots and only counts observed completion", () => {
    let now = 0;
    const send = vi.fn();
    const recorder = createTradeRoomUxRecorder(send, () => now);
    recorder.observe(context, false); recorder.action("primary");
    expect(send).not.toHaveBeenCalled();
    recorder.observe(context, true); recorder.observe(context, true);
    now = 8_000;
    recorder.action("bank_details"); recorder.action("primary");
    recorder.observe({ ...context, status: "payment_sent" }, true);
    recorder.track("payment_confirmation_attempted", "primary");
    recorder.observe({ ...context, status: "review_open" }, true);
    recorder.observe({ ...context, status: "locked" }, true);
    recorder.leave();
    expect(send.mock.calls.map(([event]) => event.event)).toEqual([
      "room_entry", "first_meaningful_action", "payment_confirmation_attempted", "trade_completed",
    ]);
    expect(send.mock.calls[1][0]).toMatchObject({ elapsed: "5_to_15s", locale: "he", action: "bank_details" });
  });

  it("treats abandonment as one active-room departure, not completion, cancellation or initial history viewing", () => {
    const send = vi.fn();
    const recorder = createTradeRoomUxRecorder(send);
    recorder.observe(context, true); recorder.leave(); recorder.leave();
    expect(send.mock.calls.filter(([event]) => event.event === "trade_abandoned")).toHaveLength(1);
    expect(send.mock.lastCall?.[1]).toBe(true);
    for (const status of ["review_open", "completed", "locked", "cancelled", "declined"] as const) {
      send.mockClear();
      const history = createTradeRoomUxRecorder(send);
      history.observe({ ...context, status }, true); history.leave();
      expect(send.mock.calls.map(([event]) => event.event)).toEqual(["room_entry"]);
    }
  });

  it("copies only allowlisted context, and rejects private data and arbitrary error text at ingestion", () => {
    const send = vi.fn();
    const recorder = createTradeRoomUxRecorder(send);
    const unsafe = { ...context, requestId: "private-trade", bankAccount: "00012345", withdrawalCode: "482913", location: "32,35", message: "private" };
    recorder.observe(unsafe, true);
    recorder.track("validation_error", "evidence");
    for (const [event] of send.mock.calls) {
      expect(tradeRoomUxSchema.safeParse(event).success).toBe(true);
      expect(JSON.stringify(event)).not.toMatch(/private|00012345|482913|32,35/);
      expect(tradeRoomUxSchema.safeParse({ ...event, bankAccount: unsafe.bankAccount }).success).toBe(false);
      expect(tradeRoomUxSchema.safeParse({ ...event, error: "Bank details: secret" }).success).toBe(false);
    }
  });

  it("honors both browser privacy signals without creating analytics identifiers", () => {
    expect(allowsTradeRoomAnalytics({ navigator: {} })).toBe(true);
    expect(allowsTradeRoomAnalytics({ navigator: { globalPrivacyControl: true } })).toBe(false);
    expect(allowsTradeRoomAnalytics({ navigator: { doNotTrack: "1" } })).toBe(false);
    expect(allowsTradeRoomAnalytics({ doNotTrack: "yes", navigator: {} })).toBe(false);
  });
  it("does not interrupt a financial action if an optional telemetry sink throws", () => {
    const warning = vi.spyOn(console, "warn").mockImplementation(() => {});
    try {
      const recorder = createTradeRoomUxRecorder(() => { throw new Error("private provider response"); });
      expect(() => { recorder.observe(context, true); recorder.action("primary"); }).not.toThrow();
      expect(warning).toHaveBeenCalledWith("[trade-room-analytics] Event delivery unavailable.");
      expect(JSON.stringify(warning.mock.calls)).not.toContain("private provider response");
    } finally { warning.mockRestore(); }
  });
});

import { z } from "zod";
import { isKnownTradeRoomStatus } from "@/lib/smart-trade-guidance";
import type { PurchaseRequestStatus } from "@/types/alpha-exchange";

export const tradeRoomUxSchema = z.object({
  version: z.literal(1),
  event: z.enum(["room_entry", "first_meaningful_action", "payment_instructions_opened", "payment_confirmation_attempted",
    "seller_confirmation_attempted", "help_opened", "validation_error", "trade_completed", "trade_abandoned"]),
  role: z.enum(["buyer", "seller", "observer"]),
  status: z.custom<PurchaseRequestStatus>(isKnownTradeRoomStatus),
  method: z.enum(["bank", "atm", "face"]),
  locale: z.enum(["en", "ar", "he"]),
  viewport: z.enum(["compact", "wide"]),
  elapsed: z.enum(["under_5s", "5_to_15s", "15_to_60s", "1_to_5m", "over_5m"]),
  action: z.enum(["primary", "bank_details", "terms", "chat", "dispute", "cancel", "instructions", "help", "evidence", "review", "departure"]).optional(),
}).strict();

export type TradeRoomUxEvent = z.infer<typeof tradeRoomUxSchema>;
export type TradeRoomUxContext = Pick<TradeRoomUxEvent, "role" | "status" | "method" | "locale" | "viewport">;
type EventName = TradeRoomUxEvent["event"];
type Action = NonNullable<TradeRoomUxEvent["action"]>;

export function allowsTradeRoomAnalytics(browser: {
  doNotTrack?: string | null;
  navigator: { doNotTrack?: string | null; globalPrivacyControl?: boolean };
}) {
  return browser.navigator.globalPrivacyControl !== true
    && !/^(1|yes)$/i.test(browser.doNotTrack ?? "")
    && !/^(1|yes)$/i.test(browser.navigator.doNotTrack ?? "");
}

function elapsedBucket(ms: number): TradeRoomUxEvent["elapsed"] {
  if (ms < 5_000) return "under_5s";
  if (ms < 15_000) return "5_to_15s";
  if (ms < 60_000) return "15_to_60s";
  if (ms < 300_000) return "1_to_5m";
  return "over_5m";
}

/** Counts one visit, not one SSE event. Context deliberately contains no identifiers. */
export function createTradeRoomUxRecorder(send: (event: TradeRoomUxEvent, leaving: boolean) => void, now = Date.now) {
  const started = now();
  let context: TradeRoomUxContext | null = null;
  let entered = false, meaningful = false, observedActive = false, completed = false, departed = false, terminal = false;
  const emit = (event: EventName, action?: Action, leaving = false) => {
    if (!context) return;
    try {
      send({
        version: 1, event, role: context.role, status: context.status, method: context.method,
        locale: context.locale, viewport: context.viewport, elapsed: elapsedBucket(Math.max(0, now() - started)),
        ...(action ? { action } : {}),
      }, leaving);
    } catch { console.warn("[trade-room-analytics] Event delivery unavailable."); }
  };
  return {
    observe(next: TradeRoomUxContext, canonical: boolean) {
      if (!canonical) return;
      context = next;
      const finished = ["review_open", "completed", "locked"].includes(next.status);
      terminal = finished || next.status === "cancelled" || next.status === "declined";
      if (!entered) { entered = true; emit("room_entry"); }
      if (finished && observedActive && !completed) { completed = true; emit("trade_completed"); }
      if (!terminal) observedActive = true;
    },
    action(action: Action) {
      if (!entered || terminal || meaningful) return;
      meaningful = true; emit("first_meaningful_action", action);
    },
    track(event: Exclude<EventName, "room_entry" | "first_meaningful_action" | "trade_completed" | "trade_abandoned">, action?: Action) {
      if (entered && !departed) emit(event, action);
    },
    leave() {
      if (!entered || terminal || departed) return;
      departed = true; emit("trade_abandoned", "departure", true);
    },
  };
}

export function sendTradeRoomUxEvent(event: TradeRoomUxEvent, leaving = false) {
  if (typeof window === "undefined" || !allowsTradeRoomAnalytics(window)) return;
  const body = JSON.stringify(event);
  const url = "/api/analytics/trade-room";
  if (leaving && typeof navigator.sendBeacon === "function" && navigator.sendBeacon(url, new Blob([body], { type: "application/json" }))) return;
  // Optional telemetry cannot block trading, retry financial commands, or include error text.
  void fetch(url, { method: "POST", headers: { "Content-Type": "application/json" }, body, keepalive: leaving })
    .then(response => { if (!response.ok) console.warn("[trade-room-analytics] Event delivery unavailable."); })
    .catch(() => { console.warn("[trade-room-analytics] Event delivery unavailable."); });
}

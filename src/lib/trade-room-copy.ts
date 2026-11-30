import hebrew from "./trade-room-he.json";

export type TradeRoomLocale = "en" | "ar" | "he";
export type TradeRoomCopyKey = keyof typeof hebrew;

export function isTradeRoomLocale(value: unknown): value is TradeRoomLocale {
  return value === "en" || value === "ar" || value === "he";
}

function isCopyKey(value: string): value is TradeRoomCopyKey {
  return Object.hasOwn(hebrew, value);
}

export function translateKnownHebrewTradeMessage(message: string): string | null {
  return isCopyKey(message) ? hebrew[message] : null;
}

/** Preserve existing English/Arabic copy while localizing the room, not site routing. */
export function roomText(
  locale: TradeRoomLocale,
  existing: string,
  template: TradeRoomCopyKey,
  values: readonly unknown[] = [],
): string {
  if (locale !== "he") return existing;
  return hebrew[template].replace(/\{(\d+)\}/g, (_, index: string) => {
    if (Number(index) >= values.length) throw new Error("Missing Trade Room translation value.");
    return String(values[Number(index)]);
  });
}

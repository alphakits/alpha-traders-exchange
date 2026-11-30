"use client";

import { createContext, useContext, type ReactNode } from "react";
import type { TradeRoomLocale } from "@/lib/trade-room-copy";

const RoomLocale = createContext<TradeRoomLocale | null>(null);

export function TradeRoomLocaleProvider({ locale, children }: { locale: TradeRoomLocale; children: ReactNode }) {
  return <RoomLocale.Provider value={locale}>{children}</RoomLocale.Provider>;
}

export function useTradeRoomLocale(fallback: TradeRoomLocale): TradeRoomLocale {
  return useContext(RoomLocale) ?? fallback;
}

export function TradeRoomLanguageSelect({ onChange }: { onChange: (locale: TradeRoomLocale) => void }) {
  const locale = useTradeRoomLocale("en");
  return <label className="flex min-h-11 items-center gap-2 text-xs text-[#D1D5DB]">
    <span className="sr-only sm:not-sr-only">{locale === "he" ? "שפת החדר" : locale === "ar" ? "لغة الغرفة" : "Room language"}</span>
    <select
      value={locale}
      onChange={event => {
        const selected = event.target.value;
        if (selected === "en" || selected === "ar" || selected === "he") onChange(selected);
      }}
      className="min-h-11 w-24 rounded-lg border border-white/25 bg-[#101010] px-2 text-base text-white focus-visible:outline-2 focus-visible:outline-[#E8C766]"
    >
      <option value="en" lang="en">English</option>
      <option value="ar" lang="ar">العربية</option>
      <option value="he" lang="he">עברית</option>
    </select>
  </label>;
}

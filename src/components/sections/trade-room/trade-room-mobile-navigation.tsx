"use client";

import { ArrowUpToLine, MessageCircle } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useTradeRoomLocale } from "./trade-room-locale";

const labels = {
  en: { navigation: "Trade room navigation", action: "Current step", chat: "Chat" },
  ar: { navigation: "التنقل في غرفة التداول", action: "الخطوة الحالية", chat: "المحادثة" },
  he: { navigation: "ניווט בחדר העסקה", action: "השלב הנוכחי", chat: "צ'אט" },
};

/** Navigation only; financial actions remain in the current-step card. */
export function TradeRoomMobileNavigation({ onAction, onChat }: {
  onAction: () => void;
  onChat: () => void;
}) {
  const locale = useTradeRoomLocale("en");
  const copy = labels[locale];
  return <nav
    aria-label={copy.navigation}
    dir={locale === "en" ? "ltr" : "rtl"}
    data-testid="trade-room-mobile-navigation"
    className="fixed inset-x-0 bottom-0 z-30 border-t border-white/15 bg-[#0B0B0B] px-3 pt-2 pb-[max(0.5rem,env(safe-area-inset-bottom))] lg:hidden"
  >
    <div className="mx-auto grid max-w-[1180px] grid-cols-2 gap-2">
      <Button type="button" variant="exchange-secondary" aria-controls="action-required" onClick={onAction}
        className="h-11 min-h-11 min-w-0 rounded-xl px-3 text-sm">
        <span className="inline-flex items-center gap-2"><ArrowUpToLine className="h-4 w-4 shrink-0" aria-hidden="true" />{copy.action}</span>
      </Button>
      <Button type="button" variant="exchange-secondary" aria-controls="chat" onClick={onChat}
        className="h-11 min-h-11 min-w-0 rounded-xl px-3 text-sm">
        <span className="inline-flex items-center gap-2"><MessageCircle className="h-4 w-4 shrink-0" aria-hidden="true" />{copy.chat}</span>
      </Button>
    </div>
  </nav>;
}

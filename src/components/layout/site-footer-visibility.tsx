"use client";

import type { ReactNode } from "react";
import { usePathname } from "@/i18n/navigation";
import { isFocusedTradeRoomPath } from "@/lib/focused-trade-room-path";

export function SiteFooterVisibility({ children }: { children: ReactNode }) {
  return isFocusedTradeRoomPath(usePathname()) ? null : children;
}

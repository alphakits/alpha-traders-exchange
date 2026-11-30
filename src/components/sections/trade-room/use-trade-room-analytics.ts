"use client";

import { useEffect, useRef } from "react";
import { createTradeRoomUxRecorder, sendTradeRoomUxEvent, type TradeRoomUxContext } from "@/lib/trade-room-analytics";

export function useTradeRoomAnalytics(context: TradeRoomUxContext | null, canonical: boolean) {
  const recorder = useRef<ReturnType<typeof createTradeRoomUxRecorder> | null>(null);
  const lifecycle = useRef({ generation: 0 });
  if (!recorder.current) recorder.current = createTradeRoomUxRecorder(sendTradeRoomUxEvent);
  const current = recorder.current;
  useEffect(() => {
    if (context) current.observe(context, canonical);
  }, [canonical, context, current]);
  useEffect(() => {
    const state = lifecycle.current;
    const generation = ++state.generation;
    const leave = (event: PageTransitionEvent) => { if (!event.persisted) current.leave(); };
    window.addEventListener("pagehide", leave);
    return () => {
      window.removeEventListener("pagehide", leave);
      // Strict Mode replays effects without leaving the room.
      queueMicrotask(() => { if (state.generation === generation) current.leave(); });
    };
  }, [current]);
  return current;
}

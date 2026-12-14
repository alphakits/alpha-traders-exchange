"use client";

import { useEffect, useState } from "react";

/** Tick only while a visible countdown is running; resuming uses wall-clock time. */
export function useTradeRoomClock(deadlineAt: string | null | undefined, cooldownUntil: string | null | undefined) {
  const [now, setNow] = useState(Date.now);

  useEffect(() => {
    const deadlines = [deadlineAt, cooldownUntil]
      .map(value => value ? Date.parse(value) : Number.NaN)
      .filter(Number.isFinite);
    const lastDeadline = deadlines.length ? Math.max(...deadlines) : 0;
    let timer: number | undefined;
    const clearTimer = () => {
      if (timer !== undefined) window.clearTimeout(timer);
      timer = undefined;
    };
    const update = () => {
      clearTimer();
      if (document.visibilityState === "hidden") return;
      const current = Date.now();
      setNow(current);
      if (lastDeadline > current) {
        timer = window.setTimeout(update, Math.min(1000, lastDeadline - current));
      }
    };
    update();
    document.addEventListener("visibilitychange", update);
    return () => {
      clearTimer();
      document.removeEventListener("visibilitychange", update);
    };
  }, [deadlineAt, cooldownUntil]);

  return now;
}

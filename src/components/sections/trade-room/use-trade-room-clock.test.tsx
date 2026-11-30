import { act, cleanup, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { useTradeRoomClock } from "./use-trade-room-clock";

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date("2026-11-25T12:00:00.000Z"));
  vi.spyOn(document, "visibilityState", "get").mockReturnValue("visible");
});
afterEach(() => { cleanup(); vi.useRealTimers(); vi.restoreAllMocks(); });

it.each([null, "invalid", "2026-11-25T11:59:59.000Z"])("does not keep expired or absent countdowns running: %s", deadline => {
  const { result } = renderHook(() => useTradeRoomClock(deadline, deadline));
  const initial = result.current;
  act(() => vi.advanceTimersByTime(10_000));
  expect(result.current).toBe(initial);
  expect(vi.getTimerCount()).toBe(0);
});

it("runs until the later deadline, then stops without keeping the room rendering", () => {
  const { result } = renderHook(() => useTradeRoomClock("2026-11-25T12:00:02.000Z", "2026-11-25T12:00:03.500Z"));
  act(() => vi.advanceTimersByTime(2_000));
  expect(result.current).toBe(Date.parse("2026-11-25T12:00:02.000Z"));
  act(() => vi.advanceTimersByTime(1_500));
  expect(result.current).toBe(Date.parse("2026-11-25T12:00:03.500Z"));
  expect(vi.getTimerCount()).toBe(0);
  act(() => vi.advanceTimersByTime(10_000));
  expect(result.current).toBe(Date.parse("2026-11-25T12:00:03.500Z"));
});

it("pauses hidden rooms and reconciles expired countdowns immediately on return", () => {
  const visibility = vi.spyOn(document, "visibilityState", "get");
  const { result } = renderHook(() => useTradeRoomClock(null, "2026-11-25T12:00:05.000Z"));
  const initial = result.current;
  act(() => { visibility.mockReturnValue("hidden"); document.dispatchEvent(new Event("visibilitychange")); });
  expect(vi.getTimerCount()).toBe(0);
  act(() => vi.advanceTimersByTime(10_000));
  expect(result.current).toBe(initial);
  act(() => { visibility.mockReturnValue("visible"); document.dispatchEvent(new Event("visibilitychange")); });
  expect(result.current).toBe(Date.now());
  expect(vi.getTimerCount()).toBe(0);
});

it("restarts after a fresh server deadline and removes timers on unmount", () => {
  const { result, rerender, unmount } = renderHook(({ deadline }) => useTradeRoomClock(null, deadline), { initialProps: { deadline: "2026-11-25T11:59:59.000Z" } });
  rerender({ deadline: "2026-11-25T12:00:05.000Z" });
  act(() => vi.advanceTimersByTime(1_000));
  expect(result.current).toBe(Date.now());
  expect(vi.getTimerCount()).toBe(1);
  unmount();
  expect(vi.getTimerCount()).toBe(0);
});

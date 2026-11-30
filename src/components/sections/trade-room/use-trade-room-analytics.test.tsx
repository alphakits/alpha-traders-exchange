import { act, cleanup, render } from "@testing-library/react";
import { StrictMode } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { PurchaseRequestStatus } from "@/types/alpha-exchange";

const mocks = vi.hoisted(() => ({ send: vi.fn() }));
vi.mock("@/lib/trade-room-analytics", async (importOriginal) => ({
  ...await importOriginal<typeof import("@/lib/trade-room-analytics")>(),
  sendTradeRoomUxEvent: mocks.send,
}));
import { useTradeRoomAnalytics } from "./use-trade-room-analytics";

function Room({ status = "accepted", canonical = true }: { status?: PurchaseRequestStatus; canonical?: boolean }) {
  useTradeRoomAnalytics({ role: "buyer", status, method: "bank", locale: "he", viewport: "compact" }, canonical);
  return null;
}
beforeEach(() => mocks.send.mockClear());
afterEach(async () => { cleanup(); await Promise.resolve(); });

it("does not mistake Strict Mode replay or background caching for abandonment", async () => {
  const { rerender, unmount } = render(<StrictMode><Room /></StrictMode>);
  await act(async () => { await Promise.resolve(); });
  expect(mocks.send.mock.calls.map(([event]) => event.event)).toEqual(["room_entry"]);
  act(() => window.dispatchEvent(Object.assign(new Event("pagehide"), { persisted: true })));
  rerender(<StrictMode><Room status="review_open" /></StrictMode>);
  await act(async () => { await Promise.resolve(); });
  expect(mocks.send.mock.calls.map(([event]) => event.event)).toEqual(["room_entry", "trade_completed"]);
  unmount();
  await act(async () => { await Promise.resolve(); });
  expect(mocks.send.mock.calls.map(([event]) => event.event)).not.toContain("trade_abandoned");
});

it("records a real active-room departure only once and ignores an unconfirmed cached room", async () => {
  const cached = render(<Room canonical={false} />);
  cached.unmount();
  await act(async () => { await Promise.resolve(); });
  expect(mocks.send).not.toHaveBeenCalled();
  const active = render(<Room />);
  act(() => window.dispatchEvent(Object.assign(new Event("pagehide"), { persisted: false })));
  active.unmount();
  await act(async () => { await Promise.resolve(); });
  expect(mocks.send.mock.calls.map(([event]) => event.event)).toEqual(["room_entry", "trade_abandoned"]);
});

import { describe, expect, it } from "vitest";
import { marketTickerTimeAfterResize, type MarketTickerLayout } from "./crypto-market-motion";

const layout: MarketTickerLayout = {
  width: 600,
  quotes: [{ left: 0, width: 194 }, { left: 200, width: 194 }, { left: 400, width: 194 }],
};
const duration = 600 / 32 * 1_000;
const grown: MarketTickerLayout = {
  width: 607,
  quotes: [{ left: 0, width: 201 }, { left: 207, width: 194 }, { left: 407, width: 194 }],
};

function resize(previous: MarketTickerLayout, next: MarketTickerLayout, currentTime: number, viewportWidth = 300) {
  return marketTickerTimeAfterResize({ previous, next, currentTime, viewportWidth,
    duration: previous.width / 32 * 1_000, nextDuration: next.width / 32 * 1_000 })!;
}

describe("market ticker continuity across resized quotes", () => {
  it.each([0, 7, 4_608])("keeps the visible coin in place after %i completed loops", (loops) => {
    // At 100px into a cycle, the second coin is fully visible at x=100px.
    // 4,608 cycles at this fixture's speed exercise a full day of elapsed time.
    const time = resize(layout, grown, loops * duration + 100 / 32 * 1_000);
    expect(grown.quotes[1].left - time * 32 / 1_000).toBeCloseTo(100, 8);
    expect(time).toBeGreaterThanOrEqual(0);
    expect(time).toBeLessThan(grown.width / 32 * 1_000);
  });

  it("preserves a visible coin in the duplicate group at the loop seam", () => {
    const time = resize(layout, grown, 7 * duration + 580 / 32 * 1_000);
    expect(grown.width + grown.quotes[0].left - time * 32 / 1_000).toBeCloseTo(20, 8);
  });

  it("preserves a box when an ultrawide group stays fixed but its internal offsets change", () => {
    const redistributed: MarketTickerLayout = {
      width: 600,
      quotes: [{ left: 3, width: 190 }, { left: 205, width: 196 }, { left: 410, width: 188 }],
    };
    const time = resize(layout, redistributed, 7 * duration + 100 / 32 * 1_000);
    expect(redistributed.quotes[1].left - time * 32 / 1_000).toBeCloseTo(100, 8);
  });

  it("uses an intersecting box when the viewport cannot show a whole box", () => {
    const time = resize(layout, grown, 7 * duration + 210 / 32 * 1_000, 30);
    expect(grown.quotes[1].left - time * 32 / 1_000).toBeCloseTo(-10, 8);
  });

  it("round-trips an expanding and shrinking off-screen price without accumulated drift", () => {
    const initial = 7 * duration + 100 / 32 * 1_000;
    const expanded = resize(layout, grown, initial);
    const restored = resize(grown, layout, expanded);
    expect(layout.quotes[1].left - restored * 32 / 1_000).toBeCloseTo(100, 8);
  });

  it("keeps the current pixel offset when there is no visible quote anchor", () => {
    const time = resize({ width: 600, quotes: [] }, { width: 607, quotes: [] }, 7 * duration + 100 / 32 * 1_000);
    expect(time * 32 / 1_000).toBeCloseTo(100, 8);
  });

  it.each([0, -1, Number.NaN, Number.POSITIVE_INFINITY])("rejects unusable geometry %s", (width) => {
    expect(marketTickerTimeAfterResize({ previous: layout, next: { width, quotes: [] }, currentTime: 123,
      duration, nextDuration: width / 32 * 1_000, viewportWidth: 300 })).toBeNull();
  });
});

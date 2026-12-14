export type MarketTickerLayout = {
  width: number;
  quotes: Array<{ left: number; width: number }>;
};

const wrap = (value: number, length: number) => ((value % length) + length) % length;

/** Preserve the visible coin when price widths or the viewport change mid-loop. */
export function marketTickerTimeAfterResize({
  previous, next, currentTime, duration, nextDuration, viewportWidth,
}: {
  previous: MarketTickerLayout;
  next: MarketTickerLayout;
  currentTime: number;
  duration: number;
  nextDuration: number;
  viewportWidth: number;
}): number | null {
  if (![previous.width, next.width, duration, nextDuration].every((value) => Number.isFinite(value) && value > 0)
    || !Number.isFinite(currentTime)) return null;

  // Completed loops must not multiply a small width change into a large jump.
  const distance = wrap(currentTime, duration) / duration * previous.width;
  let nextDistance = distance;
  const candidates = [0, 1].flatMap((copy) => previous.quotes.map((quote, index) => ({
    index, copy, left: quote.left + copy * previous.width - distance, width: quote.width,
  })));
  const anchor = candidates.find(({ left, width }) => left >= 0 && left + width <= viewportWidth)
    ?? candidates.find(({ left, width }) => left < viewportWidth && left + width > 0);

  if (anchor && next.quotes[anchor.index]) {
    // Keep an on-screen box in place even when an earlier, off-screen price grows.
    nextDistance = next.quotes[anchor.index].left + anchor.copy * next.width - anchor.left;
  }
  return wrap(nextDistance, next.width) / next.width * nextDuration;
}

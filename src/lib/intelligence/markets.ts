import { MARKET_ASSETS, parseMarketRestQuotes } from "../crypto-market-data";
import { Problem } from "./transport";
import type { Batch, Poller, Quote, Read, Signal, Stream } from "./types";

const minute = 60_000;
const day = 1440 * minute;
const pairs = MARKET_ASSETS.map(({ symbol }) => symbol as string);
const fastPairs = pairs.slice(0, 5);
const change = (a: number, b: number) => (b / a - 1) * 100;
const date = (timestamp: number) => new Date(timestamp).toISOString().slice(0, 10);
const start = () => date(Date.now() - 21 * day);

function check(value: unknown): asserts value {
  if (!value) throw new Error("Missing, stale or invalid market data");
}

function decimal(input: unknown, positive = true) {
  check(typeof input === "number" || (typeof input === "string" && /^[+-]?\d+(?:\.\d+)?$/.test(input)));
  const value = Number(input);
  check(Number.isFinite(value) && Math.abs(value) <= Number.MAX_SAFE_INTEGER && (!positive || value > 0));
  return value;
}

function fresh(input: unknown, maxAge = 2 * minute) {
  check(
    typeof input === "number" &&
      Number.isSafeInteger(input) &&
      input <= Date.now() + 5000 &&
      input >= Date.now() - maxAge,
  );
  return new Date(input).toISOString();
}

function observationDate(input: string, days = 14) {
  check(/^\d{4}-\d{2}-\d{2}$/.test(input) && date(Date.parse(input)) === input);
  check(input <= date(Date.now()) && input >= date(Date.now() - days * day));
  return input;
}

function measurement(
  quote: Quote,
  url: string,
  headline: string,
  detail: string,
  externalId: string,
  category: Signal["category"] = "price",
): Signal {
  return {
    source: quote.source,
    url,
    category,
    kind: "measurement",
    headline,
    detail,
    externalId,
    assets: [quote.symbol.replace(/-PERP$/, "")],
    // A reference date is not a publication timestamp.
    publishedAt: quote.at.length === 10 ? null : quote.at,
  };
}

type Point = { time: number; price: number };
type PriceBatch = Batch & { advance?: (undo?: Array<() => void>) => void };
function trackPrices() {
  const history = new Map<string, Point[]>();
  const comparisons = new Map<string, Point>();
  return (quote: Quote, url: string, windowMs = minute, threshold = 0.35): PriceBatch => {
    const { symbol, price } = quote;
    const time = Date.parse(quote.at);
    const previous = history.get(symbol) ?? [];
    if (previous.length && previous[previous.length - 1].time >= time) return {};
    const samples = previous.filter((p) => p.time >= time - windowMs).slice(-90);
    const sample = { price, time };
    samples.push(sample);
    if (samples.length >= 3) {
      const mean = samples.reduce((sum, p) => sum + p.price, 0) / samples.length;
      const variance = samples.reduce((sum, p) => sum + (p.price - mean) ** 2, 0) / samples.length;
      quote.volatilityPct = (Math.sqrt(variance) / mean) * 100;
    }
    const last = comparisons.get(symbol);
    const baseline = last && last.time >= samples[0].time ? last : samples[0];
    const pct = change(baseline.price, price);
    const signals: Signal[] = [];
    if (Math.abs(pct) + 1e-10 >= threshold) {
      signals.push(
        measurement(
          quote,
          url,
          `${symbol}/${quote.currency} price ${pct > 0 ? "up" : "down"} ${Math.abs(pct).toFixed(2)}% in ${Math.round((time - baseline.time) / 1000)}s`,
          `Price moved from ${baseline.price} to ${price} ${quote.currency} on this source.`,
          `price:${symbol}:${time}`,
        ),
      );
    }
    return {
      quotes: [quote], signals,
      advance(undo) {
        history.set(symbol, samples);
        if (signals.length) comparisons.set(symbol, sample);
        // REST and WebSocket observations share one history. A newer stream
        // sample or threshold may already exist when a REST write rolls back.
        undo?.push(() => {
          const current = history.get(symbol)!;
          history.set(symbol, current === samples ? previous : current.filter(p => p !== sample));
          if (comparisons.get(symbol) === sample) {
            if (last) comparisons.set(symbol, last);
            else comparisons.delete(symbol);
          }
        });
      },
    };
  };
}

function spotState() {
  const track = trackPrices();
  // Reuse only fresh, provider-reported 24h changes when the WS frame lacks one.
  const changes = new Map<string, { time: number; changePct: number }>();
  const volumes = new Map<string, { end: number; value: number }[]>();
  return (pair: string, price: number, time: number, changePct?: number, candle?: { end: number; value: number }): PriceBatch & { onSaved?: () => void } => {
    const symbol = pair.slice(0, -4);
    const url = `https://www.binance.com/en/trade/${symbol}_USDT`;
    const quote: Quote = { symbol, price, at: fresh(time), currency: "USDT", source: "Binance spot" };
    if (changePct !== undefined) {
      quote.changePct = changePct;
      return {
        ...track(quote, url),
        onSaved() {
          if ((changes.get(symbol)?.time ?? 0) < time) changes.set(symbol, { time, changePct });
        },
      };
    }
    const last = changes.get(symbol);
    if (last && time >= last.time && time - last.time < 2 * minute) quote.changePct = last.changePct;
    const { advance, ...batch } = track(quote, url);
    advance?.();
    if (candle) {
      const prior = volumes.get(symbol) ?? [];
      if (prior.length && prior[prior.length - 1].end >= candle.end) return batch;
      const contiguous = prior.filter((v) => v.end >= candle.end - 5 * minute);
      if (contiguous.length === 5) {
        const mean = contiguous.reduce((sum, v) => sum + v.value, 0) / 5;
        if (mean > 0 && candle.value >= 3 * mean) {
          (batch.signals ??= []).push(
            measurement(
              quote,
              url,
              `${symbol}/USDT quote volume ${(candle.value / mean).toFixed(1)}× recent average`,
              `One closed minute traded ${Math.round(candle.value)} USDT versus a preceding five-minute mean of ${Math.round(mean)} USDT per minute.`,
              `volume:${symbol}:${candle.end}`,
            ),
          );
        }
      }
      volumes.set(symbol, [...contiguous, candle]);
    }
    return batch;
  };
}

// A single worker owns both transports. Replayed REST snapshots cannot rewind a stream.
const spot = spotState();

function binance(): Poller {
  return {
    name: "Binance snapshots",
    intervalSec: 25,
    async poll(read) {
      const raw = await read(
        "https://data-api.binance.vision/api/v3/ticker/24hr?symbols=" + encodeURIComponent(JSON.stringify(pairs)),
      );
      const data = parseMarketRestQuotes(JSON.parse(raw));
      check(data.length === pairs.length);
      const batches = data.map((q) => spot(q.symbol, q.price, q.updatedAt, q.changePercent));
      return {
        quotes: batches.flatMap((b) => b.quotes ?? []), signals: batches.flatMap((b) => b.signals ?? []),
        onSaving() {
          const undo: Array<() => void> = [];
          for (const batch of batches) batch.advance?.(undo);
          return () => { for (const restore of undo) restore(); };
        },
        onSaved() { for (const batch of batches) batch.onSaved?.(); },
      };
    },
  };
}

function binanceStream(): Stream {
  return {
    name: "Binance spot stream",
    url:
      "wss://data-stream.binance.vision/stream?streams=" +
      fastPairs.map((pair) => pair.toLowerCase() + "@kline_1m").join("/"),
    parse(raw) {
      const { stream, data: d } = JSON.parse(raw);
      const k = d?.k;
      check(d?.e === "kline" && fastPairs.includes(d.s) && stream === d.s.toLowerCase() + "@kline_1m");
      check(
        k?.s === d.s && k.i === "1m" && typeof k.x === "boolean" && k.t % minute === 0 && k.T === k.t + minute - 1,
      );
      check(d.E >= k.t && d.E <= k.T + minute && (!k.x || k.T <= d.E));
      return spot(d.s, decimal(k.c), d.E, undefined, k.x ? { end: k.T, value: decimal(k.q) } : undefined);
    },
  };
}

function stablecoin(symbol: string): Poller {
  const url = `https://api.kraken.com/0/public/Trades?pair=${symbol}USD&count=1`;
  let level = 0,
    last = 0;
  return {
    name: "Kraken " + symbol,
    intervalSec: 20,
    async poll(read) {
      const data = JSON.parse(await read(url));
      const trade = data.result?.[symbol === "USDT" ? "USDTZUSD" : "USDCUSD"]?.[0];
      check(data.error?.length === 0 && Array.isArray(trade));
      const time = Math.trunc(decimal(trade[2]) * 1000);
      const q: Quote = {
        source: "Kraken",
        symbol,
        price: decimal(trade[0]),
        at: fresh(time, 10 * minute),
        currency: "USD",
      };
      if (time <= last) return {};
      let committedLevel = level;
      const pct = (q.price - 1) * 100;
      const magnitude = Math.abs(pct);
      const band = magnitude + 1e-10 >= 2 ? 3 : magnitude + 1e-10 >= 0.5 ? 2 : magnitude + 1e-10 >= 0.2 ? 1 : 0;
      const next = Math.sign(pct) * band;
      const signals: Signal[] = [];
      if (next && (next * level <= 0 || band > Math.abs(level))) {
        signals.push(
          measurement(
            q,
            url,
            `${symbol}/USD peg deviation ${pct.toFixed(3)}%`,
            `Last Kraken trade was ${q.price} USD. A single venue cannot establish a market-wide depeg.`,
            `peg:${symbol}:${time}`,
            "stablecoin",
          ),
        );
        committedLevel = next;
      } else if (level && magnitude <= 0.1 + 1e-10) {
        signals.push(
          measurement(
            q,
            url,
            `${symbol}/USD returned within 0.1% of peg`,
            `Last Kraken trade was ${q.price} USD.`,
            `recovery:${symbol}:${time}`,
            "stablecoin",
          ),
        );
        committedLevel = 0;
      }
      // A rejected write must not consume this observation or its threshold.
      return { quotes: [q], signals, onSaved() { last = time; level = committedLevel; } };
    },
  };
}

function perpetual(asset: string): Poller {
  const pair = asset + "USDT";
  const url = "https://api.bybit.com/v5/market/tickers?category=linear&symbol=" + pair;
  let points: { time: number; oi: number }[] = [],
    funding = 0;
  return {
    name: "Bybit " + asset + " perpetual",
    intervalSec: 55,
    async poll(read) {
      const data = JSON.parse(await read(url));
      const t = data.result?.list?.[0];
      check(data.retCode === 0 && data.result?.category === "linear" && t?.symbol === pair);
      const oi = decimal(t.openInterest);
      const rate = decimal(t.fundingRate, false) * 100;
      const q: Quote = {
        symbol: asset + "-PERP",
        currency: "USDT",
        price: decimal(t.lastPrice),
        at: fresh(data.time),
        source: "Bybit",
        fundingPct: rate,
        openInterest: oi,
        changePct: decimal(t.price24hPcnt, false) * 100,
      };
      const signals: Signal[] = [];
      if (points.length && data.time <= points[points.length - 1].time) return {};
      let nextPoints = points.filter((p) => p.time >= data.time - 5 * minute).slice(-10);
      let nextFunding = funding;
      if (nextPoints.length) {
        const pct = change(nextPoints[0].oi, oi);
        if (Math.abs(pct) >= 1) {
          signals.push(
            measurement(
              q,
              url,
              `${asset} perpetual open interest ${pct > 0 ? "up" : "down"} ${Math.abs(pct).toFixed(2)}% in ${Math.round((data.time - nextPoints[0].time) / 1000)}s`,
              `Open interest on the linear perpetual changed from ${nextPoints[0].oi} to ${oi} ${asset}.`,
              `oi:${pair}:${data.time}`,
              "derivatives",
            ),
          );
          nextPoints = [];
        }
      }
      nextPoints.push({ time: data.time, oi });
      if (Math.abs(rate) >= 0.03 && Math.abs(rate - funding) >= 0.01) {
        signals.push(
          measurement(
            q,
            url,
            `${asset} perpetual funding rate ${rate > 0 ? "+" : ""}${rate.toFixed(4)}%`,
            "Indicative rate per Bybit funding interval. This is not a settled payment.",
            `funding:${pair}:${t.nextFundingTime}:${rate}`,
            "derivatives",
          ),
        );
        nextFunding = rate;
      } else if (Math.abs(rate) < 0.02) nextFunding = 0;
      return { quotes: [q], signals, onSaved() { points = nextPoints; funding = nextFunding; } };
    },
  };
}

// Bybit publishes p and v as decimal strings. Keep significant digits through
// multiplication and normalize trailing zeros for stable replay identities.
function bybitDecimal(raw: unknown) {
  check(typeof raw === "string" && /^\d{1,16}(?:\.\d{1,18})?$/.test(raw));
  const [whole, fraction = ""] = raw.split(".");
  const tail = fraction.replace(/0+$/, "");
  const units = BigInt(whole + tail);
  check(units > 0 && units <= BigInt(Number.MAX_SAFE_INTEGER) * BigInt("1" + "0".repeat(tail.length)));
  const text = BigInt(whole).toString() + (tail ? "." + tail : "");
  return { units, scale: tail.length, text };
}

function liquidations(): Stream {
  return {
    name: "Bybit liquidations",
    url: "wss://stream.bybit.com/v5/public/linear",
    subscribe: [JSON.stringify({ op: "subscribe", args: pairs.map((p) => "allLiquidation." + p) })],
    ping: JSON.stringify({ op: "ping" }),
    parse(raw) {
      const data = JSON.parse(raw);
      if (data.op) {
        check(data.success === true && ["ping", "subscribe"].includes(data.op));
        // The socket sends one subscribe request containing all pairs.
        return data.op === "subscribe" ? { ack: 1 } : {};
      }
      check(Array.isArray(data.data) && data.data.length <= 2000);
      const signals: Signal[] = [];
      // A frame can include two real positions with identical size, side and millisecond.
      // Keep their multiplicity on replay without depending on order of unrelated trades.
      const occurrences = new Map<string, number>();
      for (const l of data.data) {
        check(pairs.includes(l.s) && data.topic === "allLiquidation." + l.s && ["Buy", "Sell"].includes(l.S));
        const symbol = l.s.slice(0, -4);
        const price = bybitDecimal(l.p);
        const volume = bybitDecimal(l.v);
        const at = fresh(l.T);
        const product = price.units * volume.units;
        const scale = price.scale + volume.scale;
        const divisor = BigInt("1" + "0".repeat(scale));
        if (product < BigInt(1_000_000) * divisor) continue;
        check(product <= BigInt(Number.MAX_SAFE_INTEGER) * divisor);
        const whole = product / divisor;
        const fraction = (product % divisor).toString().padStart(scale, "0").replace(/0+$/, "");
        const amount = whole.toLocaleString("en-US") + (fraction ? "." + fraction : "");
        let notionalUsdt = Number(`${product}e-${scale}`);
        // A decimal just below an integer can round up in IEEE-754. Preserve
        // its true threshold band and keep the exact product in the headline.
        if (Math.trunc(notionalUsdt) > Number(whole)) notionalUsdt -= notionalUsdt * Number.EPSILON;
        const liquidationSide = l.S === "Buy" ? "long" : "short";
        const q = { symbol, price: Number(price.text), currency: "USDT", at, source: "Bybit" };
        const key = `liquidation:${symbol}:${l.T}:${l.S}:${price.text}:${volume.text}`;
        const occurrence = (occurrences.get(key) ?? 0) + 1;
        occurrences.set(key, occurrence);
        signals.push({
          ...measurement(
            q,
            `https://www.bybit.com/trade/usdt/${l.s}`,
            `${symbol} ${liquidationSide} liquidation, ${amount} USDT at bankruptcy price`,
            `${volume.text} ${symbol} × ${price.text} USDT. This estimates position value. Realized loss is unknown.`,
            `${key}:${occurrence}`,
            "liquidation",
          ),
          notionalUsdt,
          liquidationSide,
        });
      }
      return { signals };
    },
  };
}

function gold(): Poller {
  const url = "https://api.gold-api.com/price/XAU";
  const track = trackPrices();
  return {
    name: "Gold API",
    intervalSec: 90,
    async poll(read) {
      const data = JSON.parse(await read(url));
      check(
        data.symbol === "XAU" &&
          data.currency === "USD" &&
          typeof data.updatedAt === "string" &&
          data.updatedAt.endsWith("Z"),
      );
      const quote = {
        symbol: "XAU",
        price: decimal(data.price),
        currency: "USD",
        source: "Gold API",
        at: fresh(Date.parse(data.updatedAt), 4 * day),
      };
      const { advance, ...batch } = track(quote, url, 5 * minute, 0.2);
      return { ...batch, onSaved: advance };
    },
  };
}

function sentiment(): Poller {
  return {
    name: "Alternative.me",
    intervalSec: 3600,
    async poll(read) {
      const data = JSON.parse(await read("https://api.alternative.me/fng/?limit=1"));
      const item = data.data?.[0];
      check(data.name === "Fear and Greed Index" && data.metadata?.error === null && item);
      const price = decimal(item.value, false);
      check(Number.isInteger(price) && price >= 0 && price <= 100);
      return {
        quotes: [
          {
            symbol: "Fear & Greed",
            price,
            currency: "pts",
            source: "Alternative.me",
            at: fresh(decimal(item.timestamp) * 1000, 3 * day),
          },
        ],
      };
    },
  };
}

// Daily reference series only. Keep the provider's date and never invent a close time.
function dailyMonitor() {
  const seen = new Map<string, string>();
  return (quotes: Quote[], url: string) => {
    const signals: Signal[] = [];
    for (const q of quotes) {
      const prev = seen.get(q.symbol);
      if (prev && prev >= q.at) continue;
      const pct = q.changePct;
      if (prev && pct !== undefined && Math.abs(pct) >= 0.4) {
        signals.push(
          measurement(
            q,
            url,
            `${q.symbol} daily reference ${pct > 0 ? "up" : "down"} ${Math.abs(pct).toFixed(2)}% on ${q.at}`,
            `The ${q.at} observation was ${q.price} ${q.currency}. Comparison uses the preceding available observation, with publication lag possible.`,
            `daily:${q.symbol}:${q.at}`,
          ),
        );
      }
    }
    return {
      quotes, signals,
      onSaved() {
        for (const q of quotes) if ((seen.get(q.symbol) ?? "") < q.at) seen.set(q.symbol, q.at);
      },
    };
  };
}

type FredSeries = "SP500" | "NASDAQCOM" | "DCOILWTICO";

async function fredObservations(series: FredSeries, read: Read) {
  const key = process.env.INTELLIGENCE_FRED_API_KEY?.trim();
  if (!key) {
    const csv = await read(`https://fred.stlouisfed.org/graph/fredgraph.csv?id=${series}&cosd=${start()}`);
    const [header, ...lines] = csv.trim().split(/\r?\n/);
    check(header === "observation_date," + series);
    return lines.map(line => line.split(",")).filter(([, n]) => n !== "" && n !== ".").slice(-2);
  }

  // This provider requires its key in the query. Use only a fixed destination,
  // never publish the request URL, and never retry a denied request via CSV.
  if (!/^[a-z0-9]{32}$/.test(key)) throw new Error("Invalid FRED API key");
  const query = new URLSearchParams({
    series_id: series, api_key: key, file_type: "json", observation_start: start(),
    limit: "10", sort_order: "desc", units: "lin", output_type: "1",
  });
  try {
    const body = await read("https://api.stlouisfed.org/fred/series/observations?" + query);
    check(body.length <= 32768);
    const data = JSON.parse(body);
    check(data?.units === "lin" && data.output_type === 1 && data.file_type === "json" &&
      data.order_by === "observation_date" && data.sort_order === "desc" && data.offset === 0 &&
      data.limit === 10 && Array.isArray(data.observations) && data.observations.length <= 10);
    const rows: string[][] = [];
    let prior = "";
    for (const row of data.observations) {
      check(typeof row?.date === "string" && typeof row.value === "string");
      const at = observationDate(row.date, 21);
      check(!prior || at < prior);
      prior = at;
      if (row.value === ".") continue; // Missing observation, e.g. a holiday.
      decimal(row.value);
      rows.push([at, row.value]);
    }
    return rows.slice(0, 2).reverse();
  } catch (error) {
    // Network and JSON errors can include the URL or an echoed credential.
    // Preserve only fixed scheduler labels and the original retry deadline.
    if (error instanceof Problem && /^(?:HTTP \d{3}|Provider cooldown|Provider queue busy|Daily limit|Worker lease unavailable|Response too large|Request rejected)$/.test(error.label)) {
      throw new Problem(error.label, error.delay);
    }
    throw new Error("FRED observations unavailable");
  }
}

function fred(series: FredSeries, symbol: string, currency: string): Poller {
  const monitor = dailyMonitor();
  return {
    name: "FRED " + symbol,
    intervalSec: 3600,
    async poll(read) {
      const observations = await fredObservations(series, read);
      check(observations.length === 2 && observations[0][0] < observations[1][0]);
      const price = decimal(observations[1][1]);
      return monitor(
        [
          {
            symbol,
            currency,
            source: "FRED daily",
            price,
            at: observationDate(observations[1][0]),
            changePct: change(decimal(observations[0][1]), price),
          },
        ],
        "https://fred.stlouisfed.org/series/" + series,
      );
    },
  };
}

function fx(): Poller {
  const monitor = dailyMonitor();
  const currencies = ["EUR", "GBP", "SEK", "JPY", "CAD", "CHF", "CNY", "ILS", "RON", "AUD"];
  // A geometric proxy from rounded ECB daily fixes, distinct from a licensed ICE DXY tick.
  function basket(rates: Record<string, number>) {
    return (
      50.14348112 *
      rates.EUR ** 0.576 *
      rates.JPY ** 0.136 *
      rates.GBP ** 0.119 *
      rates.CAD ** 0.091 *
      rates.SEK ** 0.042 *
      rates.CHF ** 0.036
    );
  }
  return {
    name: "Frankfurter FX",
    intervalSec: 3600,
    async poll(read) {
      const url = `https://api.frankfurter.dev/v1/${start()}..?base=USD&symbols=${currencies.join(",")}`;
      const data = JSON.parse(await read(url));
      check(data.amount === 1 && data.base === "USD" && data.rates);
      const dates = Object.keys(data.rates).sort().slice(-2);
      check(dates.length === 2);
      const at = observationDate(dates[1], 7);
      const [before, current] = dates.map((date) => data.rates[date]);
      const source = "Frankfurter daily";
      const quotes = currencies.map((currency) => ({
        symbol: "USD/" + currency,
        price: decimal(current[currency]),
        currency,
        at,
        source,
        changePct: change(decimal(before[currency]), decimal(current[currency])),
      }));
      quotes.push({
        symbol: "DXY proxy",
        price: basket(current),
        currency: "pts",
        at,
        source,
        changePct: change(basket(before), basket(current)),
      });
      return monitor(quotes, url);
    },
  };
}

export function marketPollers(): Poller[] {
  return [
    binance(),
    stablecoin("USDT"),
    stablecoin("USDC"),
    ...["BTC", "ETH", "SOL"].map(perpetual),
    gold(),
    sentiment(),
    fred("SP500", "S&P 500", "pts"),
    fred("NASDAQCOM", "Nasdaq", "pts"),
    fred("DCOILWTICO", "WTI", "USD"),
    fx(),
  ];
}

export function marketStreams(): Stream[] {
  return [binanceStream(), liquidations()];
}

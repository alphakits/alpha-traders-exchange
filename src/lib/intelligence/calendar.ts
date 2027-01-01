import { createHash } from "node:crypto";
import { officialText, parseOfficialResult } from "../economic-news/official-sources";
import type { Poller, Read, Scheduled, Signal } from "./types";

const day = 86_400_000;
const eastern = "America/New_York";
const months = "Jan Feb Mar Apr May Jun Jul Aug Sep Oct Nov Dec".split(" ");
const zones = new Map<string, Intl.DateTimeFormat>();
function localStamp(ms: number, zone: string) {
  let fmt = zones.get(zone);
  if (!fmt) {
    fmt = new Intl.DateTimeFormat("sv-SE", { timeZone: zone, dateStyle: "short", timeStyle: "medium", hourCycle: "h23" });
    zones.set(zone, fmt);
  }
  return fmt.format(ms).replace(" ", "T");
}

// Resolve civil schedules in the publisher's zone, independent of host timezone.
// Skip nonexistent or ambiguous wall times at daylight-saving boundaries.
function instant(date: string, time: string, zone: string): string | undefined {
  const local = date + "T" + time;
  const asUtc = Date.parse(local + "Z");
  if (!Number.isFinite(asUtc)) return;
  const ms = asUtc * 2 - Date.parse(localStamp(asUtc, zone) + "Z");
  if (localStamp(ms, zone) !== local || localStamp(ms + 3600000, zone) === local || localStamp(ms - 3600000, zone) === local) return;
  return new Date(ms).toISOString();
}

function dateOf(year: number, month: number, date: number) {
  return [year, month, date].map(x => String(x).padStart(2, "0")).join("-");
}

function schedule(source: string, country: string, url: string, title: string, at: string, major: boolean): Scheduled {
  const id = createHash("sha256").update(JSON.stringify([source, title, at])).digest("hex");
  return { id, source, country, url, title: title.slice(0, 256), at, major };
}

function snapshot(rows: Scheduled[], horizonDays = 35) {
  const now = Date.now();
  const recent = rows.filter(r => Date.parse(r.at) >= now - 7 * day && Date.parse(r.at) < now + horizonDays * day);
  if (!recent.length) throw new Error("Missing or stale calendar");
  return Array.from(new Map(recent.map(row => [row.id, row])).values());
}

const bls = "BLS calendar";
const bea = "BEA calendar";
const ons = "UK ONS calendar";
const fed = "Federal Reserve calendar";
const ecb = "ECB calendar";
const boj = "Bank of Japan calendar";
const ecbUrl = "https://www.ecb.europa.eu/press/calendars/weekly/html/index.en.html";
const bojUrl = "https://www.boj.or.jp/en/about/calendar/index.htm";
const icsUrls = {
  [bls]: "https://www.bls.gov/schedule/news_release/bls.ics",
  [bea]: "https://www.bea.gov/news/schedule/ics/online-calendar-subscription.ics",
  [ons]: "https://www.ons.gov.uk/calendar/releasecalendar",
};
const releaseNames: Record<string, [string, string, string]> = {
  "Consumer Price Index": ["cpi", "cpi-mom", "Consumer Price Index (MoM)"],
  "Producer Price Index": ["ppi", "ppi-mom", "Producer Price Index (MoM)"],
  "Employment Situation": ["empsit", "nfp", "Employment Situation (nonfarm payrolls)"],
};

function ical(source: keyof typeof icsUrls, input: string) {
  const body = input.replace(/\r?\n[ \t]/g, "").replace(/\r/g, "");
  const events = body.split(/^BEGIN:VEVENT\n/m).slice(1);
  if (!events.length || !body.trimEnd().endsWith("END:VCALENDAR")) throw new Error("Invalid iCalendar document");
  const rows: Scheduled[] = [];
  for (const raw of events) {
    const event = raw.split(/^END:VEVENT$/m);
    if (event.length < 2) throw new Error("Incomplete calendar event");
    const block = event[0];
    const status = /^STATUS:(.*)$/im.exec(block)?.[1];
    if (status && !/^confirmed$/i.test(status)) continue;
    const start = /^DTSTART(;TZID=US-Eastern|;VALUE=DATE-TIME)?:(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})(Z?)$/m.exec(block);
    if (!start || (!start[8] && start[1] !== ";TZID=US-Eastern")) continue;
    const [, , year, month, date, h, m, s, utc] = start;
    const at = instant(year + "-" + month + "-" + date, h + ":" + m + ":" + s, utc ? "UTC" : eastern);
    const name = /^SUMMARY:(.+)$/m.exec(block)?.[1].trim().replace(/\\([,;\\])/g, "$1");
    if (!at || !name) continue;
    const title = source === bls && Object.hasOwn(releaseNames, name) ? releaseNames[name][2] : name;
    if (source === ons && (!/inflation|GDP|labour|wages|employment|retail|trade|finances|output|productivity|earnings|production|growth|prices/i.test(title) || /time series/i.test(title))) continue;
    const major = /Consumer Price|Producer Price|Employment Situation \(|Employment Cost Index|Job Openings and Labor|GDP|Gross Domestic Product|Personal Income and Outlays|labour market overview|retail sales|price inflation/i.test(title);
    const release = /^UID:(\/releases\/[a-z\d_-]+)$/im.exec(block);
    const url = source === ons && release ? "https://www.ons.gov.uk" + release[1] : icsUrls[source];
    rows.push(schedule(source, source === ons ? "GB" : "US", url, title, at, major));
  }
  return snapshot(rows);
}

function fedEvents(input: string) {
  const rows: Scheduled[] = [];
  const { events } = JSON.parse(input.replace(/^\uFEFF/, ""));
  if (!Array.isArray(events)) throw new Error("Invalid Fed calendar");
  for (const row of events) {
    if (!row?.title || !/^\d{4}-\d{2}$/.test(row.month) || !/^\d{1,2}$/.test(row.days)) continue;
    const t = /^(1[0-2]|[1-9]):(\d{2}) ([ap])\.m\.$/i.exec(row.time);
    if (!t) continue;
    const h = Number(t[1]) % 12 + (t[3].toLowerCase() === "p" ? 12 : 0);
    const at = instant(row.month + "-" + String(row.days).padStart(2, "0"), String(h).padStart(2, "0") + ":" + t[2] + ":00", eastern);
    if (!at) continue;
    const title = [row.title, row.description].filter(Boolean).map(s => officialText(officialText(s))).join(" — ");
    const url = /^https:\/\/www\.federalreserve\.gov\//.test(row.link) ? row.link : "https://www.federalreserve.gov/newsevents/calendar.htm";
    rows.push(schedule(fed, "US", url, title, at, row.type !== "Stat"));
  }
  return snapshot(rows);
}

function ecbEvents(html: string) {
  const rows: Scheduled[] = [];
  for (const item of html.matchAll(/<dt>\w+, (\d{1,2}) (\w+) (\d{4})<\/dt>\s*<dd>([^]*?)<\/dd>/gi)) {
    const title = officialText(/<strong>Event:<\/strong>([^]*?)<br/i.exec(item[4])?.[1] || "");
    const time = /<strong>Time:<\/strong>\s*(\d{2}:\d{2})(?: CES?T)?\s*<br/i.exec(item[4]);
    if (!title || !time) continue;
    const date = dateOf(+item[3], months.indexOf(item[2].slice(0, 3)) + 1, +item[1]);
    const at = instant(date, time[1] + ":00", "Europe/Berlin");
    if (at) rows.push(schedule(ecb, "Euro area", ecbUrl, title, at, !/Dataset:/i.test(title) || /HICP/i.test(title)));
  }
  return snapshot(rows);
}

const rba = "RBA calendar";
const rbaUrl = "https://www.rba.gov.au/schedules-events/calendar/";
function rbaEvents(html: string) {
  const rows: Scheduled[] = [];
  for (const article of html.matchAll(/<article\b([^>]*)>([^]*?)<\/article>/gi)) {
    const title = officialText(/<h4 [^>]*itemprop="headline"[^>]*>([^]*?)<\/h4>/i.exec(article[2])?.[1] || "").replaceAll("\u0092", "’");
    const stamp = /<time [^>]*datetime="(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2})?[+-]\d{2}:\d{2})"/i.exec(article[2])?.[1];
    if (!title || !stamp || !Number.isFinite(Date.parse(stamp))) continue;
    const id = /\bid="([a-z0-9-]+)"/i.exec(article[1])?.[1];
    const major = /speech|monetary policy|conference|interview|cash rate/i.test(title + " " + article[1]);
    rows.push(schedule(rba, "AU", id ? rbaUrl + "#" + id : rbaUrl, title.slice(0, 230) + " · Source: RBA " + stamp.slice(0, 4), new Date(stamp).toISOString(), major));
  }
  // The RBA can go more than five weeks without a timed release over the summer break.
  return snapshot(rows, 42);
}

function bojEvents(html: string) {
  const marker = /last update: (\w+) \d+, (\d{4})/i.exec(html);
  const table = /<caption[^>]*>Table : Release Schedule<\/caption>([^]*?)<\/table>/i.exec(html)?.[1];
  if (!marker || !table) throw new Error("Missing BOJ calendar");
  let year = +marker[2], month = months.indexOf(marker[1].slice(0, 3)) + 1, date = 0;
  const rows: Scheduled[] = [];
  for (const row of table.matchAll(/<tr>([^]*?)<\/tr>/gi)) {
    const [label, time, title] = Array.from(row[1].matchAll(/<td[^>]*>([^]*?)<\/td>/gi), cell => officialText(cell[1]));
    if (label) {
      const match = /^(?:([A-Za-z]+)\.? )?(\d{1,2})$/.exec(label);
      if (!match) throw new Error("Invalid BOJ calendar date");
      if (match[1]) {
        const next = months.indexOf(match[1].slice(0, 3)) + 1;
        if (month === 12 && next === 1) year++;
        month = next;
      }
      date = +match[2];
    }
    if (!title || !/^\d{1,2}:\d{2}$/.test(time)) continue;
    const at = instant(dateOf(year, month, date), time.padStart(5, "0") + ":00", "Asia/Tokyo");
    if (at) rows.push(schedule(boj, "JP", bojUrl, title, at, /speech|monetary policy|tankan|prices?|opinions/i.test(title)));
  }
  return snapshot(rows);
}

// BLS's ICS identifies the release time, not the result or reference month.
// Only accept a result when the original document's embargo header and series
// match the scheduled event. The existing News parser checks both.
async function blsResult(record: Scheduled, read: Read): Promise<Signal | undefined> {
  const match = Object.values(releaseNames).find(([, , title]) => title === record.title);
  if (!match) return;
  const [path, series] = match;
  const url = "https://www.bls.gov/news.release/" + path + ".nr0.htm";
  const html = await read(url);
  const text = officialText(html);
  const heading = /\b(?:CONSUMER PRICE INDEX|PRODUCER PRICE INDEXES|(?:THE )?EMPLOYMENT SITUATION) -+ ([A-Z]+) (20\d\d)\b/i.exec(text);
  if (!heading) return;
  const reference = heading[1][0].toUpperCase() + heading[1].slice(1).toLowerCase() + " " + heading[2];
  const result = parseOfficialResult({
    id: "official-bls-" + series + "-" + record.at.slice(0, 10).replaceAll("-", ""),
    agency: "bls", title: record.title, titleAr: "", timing: "exact", kind: "release", sourceUrl: url,
    scheduledAt: record.at, reference, actual: null, previous: null, revised: null, publishedAt: null,
  }, { html, text, url, sha256: createHash("sha256").update(html).digest("hex") }, Date.now())?.event;
  if (!result?.actual || !result.publishedAt || /NaN|Infinity/.test(result.actual)) return;
  record.url = url;
  record.actual = result.actual;
  if (result.revised) record.previous = result.revised + (series === "nfp" ? " (revised)" : "");
  else if (result.previous) record.previous = result.previous;
  return {
    headline: heading[0], detail: record.title + " for " + reference + " was " + result.actual + ".",
    url, source: bls, category: "macro", kind: "official", publishedAt: result.publishedAt,
    externalId: record.id + "-" + result.actual,
  };
}

function blsPoller(consensus: () => Scheduled[]): Poller {
  const results = new Map<string, { event: Scheduled; signal: Signal; checked: number }>();
  const poller: Poller = {
    name: bls,
    intervalSec: 600,
    async poll(read) {
      const now = Date.now();
      const calendar = ical(bls, await read(icsUrls[bls]));
      const signals: Signal[] = [];
      for (const [id, row] of results) if (now - row.checked > 6 * 3600000) results.delete(id);
      // One current document per series. Never attach a newer release to an earlier month.
      for (const [, , title] of Object.values(releaseNames)) {
        const event = calendar.filter(row => row.title === title && Date.parse(row.at) <= now)
          .sort((a, b) => b.at.localeCompare(a.at))[0];
        if (!event) continue;
        const cached = results.get(event.id);
        if (cached) {
          Object.assign(event, cached.event);
          signals.push(cached.signal);
        } else {
          const signal = await blsResult(event, read);
          if (signal) {
            results.set(event.id, { event: { ...event }, signal, checked: now });
            signals.push(signal);
          }
        }
      }
      enrichBls(calendar, consensus());
      poller.inReleaseWindow = calendar.some(row => row.major && Math.abs(Date.parse(row.at) - now) < 45 * 60000);
      poller.intervalSec = poller.inReleaseWindow ? 60 : 600;
      return { calendar, signals };
    },
  };
  return poller;
}

const tradingEconomics = "Trading Economics";
function value(raw: unknown) {
  const text = typeof raw === "string" || typeof raw === "number" ? String(raw).trim() : "";
  return !text || /^(?:na|n\/a|null|--|nan|infinity)$/i.test(text) ? undefined : text.slice(0, 60);
}

// Existing platform data licence gates plus explicit, separate worker opt-in.
// The API accepts the raw key in Authorization. Never put it in a query or link.
function licensedCalendar(update: (events: Scheduled[]) => void): Poller[] {
  const env = process.env;
  const key = env.TRADING_ECONOMICS_API_KEY?.trim();
  if (!key || env.INTELLIGENCE_LICENSED_CALENDAR !== "true" || env.ECONOMIC_NEWS_DATA_LICENSE_CONFIRMED !== "true"
    || env.ECONOMIC_NEWS_WHITE_LABEL_CONFIRMED !== "true" || env.ECONOMIC_NEWS_PROVIDER !== "trading-economics") return [];
  return [{
    name: tradingEconomics, intervalSec: 900,
    async poll(read) {
      const now = Date.now();
      const iso = (offset: number) => new Date(now + day * offset).toISOString().slice(0, 10);
      const url = "https://api.tradingeconomics.com/calendar/country/All/" + iso(-2) + "/" + iso(7) + "?importance=3&f=json";
      const data = JSON.parse(await read(url, { Authorization: key }));
      if (!Array.isArray(data) || data.length >= 1000) throw new Error("Unusable economic calendar response");
      const rows: Scheduled[] = [];
      for (const r of data) {
        if (!r || !/^\d{1,24}$/.test(r.CalendarId) || String(r.DateSpan) !== "0" || Number(r.Importance) !== 3
          || typeof r.Country !== "string" || !r.Country.trim() || typeof r.Event !== "string" || !r.Event.trim()
          || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?Z?$/.test(r.Date)) continue;
        const ms = Date.parse(r.Date.replace(/Z?$/, "Z"));
        if (!Number.isFinite(ms) || new Date(ms).toISOString().slice(0, 19) !== r.Date.slice(0, 19)) continue;
        const path = /^\/[a-z\d][a-z\d/-]*$/i.test(r.URL) ? r.URL : "/calendar";
        const event = schedule(tradingEconomics, r.Country.trim().slice(0, 80), "https://tradingeconomics.com" + path, r.Event.trim(), new Date(ms).toISOString(), true);
        rows.push({ ...event, id: "te-" + r.CalendarId, forecast: value(r.Forecast), previous: value(r.Previous), actual: ms <= now ? value(r.Actual) : undefined });
      }
      // Avoid duplicate reminders in regions with primary calendars. For BLS,
      // join consensus only on exact series and timestamp, never by topic alone.
      const calendar = snapshot(rows.filter(r => !/^(?:united states|united kingdom|euro area|japan)$/i.test(r.country)
        && !(r.country === "Australia" && /RBA|Reserve Bank|interest rate decision/i.test(r.title))));
      update(rows.filter(r => /^united states$/i.test(r.country)));
      return { calendar };
    },
  }];
}

function enrichBls(calendar: Scheduled[], consensus: Scheduled[]) {
  const series = ["Inflation Rate MoM", "PPI MoM", "Non Farm Payrolls"];
  for (const row of calendar) {
    const index = Object.values(releaseNames).findIndex(([, , title]) => title === row.title);
    if (index < 0) continue;
    const matches = consensus.filter(c => c.title === series[index] && c.at === row.at);
    if (matches.length !== 1) continue;
    const [match] = matches;
    if (match.forecast) row.forecast = match.forecast + " (Trading Economics)";
    if (!row.previous && match.previous) row.previous = match.previous + " (Trading Economics)";
  }
}

export function calendarPollers(): Poller[] {
  let consensus: Scheduled[] = [], refreshed = 0;
  return [
    ...licensedCalendar(rows => { consensus = rows; refreshed = Date.now(); }),
    blsPoller(() => Date.now() - refreshed < 3600000 ? consensus : []),
    { name: bea, intervalSec: 3600, poll: async read => ({ calendar: ical(bea, await read(icsUrls[bea])) }) },
    { name: ons, intervalSec: 1800, poll: async read => ({ calendar: ical(ons, await read(icsUrls[ons])) }) },
    { name: fed, intervalSec: 600, poll: async read => ({ calendar: fedEvents(await read("https://www.federalreserve.gov/json/calendar.json")) }) },
    { name: ecb, intervalSec: 1200, poll: async read => ({ calendar: ecbEvents(await read(ecbUrl)) }) },
    { name: rba, intervalSec: 3600, poll: async read => ({ calendar: rbaEvents(await read(rbaUrl)) }) },
    { name: boj, intervalSec: 1800, poll: async read => ({ calendar: bojEvents(await read(bojUrl)) }) },
  ];
}

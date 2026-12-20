import { createHash } from "node:crypto";
import { XMLParser } from "fast-xml-parser";
import type { Category, Poller, Signal } from "./types";

// Fixed destinations only. Article links are data for the owner, never follow-up requests.
// Respect the advertised RSS TTL where present (BoE, BBC, CoinDesk and BEA).
// These local minima apply in addition to the remaining HTTP freshness.
// Do not duplicate a CDN max-age here or an aged response waits twice.
type Feed = [name: string, url: string, seconds: number, category: Category, articleHost?: string, kind?: "report" | "official"];
const feeds: Feed[] = [
  ["Federal Reserve", "https://www.federalreserve.gov/feeds/press_all.xml", 60, "macro"],
  ["Fed speeches", "https://www.federalreserve.gov/feeds/speeches.xml", 90, "macro"],
  ["Fed testimony", "https://www.federalreserve.gov/feeds/testimony.xml", 300, "macro"],
  ["ECB", "https://www.ecb.europa.eu/rss/press.html", 60, "macro"],
  ["Bank of Japan", "https://www.boj.or.jp/en/rss/whatsnew.xml", 180, "macro"],
  ["Bank of England", "https://www.bankofengland.co.uk/rss/news", 3600, "macro"],
  ["Bank of Canada", "https://www.bankofcanada.ca/content_type/press-releases/feed/", 180, "macro"],
  ["Reserve Bank of Australia", "https://www.rba.gov.au/rss/rss-cb-media-releases.xml", 300, "macro"],
  ["Swiss National Bank", "https://www.snb.ch/public/rss/en/news", 180, "macro"],
  ["HKMA releases", "https://www.hkma.gov.hk/eng/other-information/rss/rss_press-release.xml", 1800, "macro"],
  ["HKMA speeches", "https://www.hkma.gov.hk/eng/other-information/rss/rss_speeches.xml", 900, "macro"],
  ["European Commission", "https://ec.europa.eu/commission/presscorner/api/rss?language=en", 180, "politics"],
  ["BIS", "https://www.bis.org/doclist/all_pressrels.rss", 240, "regulation"],
  ["BIS central bank speeches", "https://www.bis.org/doclist/cbspeeches.rss", 1800, "macro"],
  ["BLS indicators", "https://www.bls.gov/feed/bls_latest.rss", 120, "macro"],
  ["BEA", "https://apps.bea.gov/rss/rss.xml", 1020, "macro", "www.bea.gov"],
  ["SEC releases", "https://www.sec.gov/news/pressreleases.rss", 120, "regulation"],
  ["SEC statements", "https://www.sec.gov/news/speeches-statements.rss", 180, "regulation"],
  ["SEC trading suspensions", "https://www.sec.gov/enforcement-litigation/trading-suspensions/rss", 300, "regulation"],
  ["SEC litigation", "https://www.sec.gov/enforcement-litigation/litigation-releases/rss", 180, "regulation"],
  ["ESMA", "https://www.esma.europa.eu/rss.xml", 180, "regulation"],
  ["UK FCA", "https://www.fca.org.uk/news/rss.xml", 300, "regulation"],
  ["UN peace and security", "https://news.un.org/feed/subscribe/en/news/topic/peace-and-security/feed/rss.xml", 300, "politics", undefined, "report"],
  ["BBC World", "https://feeds.bbci.co.uk/news/world/rss.xml", 900, "politics", "www.bbc.co.uk", "report"],
  ["BBC Business", "https://feeds.bbci.co.uk/news/business/rss.xml", 900, "news", "www.bbc.co.uk", "report"],
  ["DW World", "https://rss.dw.com/rdf/rss-en-world", 240, "politics", "www.dw.com", "report"],
  ["Al Jazeera", "https://www.aljazeera.com/xml/rss/all.xml", 300, "politics", undefined, "report"],
  ["SlowMist", "https://slowmist.medium.com/feed", 3600, "security", undefined, "report"],
  ["Chainalysis", "https://www.chainalysis.com/blog/feed/", 1800, "news", undefined, "report"],
  ["BleepingComputer", "https://www.bleepingcomputer.com/feed/", 240, "security", undefined, "report"],
  ["CoinDesk", "https://www.coindesk.com/arc/outboundfeeds/rss/", 300, "news", undefined, "report"],
  ["Kraken status", "https://status.kraken.com/history.rss", 120, "security"],
  ["Coinbase status", "https://status.coinbase.com/history.rss", 120, "security"],
];

const xml = new XMLParser({ processEntities: false, parseTagValue: false, maxNestedTags: 32 });
const atom = new XMLParser({ processEntities: false, parseTagValue: false, maxNestedTags: 32, ignoreAttributes: false });
const brusselsTime = new Intl.DateTimeFormat("en-GB", { timeZone: "Europe/Brussels", timeStyle: "medium" });
const entities: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ", rsquo: "’", lsquo: "‘", rdquo: "”", ldquo: "“", ndash: "–", mdash: "—" };
function decode(text: string) {
  return text.replace(/&(#x[\da-f]{1,6}|#\d{1,7}|[a-z]{2,6});/gi, (whole, code: string) => {
    if (!code.startsWith("#")) return entities[code] ?? whole;
    const value = Number(code.slice(1).replace(/^x/i, "0x"));
    return value > 0 && value <= 0x10ffff && !(value >= 0xd800 && value <= 0xdfff) ? String.fromCodePoint(value) : "";
  });
}

function plain(value: unknown, limit = 1000) {
  return typeof value === "string" ? decode(value).replace(/<[^>]{1,500}>/g, " ")
    .replace(/[\p{Cc}\p{Cf}\s]+/gu, " ").trim().slice(0, limit) : "";
}

function publication(value: unknown) {
  // Date-only listings and zone-less local times cannot establish detection latency.
  if (typeof value !== "string" || !/(?:T| )(?:[01]\d|2[0-3]):[0-5]\d(?::[0-5]\d(?:\.\d+)?)?\s*(?:Z|GMT|UTC|EST|EDT|[+-]\d\d:?\d\d)$/i.test(value)) return null;
  const ymd = value.match(/^(\d{4})-(\d{2})-(\d{2})T/);
  const rfc = value.match(/^(?:\w{3}, )?(\d{1,2}) ([a-z]{3}) (\d{4}) /i);
  if (!ymd && !rfc) return null;
  const day = Number(ymd?.[3] ?? rfc?.[1]);
  // Reject invalid dates even when Date.parse would roll forward into the next month.
  const midnight = new Date((ymd ? value.slice(0, 10) : rfc?.[0].trim()) + " 00:00:00 UTC");
  if (midnight.getUTCDate() !== day) return null;
  const stamp = Date.parse(value);
  return Number.isFinite(stamp) && stamp <= Date.now() ? new Date(stamp).toISOString() : null;
}

function article(link: unknown, host: string) {
  if (typeof link !== "string" || link.length > 2000) return null;
  try {
    const url = new URL(decode(link.trim()));
    if (url.hostname !== host || url.username || url.password || url.port) return null;
    if (host === "www.boj.or.jp" && url.protocol === "http:") url.protocol = "https:";
    return url.protocol === "https:" && url.href.length <= 2048 ? url.href : null;
  } catch { return null; }
}

function parseFeed(body: string, parser: XMLParser) {
  if (/<!\s*(?:DOCTYPE|ENTITY)/i.test(body)) throw new Error("Unsafe feed declaration");
  return parser.parse(body, true);
}

function rss(body: string, [source, feed, , category, host = new URL(feed).hostname, kind = "official"]: Feed,
  floor: (seconds: number) => void) {
  const document = parseFeed(body, xml);
  const ttl = String(document.rss?.channel?.ttl ?? "").trim();
  if (/^\d+$/.test(ttl)) floor(Number(ttl) * 60);
  const items = document.rss?.channel?.item ?? document["rdf:RDF"]?.item;
  const signals: Signal[] = [];
  // Some publishers prepend a long archive to a recent release. Inspect
  // a bounded tail of the same response, without importing that archive.
  // HKMA and BIS entries have no precise time and retain their existing caps.
  const limit = host === "www.hkma.gov.hk" ? 30 : 100;
  const scan = host === "www.hkma.gov.hk" || host === "www.bis.org" ? limit : 1000;
  const cutoff = new Date(Date.now() - 86400000).toISOString();
  const candidates = Array.isArray(items) ? items : [items];
  for (const [index,row] of candidates.slice(0,scan).entries()) {
    const url = article(row?.link, host);
    const headline = plain(row?.title);
    if (!url || !headline) continue;
    const description = typeof row.description === "string" ? row.description : "";
    // A blank primary element can coexist with a valid Dublin Core date.
    // Never use a secondary field to override a malformed or future primary.
    const emptyPrimary = typeof row.pubDate === "string" && !row.pubDate.trim();
    // A hearing or briefing in the description is not its release date.
    const datedDescription = ["European Commission","SEC litigation","BBC World","BBC Business","BleepingComputer"].includes(source) ? "" : description;
    const date = emptyPrimary ? row["dc:date"] : row.pubDate ?? row["dc:date"] ?? decode(datedDescription).match(/<time datetime="([^"]+)"/)?.[1];
    // Day-level metadata and Statuspage maintenance windows are not release instants.
    const incident = category === "security" && kind === "official";
    let publishedAt = host === "www.bis.org" || host === "www.hkma.gov.hk" || (incident && /THIS IS A SCHEDULED EVENT/i.test(description))
      ? null : publication(date);
    // Some EU items expose only local midnight, encoded as 22:00 or 23:00 GMT.
    if (source === "European Commission" && publishedAt && brusselsTime.format(Date.parse(publishedAt)) === "00:00:00") publishedAt = null;
    if (index >= limit && (!publishedAt || publishedAt < cutoff)) continue;
    const signal: Signal = { source, headline, url, category, kind, publishedAt };
    if (source === "BLS indicators" || source.includes("speeches") || incident) {
      signal.detail = plain(description).slice(0, 500);
    }
    if (source === "BLS indicators" || incident) {
      // Rolling data and incident resolution posts can change without a new headline.
      // Hash the full normalized update rather than the displayed excerpt.
      signal.externalId = createHash("sha256").update(url + "\n" + plain(description, Infinity)).digest("hex");
    }
    signals.push(signal);
  }
  if (signals.length <= limit) return signals;
  // Preserve the publisher's relative order for selected rows. Only displace
  // older timed entries, keeping undated notices and equal-time ties stable.
  const dated = signals.filter(s => s.publishedAt);
  const omit = new Set(dated.reverse().sort((a,b) => a.publishedAt! < b.publishedAt! ? -1 : a.publishedAt! > b.publishedAt! ? 1 : 0)
    .slice(0,signals.length-limit));
  return signals.filter(s => !omit.has(s));
}

function treasury(html: string): Signal[] {
  // Associate a timestamp only with the link in its own list row. Reading
  // across a missing or malformed row could pair a release with its neighbor.
  return html.split(/<div>\s*<span class=["']?date-format["']?>/i, 51).slice(1).flatMap(row => {
    const block = row.split("</div>", 1)[0];
    const title = block.match(/<a href=["']?(\/news\/press-releases\/[a-z]{1,6}\d{1,8}\/?)["']?(?:\s[^>]*)?>([^<]+)<\/a>/i);
    if (!title) return [];
    const stamp = block.match(/<time datetime=["']?([^\s"'>]+)/i)?.[1];
    return [{ source: "US Treasury", category: "regulation", kind: "official",
      headline: plain(title[2]), url: "https://home.treasury.gov" + title[1], publishedAt: publication(stamp) }];
  });
}

function tradeRepresentative(html: string): Signal[] {
  // USTR lists calendar days only. Never assign a midnight timestamp.
  const links = /<a href="(\/about\/policy-offices\/press-office\/press-releases\/\d{4}\/[a-z]+\/[a-z0-9-]+)"[^>]*>([^<]+)<\/a>/gi;
  return Array.from(html.matchAll(links)).slice(0, 50).map(([, path, title]) => ({
    source: "US Trade Representative", kind: "official", category: "politics",
    url: "https://ustr.gov" + path, headline: plain(title), publishedAt: null,
  }));
}

const ofsi = "https://www.gov.uk/government/organisations/office-of-financial-sanctions-implementation.atom";
function financialSanctions(body: string): Signal[] {
  const feed = parseFeed(body, atom).feed;
  if (feed?.["@_xmlns"] !== "http://www.w3.org/2005/Atom" ||
    feed.id !== "tag:www.gov.uk,2005:/government/organisations/office-of-financial-sanctions-implementation") return [];
  const entries = Array.isArray(feed.entry) ? feed.entry : [feed.entry];
  const signals: Signal[] = [];
  for (const item of entries.slice(0, 50)) {
    const url = article(item?.link?.["@_href"], "www.gov.uk");
    const updated = publication(item?.updated);
    if (!url || !updated || item.link["@_rel"] !== "alternate" || item.id !== url + "#" + item.updated) continue;
    // The Atom version timestamp identifies a revision. It cannot establish
    // when the original guidance or enforcement action was announced.
    signals.push({ source: "UK OFSI", kind: "official", category: "regulation", url,
      headline: plain(item.title), publishedAt: publication(item.published),
      detail: "Document updated " + updated, externalId: createHash("sha256").update(item.id).digest("hex") });
  }
  return signals;
}

function whiteHouse(html: string): Signal[] {
  return html.split(/<h2 [^>]*wp-block-post-title[^>]*>/i, 51).slice(1).flatMap(block => {
    const title = block.match(/<a href="([^"]+)"[^>]*>([^<]+)<\/a>/i);
    const url = article(title?.[1], "www.whitehouse.gov");
    const headline = plain(title?.[2]);
    const publishedAt = publication(block.match(/<time datetime="([^"]+)"/i)?.[1]);
    return url && headline ? [{ source: "White House", kind: "official", category: "politics", url, headline, publishedAt }] : [];
  });
}

function cftcReleases(body: string): Signal[] {
  const pattern = /<a href="(\/PressRoom\/PressReleases\/\d+-\d+)"[^>]*>([^<]+)<\/a>/gi;
  return Array.from(body.matchAll(pattern)).slice(0, 50).map(([, path, title]) => ({
    source: "CFTC", kind: "official", category: "regulation",
    url: "https://www.cftc.gov" + path, headline: plain(title), publishedAt: null,
  }));
}

// OFAC's Recent Actions page now loads its public index through
// /js/recent-actions-list.js. Keep its ten-row window and the old canonical
// URLs. A calendar day can order notices but cannot timestamp an alert.
function ofacActions(body: string): Signal[] {
  const rows: unknown = JSON.parse(body);
  if (!Array.isArray(rows) || rows.length > 10_000) return [];
  const now = Date.now();
  const today = new Date(now).toISOString().slice(0,10);
  const oldest = new Date(now - 30 * 86_400_000).toISOString().slice(0,10);
  const actions = new Map<string,{date:string;signal:Signal}>();
  for (const row of rows) {
    if (typeof row?.url !== "string" || typeof row.date !== "string") continue;
    const path = row.url.match(/^\/recent-actions\/(\d{8})(?:_\d{1,6})?\/?$/);
    if (!path || !/^\d{4}-\d{2}-\d{2}$/.test(row.date) || row.date > today || row.date <= oldest ||
        row.date.replaceAll("-","") !== path[1]) continue;
    const day = Date.parse(row.date);
    if (!Number.isFinite(day) || new Date(day).toISOString().slice(0,10) !== row.date) continue;
    const url = "https://ofac.treasury.gov" + row.url.replace(/\/$/, "");
    const headline = plain(row.title);
    if (!headline || actions.has(url)) continue;
    actions.set(url,{date:row.date,signal:{source:"US Treasury OFAC",kind:"official",category:"regulation",
      url,headline,publishedAt:null,detail:"Action date " + row.date}});
  }
  return [...actions.values()].sort((a,b) => b.date.localeCompare(a.date)).slice(0,10).map(item => item.signal);
}

function checked(name: string, url: string, intervalSec: number,
  parse: (body: string, floor: (seconds: number) => void) => Signal[], isRss = false): Poller {
  return { name, intervalSec, rss:isRss, async poll(read, onRefreshFloor) {
    const agent = process.env.INTELLIGENCE_SEC_USER_AGENT?.trim();
    const headers = url.startsWith("https://www.sec.gov/") && agent ? { "User-Agent": agent } : undefined;
    // Never use an article timestamp as the feed refresh period. A publisher
    // can raise the minimum between polls in its RSS or HTTP response.
    let refreshFloorSec = intervalSec;
    const floor = (seconds: number) => {
      if (Number.isSafeInteger(seconds) && seconds > 0) {
        refreshFloorSec = Math.max(refreshFloorSec, Math.min(31_536_000,seconds));
        // Keep a newly learned XML minimum even if all entries fail validation.
        onRefreshFloor?.(refreshFloorSec);
      }
    };
    const signals = parse(await read(url, headers, undefined, isRss ? floor : undefined),floor).filter(s => s.headline);
    if (!signals.length) throw new Error("No valid source entries");
    return isRss ? { signals, refreshFloorSec } : { signals };
  } };
}

function bluesky(handle: string, did: string): Poller {
  const source = "Bluesky · " + handle;
  return checked(source, "https://public.api.bsky.app/xrpc/app.bsky.feed.getAuthorFeed?actor=" + handle + "&filter=posts_no_replies&limit=15", 120, body => {
    const signals: Signal[] = [];
    for (const { post } of JSON.parse(body).feed) {
      // A timeline may contain reposts from unrelated accounts.
      const id = post?.uri?.split("/").at(-1);
      if (post?.author?.handle !== handle || post.author.did !== did || !/^[a-z0-9]{13}$/.test(id)
        || post.uri !== "at://" + did + "/app.bsky.feed.post/" + id) continue;
      signals.push({ source, kind: "social", category: "social", headline: plain(post.record.text),
        url: "https://bsky.app/profile/" + did + "/post/" + id, publishedAt: publication(post.record.createdAt) });
    }
    return signals;
  });
}

// Never use a general platform credential or activate a potentially metered endpoint by default.
function trumpX(token: string): Poller {
  const source = "X · @realDonaldTrump";
  return { name: source, intervalSec: 1800, async poll(read) {
    const url = "https://api.x.com/2/users/25073877/tweets?max_results=5&tweet.fields=created_at,author_id";
    const response = JSON.parse(await read(url, { Authorization: "Bearer " + token }));
    if (!Array.isArray(response.data)) throw new Error("Invalid X timeline");
    const signals: Signal[] = [];
    for (const post of response.data) {
      if (post.author_id !== "25073877" || !/^\d{1,22}$/.test(post.id) || !plain(post.text)) continue;
      signals.push({ source, kind: "social", category: "social", headline: plain(post.text),
        url: "https://x.com/realDonaldTrump/status/" + post.id, publishedAt: publication(post.created_at) });
    }
    if (!signals.length) throw new Error("No valid X posts");
    return { signals };
  } };
}

// Public, publisher-listed English news indexes often carry a new article
// before it enters the slower RSS edition. Both use the same report source.
// Read only the fixed index, never an address obtained from the XML.
function newsIndex(source:"Al Jazeera"|"DW World", endpoint:string, intervalSec:number):Poller {
  const aj=source==="Al Jazeera";
  const host=new URL(endpoint).hostname;
  const path=aj ? /^\/(?:(?:news|economy|features|video\/newsfeed|news\/liveblog)\/\d{4}\/\d{1,2}\/\d{1,2}\/[a-z\d-]+|video\/newsfeed\/\d{4}\/\d{1,2}\/\d{1,2}\/aje-onl-nf_[a-z\d-]+)\/?$/
    : /^\/en\/[a-z\d-]+\/a-\d{7,9}\/?$/;
  return {name:source+" news index",intervalSec,conserveSec:intervalSec+60,rss:true,timelyNews:true,async poll(read){
    let refreshFloorSec=intervalSec;
    const body=await read(endpoint,undefined,undefined,seconds=>{
      if(Number.isSafeInteger(seconds)&&seconds>0)refreshFloorSec=Math.max(refreshFloorSec,Math.min(seconds,31_536_000));
    });
    const set=parseFeed(body,atom).urlset;
    if(set?.["@_xmlns"]!=="http://www.sitemaps.org/schemas/sitemap/0.9" ||
       set?.["@_xmlns:news"]!=="http://www.google.com/schemas/sitemap-news/0.9")
      throw new Error("Invalid news index");
    const rows=Array.isArray(set.url)?set.url:[set.url];
    const cutoff=Date.now()-3*3600000;
    let latestPublication:string|undefined;
    const signals:Signal[]=[];
    for(const row of rows.slice(0,2000)){
      const news=row?.["news:news"];
      const outlet=news?.["news:publication"];
      if(outlet?.["news:language"]!=="en"||outlet?.["news:name"]!==(aj?"Al Jazeera":"Deutsche Welle"))continue;
      const url=article(row?.loc,host);
      if(!url||!path.test(url.slice(("https://"+host).length)))continue;
      // lastmod is an edit time and cannot make an old article fresh.
      const publishedAt=publication(news["news:publication_date"]);
      const headline=plain(news["news:title"]);
      if(!publishedAt||!headline||headline.length>500)continue;
      if(!latestPublication||publishedAt>latestPublication)latestPublication=publishedAt;
      if(Date.parse(publishedAt)>=cutoff)signals.push({source,headline,url,category:"politics",kind:"report",publishedAt});
    }
    if(!latestPublication)throw new Error("No valid publisher articles");
    signals.sort((a,b)=>Date.parse(b.publishedAt!)-Date.parse(a.publishedAt!));
    return {signals:signals.slice(0,40),refreshFloorSec,latestPublication};
  }};
}

export function newsPollers(): Poller[] {
  const token = process.env.INTELLIGENCE_X_BEARER;
  return [
    newsIndex("Al Jazeera","https://www.aljazeera.com/news-sitemap.xml",60),
    newsIndex("DW World","https://www.dw.com/en/news-sitemap.xml",90),
    ...feeds.map(feed => ({...checked(feed[0], feed[1], feed[2], (body, floor) => rss(body, feed, floor), true),
      timelyNews: feed[2] <= 300 })),
    {...checked("White House", "https://www.whitehouse.gov/news/", 300, whiteHouse), timelyNews: true},
    {...checked("US Treasury", "https://home.treasury.gov/news/press-releases", 180, treasury, true), timelyNews: true},
    checked("US Trade Representative", "https://ustr.gov/about-us/policy-offices/press-office/press-releases", 600, tradeRepresentative),
    checked("UK OFSI", ofsi, 300, financialSanctions, true),
    checked("US Treasury OFAC", "https://ofac.treasury.gov/recent-actions/index.json", 1800, ofacActions, true),
    checked("CFTC", "https://www.cftc.gov/PressRoom/PressReleases", 600, cftcReleases),
    bluesky("apnews.com", "did:plc:a67zdrt4nl2tv2qojpngogbq"),
    bluesky("bloomberg.com", "did:plc:uewxgchsjy4kmtu7dcxa77us"),
    ...(token && process.env.INTELLIGENCE_X_APPROVED === "true" ? [trumpX(token)] : []),
  ];
}

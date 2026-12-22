import type { BriefItem, Candidate } from "./brief";

// Keep the member allowlist independent from the owner's source registry.
// Enabling a private, licensed or experimental source must never publish it.
type Route = {
  kind: "report" | "social" | "official";
  category: string;
  topic: BriefItem["topic"];
  host: string;
  path: RegExp;
};
const bbc = /^\/(?:news\/(?:articles|videos)\/[a-z\d]{12,13}|sounds\/play\/[a-z\d]{8})$/;
const incident = /^\/incidents\/[a-z\d]{12}$/;
const routes = new Map<string, Route>([
  ["UN peace and security", {kind:"report",category:"politics",topic:"world",host:"news.un.org",
    path:/^\/(?:feed\/view\/)?en\/story\/\d{4}\/\d{2}\/\d{6,8}$/}],
  ["BBC World", {kind:"report",category:"politics",topic:"world",host:"www.bbc.co.uk",path:bbc}],
  ["BBC Business", {kind:"report",category:"news",topic:"economy",host:"www.bbc.co.uk",path:bbc}],
  ["DW World", {kind:"report",category:"politics",topic:"world",host:"www.dw.com",
    path:/^\/en\/[a-z\d-]+\/a-\d{7,9}\/?$/}],
  ["Al Jazeera", {kind:"report",category:"politics",topic:"world",host:"www.aljazeera.com",
    path:/^\/(?:(?:news|news\/liveblog|economy|opinions|features|video\/[a-z\d-]+)\/\d{4}\/\d{1,2}\/\d{1,2}\/[a-z\d-]+|video\/newsfeed\/\d{4}\/\d{1,2}\/\d{1,2}\/aje-onl-nf_[a-z\d-]+)\/?$/}],
  ["SlowMist", {kind:"report",category:"security",topic:"security",host:"slowmist.medium.com",
    path:/^\/[a-z\d-]+-[a-f\d]{12}$/}],
  ["Chainalysis", {kind:"report",category:"news",topic:"crypto",host:"www.chainalysis.com",
    path:/^\/blog\/[a-z\d-]+\/?$/}],
  ["BleepingComputer", {kind:"report",category:"security",topic:"security",host:"www.bleepingcomputer.com",
    path:/^\/news\/[a-z\d-]+\/[a-z\d-]+\/?$/}],
  ["CoinDesk", {kind:"report",category:"news",topic:"crypto",host:"www.coindesk.com",
    path:/^\/[a-z\d-]+\/\d{4}\/\d{2}\/\d{2}\/[a-z\d-]+\/?$/}],
  ["Kraken status", {kind:"official",category:"security",topic:"security",host:"status.kraken.com",path:incident}],
  ["Coinbase status", {kind:"official",category:"security",topic:"security",host:"status.coinbase.com",path:incident}],
  ["Bluesky · apnews.com", {kind:"social",category:"social",topic:"social",host:"bsky.app",
    path:/^\/profile\/did:plc:a67zdrt4nl2tv2qojpngogbq\/post\/[a-z\d]{13}$/}],
  ["Bluesky · bloomberg.com", {kind:"social",category:"social",topic:"social",host:"bsky.app",
    path:/^\/profile\/did:plc:uewxgchsjy4kmtu7dcxa77us\/post\/[a-z\d]{13}$/}],
]);

// Match only the public summaries constructed by chain.ts, including the
// token's six-decimal precision. Never include a raw wallet or inferred trade.
const logSource = "PublicNode • Ethereum logs";
const supplySources = ["dRPC • stablecoin supply", "PublicNode • stablecoin supply"];
const sampledTransfers = ["dRPC • Ethereum transfer sample", "PublicNode • Ethereum transfer sample"];
const transferSources = {
  USDC:["Blockscout • USDC transfers", "PublicNode • USDC transfers"],
  USDT:["Blockscout • USDT transfers", "PublicNode • USDT transfers"],
};
export const signalNames = [...routes.keys(), logSource, ...supplySources, ...sampledTransfers, ...Object.values(transferSources).flat()];

const quantity = String.raw`([1-9]\d{0,2}(?:,\d{3}){1,3}(?:\.\d{0,5}[1-9])?) (USDC|USDT)`;
const label = String.raw`(?:Coinbase Prime|Crypto\.com|Bitvavo|Binance|Kraken)-labeled address`;
const flow = new RegExp(`^Ethereum • ${quantity} (?:outflow from ${label}(?: and inflow to ${label})?|inflow to ${label})$`);
const movement = new RegExp(`^Ethereum • (USDC|USDT) (mint|burn|transfer) of ${quantity}$`);
function onChain(row: Candidate, url: string): Pick<BriefItem,"topic"|"symbol"> | null {
  const symbol = row.symbol;
  if ((symbol !== "USDC" && symbol !== "USDT") || !/^https:\/\/eth\.blockscout\.com\/tx\/0x[\da-fA-F]{64}$/.test(url)) return null;
  const logs = row.source === logSource;
  const transfers = transferSources[symbol].includes(row.source) || sampledTransfers.includes(row.source);
  if (row.category === "flows" && row.kind === "report" && (logs || transfers)) {
    const match = flow.exec(row.title);
    if (match && match[2] === symbol && Number(match[1].replaceAll(",", "")) >= 100_000) return {topic:"flows", symbol};
  }
  if (row.kind !== "measurement") return null;
  const match = movement.exec(row.title);
  if (!match || match[1] !== symbol || match[4] !== symbol) return null;
  const units = Number(match[3].replaceAll(",", ""));
  if (match[2] === "transfer") {
    return transfers && row.category === "whale" && units >= 1_000_000 ? {topic:"whale", symbol} : null;
  }
  return (logs || supplySources.includes(row.source)) && row.category === "stablecoin" && units >= 50_000
    ? {topic:"supply", symbol} : null;
}

// Some posts append a tracking URL. Only the canonical post link is published.
const embeddedLink = /:\/\/|\bwww\.|\.[a-z]{2,}[/?]/i;
const credentials = /\b(?:bearer\s+|(?:api[ _-]?key|token|password|secret|account)\s*[:=]|(?:sk|pk)[_-](?:test|live)[_-])/i;
const identifier = /[a-z\d]{32,}|[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}|(?:\d[ ().-]{0,3}){9}\d/i;
function headline(row: Candidate): string | null {
  const title = (row.kind === "social" ? row.title.replace(/\s+(?:https?:\/\/|www\.)\S+$/i, "") : row.title).trim();
  const normalized = title.normalize("NFKC");
  if (!title || /[@<>\p{Cc}\p{Cf}]/u.test(normalized) || embeddedLink.test(normalized) ||
      credentials.test(normalized) || identifier.test(normalized) || /[\w-]{40,}/.test(normalized)) return null;
  return title;
}

export function publicSignal(row: Candidate, now: number): BriefItem | null {
  if (!row || typeof row.published !== "string" || !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{3})?Z$/.test(row.published)) return null;
  const time = Date.parse(row.published);
  if (!Number.isFinite(time) || time > now || new Date(time).toISOString().slice(0,19) !== row.published.slice(0,19) ||
      typeof row.id !== "string" || !/^[a-f\d]{64}$/.test(row.id) ||
      typeof row.title !== "string" || row.title.length > 500 ||
      typeof row.url !== "string" || row.url.length > 2048 ||
      (row.status !== "confirmed" && row.status !== "developing" && row.status !== "unconfirmed") ||
      (row.severity !== "critical" && row.severity !== "high" && row.severity !== "moderate" && row.severity !== "early-signal")) return null;
  const url = row.url.split(/[?#]/, 1)[0];
  const title = headline(row);
  if (!title) return null;
  const route = routes.get(row.source);
  let fields: Pick<BriefItem,"topic"|"symbol"> | null;
  if (route) {
    const origin = "https://" + route.host;
    const path = url.slice(origin.length);
    if (route.kind !== row.kind || route.category !== row.category || !url.startsWith(origin) ||
        !route.path.test(path) || identifier.test(path)) return null;
    fields = {topic:route.topic};
  } else {
    fields = onChain(row, url);
    if (!fields) return null;
  }
  const status = row.kind === "social" || row.status === "unconfirmed" ? "unconfirmed"
    : row.kind === "report" ? "developing" : row.status;
  return {id:row.id, source:row.source, title, url, publishedAt:new Date(time).toISOString(),
    severity:row.severity, status, ...fields};
}

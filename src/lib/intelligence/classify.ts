import type { Assessment, Category, Signal } from "./types";

// Training phrases are topic labels and vocabulary only. Never ingest these as events.
const topics = {
  rates: {
    vocabulary: "fed fomc powell reserve monetary policy rate decision cut cuts hike hikes interest rates ecb boj pboc boe quantitative easing tightening yields",
    subject: "interest rates and central bank policy", points: 51, basket: ["Rates", "FX", "Equities"],
    why: "Changes in financing costs can reprice currencies and risk assets.",
  },
  macro: {
    vocabulary: "inflation cpi producer price index ppi consumer price index pce economic gdp gross domestic product nfp payrolls employment jobs unemployment labor labour wage retail sales confidence recession growth jobless claims trade imports exports consumption",
    subject: "economic data or policy commentary", points: 44, basket: ["Rates", "FX", "Equities"],
    why: "Surprises relative to expectations can shift the outlook for growth and interest rates.",
  },
  politics: {
    vocabulary: "trump tariffs tariff restrictions sanctions sanction war geopolitical conflict ceasefire diplomatic tensions election president congress parliament embargo border",
    subject: "politics and trade", points: 38, basket: ["Equities", "FX", "Commodities"],
    why: "Policy changes or conflict could affect supply chains, inflation and demand for safe assets.",
  },
  regulation: {
    vocabulary: "sec cftc securities commission regulator regulatory enforcement lawsuit settlement litigation rule rules ban regulation complaint charges guidance legislation approval licensing",
    subject: "regulation and enforcement", points: 42, basket: ["Regulated assets"],
    why: "Legal changes can affect market access, compliance costs and investor demand.",
  },
  security: {
    vocabulary: "cyber hack hacked exploit breach compromised stole stolen drained theft vulnerability attack malware ransomware withdrawals halted insolvent insolvency bankruptcy outage downtime incident",
    subject: "security and operational risk", points: 55, basket: ["Crypto"],
    why: "A loss of access or funds could strain liquidity and trust in affected venues.",
  },
  stablecoin: {
    vocabulary: "stablecoin depeg pegged peg deviation mint burn redemption reserve backing USDT USDC",
    subject: "stablecoin supply or pricing", points: 42, basket: ["Stablecoins"],
    why: "Supply changes or peg stress can affect settlement and collateral. Issuance alone does not establish buying demand.",
  },
  whale: {
    vocabulary: "whale wallet blockchain transfer dormant onchain on-chain deposit withdrawal",
    subject: "on-chain activity", points: 37, basket: ["Crypto"],
    why: "Large transfers may change available liquidity. A transfer alone does not prove a sale or identify the owner.",
  },
  flows: {
    vocabulary: "etf etfs inflows outflows fund flows purchases holdings institutional treasury accumulation redemption",
    subject: "fund flows and holdings", points: 48, basket: ["Funds"],
    why: "A change in holdings could alter available supply. A filing can describe past activity.",
  },
  derivatives: {
    vocabulary: "funding rate interest futures leverage options perpetual derivatives",
    subject: "derivatives positioning", points: 39, basket: ["Derivatives"],
    why: "Crowded positions can amplify moves in either direction when leverage unwinds.",
  },
  liquidation: {
    vocabulary: "liquidation liquidations liquidated forced close",
    subject: "forced position closures", points: 43, basket: ["Derivatives"],
    why: "Forced orders can increase short-term volatility, especially in thin markets.",
  },
  price: {
    vocabulary: "prices price volume volatility rallied rallies slides drops plunges declines rises surges gains losses",
    subject: "price or volume activity", points: 35, basket: ["Markets"],
    why: "A large move or unusual turnover could signal changing liquidity. Its cause may be unclear.",
  },
  social: {
    vocabulary: "", subject: "public commentary", points: 28, basket: ["Markets"],
    why: "Commentary can move expectations before an official decision. Verify the original statement in context.",
  },
  news: {
    vocabulary: "", subject: "market news", points: 26, basket: ["Markets"],
    why: "The market connection is uncertain. Check the original report for exposures and follow-up announcements.",
  },
  health: {
    vocabulary: "", subject: "monitoring availability", points: 76, basket: [],
    why: "Gaps in monitoring can delay detection. Check source health and the last successful read.",
  },
} satisfies Record<Category | "rates", { vocabulary: string; subject: string; points: number; basket: string[]; why: string }>;

type Topic = keyof typeof topics;

// Small, local nearest-centroid text classifier. Fit binary TF-IDF vectors once,
// downweighting shared terms and discarding out-of-vocabulary words at inference.
const training = (Object.keys(topics) as Topic[]).filter(key => topics[key].vocabulary);
const idf = new Map<string, number>();
function terms(text: string) {
  return new Set(text.toLowerCase().match(/[a-z]{3,}/g));
}
for (const key of training) {
  for (const word of terms(topics[key].vocabulary)) idf.set(word, (idf.get(word) ?? 0) + 1);
}
for (const [word, count] of idf) idf.set(word, 1 + Math.log(training.length / count));

function vector(text: string) {
  const values = new Map<string, number>();
  let norm = 0;
  for (const word of terms(text)) {
    const weight = idf.get(word);
    if (!weight) continue;
    values.set(word, weight);
    norm += weight ** 2;
  }
  for (const [word, weight] of values) values.set(word, weight / Math.sqrt(norm));
  return values;
}
const model = training.map(key => ({ key, centroid: vector(topics[key].vocabulary) }));

function inferTopic(signal: Signal, headline: string): Topic {
  // A typed market feed is stronger evidence than terms like "bankruptcy price".
  if (signal.kind === "measurement" || signal.kind === "system" ||
      ["flows", "whale", "stablecoin"].includes(signal.category)) return signal.category;
  if (/\bdepegs?\b/i.test(headline)) return "stablecoin";
  if (incident.test(headline) || /\b(?:data breach|cyberattack)\b/i.test(headline)) return "security";
  if(signal.category==="security"){
    if(signal.kind==="official"&&/\b(?:delistings?|migration)\b/i.test(headline)&&
      !/\b(?:outage|disruption|degraded|delays?|unavailable|maintenance|suspended)\b/i.test(headline))return "news";
    return "security";
  }
  // Distinguish the subject of a release from the institution publishing it.
  if(signal.source==="US Treasury OFAC"&&/\b(?:designations?|sanctions?)\b/i.test(headline))return "politics";
  if(/\b(?:bank(?:ing)? supervision|macroprudential|prudential standards?|appraisal requirements|consumer credit|final(?:izes?|ised)? (?:a )?rules?|regulatory requirements|approval of (?:an? )?application)\b/i.test(headline))return "regulation";
  if (/\b(?:regulat(?:or|ion)|enforcement actions?|sec|cftc)\b/i.test(headline) && !fundApproval.test(headline)) return "regulation";
  if (/\b(?:open interest|funding rate)\b/i.test(headline)) return "derivatives";
  if (/\b(?:white house|trade (?:deal|war))\b/i.test(headline)) return "politics";
  if (rateCut.test(headline) || rateHike.test(headline)) return "rates";
  if (/\b(?:pay growth|wage growth|average (?:weekly|hourly) earnings|consumer price index|producer price index|gdp|payrolls)\b/i.test(headline)) return "macro";
  if (/\bredemptions?\b/i.test(headline)&&!/\b(?:stablecoins?|usdt|usdc)\b/i.test(headline))return "flows";
  if (/\b(?:monetary policy|fomc|interest rates?|policy rates?)\b/i.test(headline))return "rates";
  if (signal.kind==="official"&&/\b(?:appointments?|appointed|reappointed|statistical notice|bank ?notes?|step(?:s|ping)? down|interview with|opening remarks|introductory remarks)\b/i.test(headline)) return "news";
  const words = vector(headline);
  // Do not turn generic introductory remarks into an economic data release.
  let topic: Topic = signal.category;
  if (signal.category === "macro" && /speeches|testimony/i.test(signal.source)) topic = "news";
  if (signal.category === "macro" && /finalists|contest/i.test(headline)) topic = "news";
  let best = 0.16;
  for (const { key, centroid } of model) {
    // Generic financial vocabulary such as "transfer", "backing" and "cut"
    // alone is insufficient evidence for these specialized assessments.
    if(key==="whale"&&!/\b(?:wallets?|whales?|on-?chain|blockchain|btc|bitcoin|eth|ethereum)\b/i.test(headline))continue;
    if(key==="stablecoin"&&!/\b(?:stablecoins?|peg|pegged|usdt|usdc|tether|dai|usd coin)\b/i.test(headline))continue;
    if(key==="rates"&&!/\b(?:rates?|monetary|easing|tightening|hawks?|hawkish|dovish|inflation target)\b/i.test(headline))continue;
    let similarity = 0;
    for (const [word, weight] of words) similarity += weight * (centroid.get(word) ?? 0);
    if (similarity > best) {
      best = similarity;
      topic = key;
    }
  }
  return topic;
}

const symbols: [RegExp, string][] = [
  [/\b(?:bitcoin|btc)\b/i, "BTC"], [/\b(?:ether|ethereum|eth)\b/i, "ETH"],
  [/\b(?:solana|sol)\b/i, "SOL"], [/\b(?:xrp|ripple)\b/i, "XRP"],
  [/\b(?:dogecoin|doge)\b/i, "DOGE"], [/\b(?:cardano|ada)\b/i, "ADA"],
  [/\b(?:usdt|tether)\b/i, "USDT"], [/\b(?:usdc|usd coin)\b/i, "USDC"],
  [/\bbnb\b/i, "BNB"], [/\b(?:avalanche|avax)\b/i, "AVAX"],
  [/\b(?:nasdaq|ndx)\b/i, "NASDAQ"], [/\b(?:s&p 500|spx)\b/i, "SPX"],
  [/\b(?:dollar index|dxy)\b/i, "DXY"], [/\b(?:gold|xau)\b/i, "XAU"],
  [/\b(?:crude|oil|wti|brent)\b/i, "Oil"], [/\b(?:euro|eur)\b/i, "EUR"],
  [/\b(?:yen|jpy)\b/i, "JPY"], [/\b(?:yuan|cny)\b/i, "CNY"],
  [/\b(?:sterling|gbp)\b/i, "GBP"], [/\b(?:dollar|usd)\b/i, "USD"],
];
function affected(signal: Signal, headline: string, topic: Topic) {
  if (topic === "health") return [];
  if (signal.assets?.length) return [...new Set(signal.assets)];
  const explicit = symbols.filter(([pattern]) => pattern.test(headline)).map(([, symbol]) => symbol);
  return explicit.length ? explicit : [...topics[topic].basket];
}

const rumor = /\b(?:rumou?rs?|rumou?red|unconfirmed|unverified|allegedly|alleged|allegations?|speculat(?:e|es|ion)|hearsay|reportedly|reports? (?:of|that)|sources say|debunked|hoax|fake news|false reports?)\b/i;
const tentative = /\b(?:might|could|would|if|likely|considering|possible|potential(?:ly)?|under investigation|plans? to|propos\w*|forecasts?|expects?|expected|predic\w*|investigating|preliminary|claim(?:s|ed)? that)\b|\?|\bmay (?:be|have|cause|announce|rise|fall|impact|change|cut|raise|hike|impose|ban|approve)\b/i;
const negation = /\b(?:no|not|never|rejects?|denies|denied|deny|rules? out|ruled out|without|averts?|avoids?|unlikely)\b|n['’]t\b/i;
function evidence(signal: Signal, text: string): Assessment["status"] {
  if (signal.kind === "social" || rumor.test(text)) return "unconfirmed";
  if (signal.kind === "measurement" || signal.kind === "system") return "confirmed";
  if (signal.kind === "report" || tentative.test(text) || negation.test(text)) return "developing";
  return "confirmed";
}

const rateCut = /\b(?:(?:cuts?|lower(?:s|ed)?|reduc(?:es?|ed)) (?:the |its )?(?:key |interest |policy )?rates?|rate cuts?)\b/i;
const rateHike = /\b(?:(?:hikes?|rais(?:es?|ed)) (?:the |its )?(?:key |interest |policy )?rates?|rate hikes?)\b/i;
const incident = /\b(?:hack(?:ed)?|exploited|exploit|insolven(?:t|cy)|bankruptcy|stolen|drained|(?:halts?|freezes?|suspends?) withdrawals|withdrawals (?:halted|frozen|suspended)|debt default)\b/i;
const shock = /\b(?:depegs?|invasion|emergency rate)\b/i;
const fundApproval = /\b(?:approves? (?:a |the )?(?:spot )?(?:bitcoin |ethereum )?etfs?|etf approved)\b/i;
const major = /\b(?:cpi|ppi|gdp|nfp|payrolls|pce|consumer price index|fomc|rate decision|interest rates?|tariffs?|sanctions|etf approval|enforcement action|powell|ceasefire)\b/i;

function impact(signal: Signal, topic: Topic, headline: string, status: Assessment["status"]) {
  let score = topics[topic].points;
  if (signal.kind === "measurement") {
    const pct = Number(headline.match(/(\d+(?:\.\d+)?)%/)?.[1] ?? 0);
    if (topic === "price") {
      const multiplier = Number(headline.match(/(\d+(?:\.\d+)?)×/)?.[1] ?? 0);
      score += Math.min(60, Math.round(Math.max(pct * 15, multiplier * 4)));
    }
    if (topic === "derivatives") {
      if (/open interest/i.test(headline)) score += Math.min(50, Math.round(pct * 5));
      if (/funding rate/i.test(headline) && pct >= 0.1) score += 26;
    }
    if (topic === "stablecoin" && /peg deviation/i.test(headline)) {
      score += Math.min(55, Math.round(pct * 45));
    }
    if (topic === "liquidation") {
      // Older stored observations have no structured notional.
      const size = signal.notionalUsdt ?? Number(headline.match(/([\d.,]+) USD[TC]?\b/i)?.[1]?.replace(/,/g, "") ?? 0);
      if (!Number.isFinite(size) || size <= 0) return score;
      if (size >= 1_000_000) score += 25;
      if (size >= 10_000_000) score += 18;
    }
  } else if (signal.kind !== "system") {
    if (incident.test(headline) || shock.test(headline)) score = 95;
    else if (rateCut.test(headline) || rateHike.test(headline)) score = 84;
    else if (major.test(headline) || fundApproval.test(headline)) score = Math.max(70, score);
    if (status === "confirmed") score += 5;
    if (status === "unconfirmed") score -= 15;
    if (negation.test(headline) || tentative.test(headline)) score = Math.min(60, score - 22);
  }
  return Math.min(100, Math.max(0, score));
}

// Conditional implications for risk assets. A quote move by itself is not a forecast.
function implication(signal: Signal, text: string, status: Assessment["status"]): Assessment["direction"] {
  if (signal.kind === "system" || status === "unconfirmed") return "neutral";
  if (signal.kind === "measurement") return signal.category === "price" ? "neutral" : "mixed";
  const bullish = rateCut.test(text) || fundApproval.test(text) || /\blifts? (?:the )?ban\b/i.test(text);
  const bearish = rateHike.test(text) || incident.test(text) || /\b(?:depegs?|invasion)\b/i.test(text) || /\b(?:imposes? tariffs?|bans? trading)\b/i.test(text);
  if (bullish && bearish) return "mixed";
  return bullish ? "bullish" : bearish ? "bearish" : "neutral";
}

// Only describe explicit cues. Always distinguish publisher claims from measurements.
function explain(signal: Signal, headline: string, status: Assessment["status"], topic: Topic) {
  if (signal.kind === "system") return "A monitoring check reported a change in source availability.";
  if (signal.kind === "measurement") {
    if (status === "unconfirmed") return "The data source observed activity that still requires confirmation.";
    if (/peg deviation/i.test(headline)) return "The latest quote differs from the peg on the reporting venue.";
    if (/returned within/i.test(headline)) return "The latest quote moved back near the peg on the reporting venue.";
    if (topic === "liquidation") return "The venue reported a forced closure. The amount is estimated position value.";
    if (topic === "whale") return "The reporting network recorded a large transfer.";
    if (/quote volume/i.test(headline)) return "The latest trading volume exceeded the recent average.";
    if (/open interest/i.test(headline)) return "The outstanding size of perpetual positions changed on this venue.";
    if (/funding rate/i.test(headline)) return "An indicative perpetual funding rate crossed a monitoring threshold.";
    return `A data source flagged a change in ${topics[topic].subject}.`;
  }
  if (headline.startsWith("Ethereum reorganization removed log")) return "An earlier Ethereum log was removed. Its transaction may appear in a later block.";
  if (topic === "flows" && headline.includes("-labeled address")) return "A transfer involved an address provisionally associated with an exchange.";
  const source = evidenceText[status];
  if (status !== "unconfirmed" && !tentative.test(headline) && !negation.test(headline)) {
    const cut = rateCut.test(headline);
    const hike = rateHike.test(headline);
    if (cut !== hike) return `${source} mentions a rate ${cut ? "cut" : "increase"}.`;
    if (fundApproval.test(headline)) return `${source} mentions an ETF approval.`;
  }
  return `${source} may be relevant to ${topics[topic].subject}.`;
}

const evidenceText = {
  unconfirmed: "An unverified claim or social post",
  developing: "A developing report",
  confirmed: "A primary-source release",
};

export function classify(signal: Signal): Assessment {
  const headline = signal.headline.slice(0, 1000).normalize("NFKC");
  const text = headline + " " + (signal.detail ?? "").slice(0, 1500);
  const topic = inferTopic(signal, headline);
  const status = evidence(signal, text);
  const score = impact(signal, topic, headline, status);
  const exchangeAddress = topic === "flows" && headline.includes("-labeled address");
  return {
    explanation: explain(signal, headline, status, topic),
    why: exchangeAddress ? "A transfer can affect venue liquidity. It may be internal and does not prove a purchase or sale." : topics[topic].why,
    assets: affected(signal, headline, topic),
    score,
    severity: score >= 85 ? "critical" : score >= 65 ? "high" : score >= 40 ? "moderate" : "early-signal",
    direction: negation.test(text) || tentative.test(text) ? "neutral" : implication(signal, headline, status),
    confidence: status === "confirmed" ? "high" : status === "developing" ? "medium" : "low",
    status,
  };
}

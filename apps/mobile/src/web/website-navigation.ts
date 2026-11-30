export const ALPHA_TRADERS_WEB_ORIGIN = "https://www.alphatraders.co.il";
export const MAX_WEBSITE_NAVIGATION_URL_LENGTH = 4_096;

const ALPHA_TRADERS_WEB_HOSTS = new Set([
  "alphatraders.co.il",
  "www.alphatraders.co.il",
]);

const EMBEDDED_AUTH_HOSTS = new Set([
  "discord.com",
  "www.discord.com",
]);

const EXTERNAL_SCHEMES = new Set([
  "mailto:",
  "sms:",
  "tel:",
  "whatsapp:",
]);

export type WebsiteNavigationDecision = "allow" | "external" | "block";

export type WebsiteNavigationRequest = {
  url: string;
  isTopFrame?: boolean;
  navigationType?: string;
};

export function isTrustedWebsiteDocumentUrl(rawUrl: string) {
  if (rawUrl.length > MAX_WEBSITE_NAVIGATION_URL_LENGTH) return false;
  try {
    const parsed = new URL(rawUrl);
    return parsed.protocol === "https:"
      && parsed.port === ""
      && parsed.username === ""
      && parsed.password === ""
      && ALPHA_TRADERS_WEB_HOSTS.has(parsed.hostname);
  } catch {
    return false;
  }
}

function isTrustedWebsiteBlobUrl(rawUrl: string) {
  if (!rawUrl.startsWith("blob:")) return false;
  return isTrustedWebsiteDocumentUrl(rawUrl.slice("blob:".length));
}

export function websiteNavigationDecision(rawUrl: string): WebsiteNavigationDecision {
  if (rawUrl.length > MAX_WEBSITE_NAVIGATION_URL_LENGTH) return "block";
  const value = rawUrl.trim();
  if (!value) return "block";
  if (value === "about:blank") return "allow";
  if (value.startsWith("blob:")) return isTrustedWebsiteBlobUrl(value) ? "allow" : "block";
  // A data document has no trustworthy origin and could impersonate the
  // first-party native bridge. Inline images are not navigation requests.
  if (value.startsWith("data:")) return "block";

  let parsed: URL;
  try {
    parsed = new URL(value);
  } catch {
    return "block";
  }

  if (EXTERNAL_SCHEMES.has(parsed.protocol)) return "external";
  if (parsed.protocol !== "https:") return "block";
  if (parsed.username || parsed.password || parsed.port) return "block";
  // Charts are rendered by Alpha Traders. Never hand old chart links to a
  // browser, including target=_blank requests and Android's metadata-free path.
  if (parsed.hostname === "tradingview.com" || parsed.hostname.endsWith(".tradingview.com")) return "block";
  if (isTrustedWebsiteDocumentUrl(value)) return "allow";
  if (EMBEDDED_AUTH_HOSTS.has(parsed.hostname)) return "allow";
  return "external";
}

/** Subframe loads must never launch another app or become a trusted document. */
export function websiteRequestNavigationDecision(request: WebsiteNavigationRequest): WebsiteNavigationDecision {
  const decision = websiteNavigationDecision(request.url);
  if (request.isTopFrame === false) {
    if (decision === "allow") return "allow";
    if (decision === "block") return "block";
    return "block";
  }
  // iOS reports navigation type; Android reports neither it nor isTopFrame.
  // Keep explicit external links working, without opening automatic redirects.
  if (decision === "external" && request.navigationType && request.navigationType !== "click") return "block";
  return decision;
}

export function trustedWebsiteResumeUrl(rawUrl: string | null | undefined, locale: "ar" | "en") {
  const fallback = `${ALPHA_TRADERS_WEB_ORIGIN}/${locale}`;
  if (!rawUrl) return fallback;
  if (rawUrl.length > MAX_WEBSITE_NAVIGATION_URL_LENGTH) return fallback;

  try {
    const parsed = new URL(rawUrl, ALPHA_TRADERS_WEB_ORIGIN);
    if (!isTrustedWebsiteDocumentUrl(parsed.toString())) return fallback;
    if (!/^\/(?:ar|en)(?:\/|$)/.test(parsed.pathname)) return fallback;
    if (parsed.pathname.startsWith("/api/")) return fallback;
    return `${ALPHA_TRADERS_WEB_ORIGIN}${parsed.pathname}${parsed.search}${parsed.hash}`;
  } catch {
    return fallback;
  }
}

export function trustedWebsiteReturnPath(rawUrl: string) {
  if (rawUrl.length > MAX_WEBSITE_NAVIGATION_URL_LENGTH) return null;
  try {
    const parsed = new URL(rawUrl);
    if (!isTrustedWebsiteDocumentUrl(parsed.toString())) return null;
    if (!/^\/(?:ar|en)(?:\/|$)/.test(parsed.pathname) || parsed.pathname.startsWith("/api/")) return null;
    return `${parsed.pathname}${parsed.search}${parsed.hash}`;
  } catch {
    return null;
  }
}

/** Keep native refresh gestures from taking over the Trade Room chat scroller. */
export function isTrustedWebsiteTradeRoomUrl(rawUrl: string | null | undefined) {
  if (!rawUrl || !isTrustedWebsiteDocumentUrl(rawUrl)) return false;
  const pathname = new URL(rawUrl).pathname;
  return /^\/(?:ar|en)\/trade-room(?:\/[^/]+)?\/?$/.test(pathname);
}


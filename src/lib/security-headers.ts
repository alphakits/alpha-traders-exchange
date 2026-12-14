export type SecurityHeader = {
  key: string;
  value: string;
};

/**
 * Brand artwork is intentionally reusable by email image proxies, app-store
 * crawlers, social previews, and marketplace integrations. Keep the default
 * same-site resource policy everywhere else while explicitly allowing these
 * public, non-sensitive assets to render cross-origin.
 */
export function buildPublicBrandAssetHeaders(): SecurityHeader[] {
  return [
    { key: "Access-Control-Allow-Origin", value: "*" },
    { key: "Cross-Origin-Resource-Policy", value: "cross-origin" },
  ];
}

/** Allow reviewed public course documents inside first-party lesson pages. */
export function buildPublicCourseDocumentHeaders(input: { isProduction: boolean }): SecurityHeader[] {
  const policy = buildSecurityHeaders(input).find((header) => header.key === "Content-Security-Policy")!.value;
  return [
    { key: "X-Frame-Options", value: "SAMEORIGIN" },
    { key: "Content-Security-Policy", value: policy.replace("frame-ancestors 'none'", "frame-ancestors 'self'") },
  ];
}

export function buildSecurityHeaders(input: { isProduction: boolean }): SecurityHeader[] {
  const contentSecurityPolicy = [
    "default-src 'self'",
    // Next.js currently emits framework-owned inline bootstrap scripts. Keep
    // script elements compatible while independently blocking HTML event
    // handler attributes such as onclick, which are a common XSS target.
    "script-src 'self' 'unsafe-inline'",
    "script-src-attr 'none'",
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data: blob: https:",
    "font-src 'self' data:",
    "connect-src 'self' https: wss://data-stream.binance.vision",
    "media-src 'self' https: blob:",
    "frame-src 'self'",
    "frame-ancestors 'none'",
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self'",
    ...(input.isProduction ? ["upgrade-insecure-requests"] : []),
  ].join("; ");

  return [
    { key: "X-DNS-Prefetch-Control", value: "on" },
    { key: "X-Content-Type-Options", value: "nosniff" },
    { key: "X-Frame-Options", value: "DENY" },
    // Disable the obsolete reflective-XSS filter; the CSP above is the
    // authoritative browser protection and avoids legacy filter quirks.
    { key: "X-XSS-Protection", value: "0" },
    { key: "X-Permitted-Cross-Domain-Policies", value: "none" },
    { key: "Cross-Origin-Opener-Policy", value: "same-origin-allow-popups" },
    { key: "Cross-Origin-Resource-Policy", value: "same-site" },
    { key: "Origin-Agent-Cluster", value: "?1" },
    { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
    { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=(), payment=()" },
    {
      key: "Strict-Transport-Security",
      value: "max-age=63072000; includeSubDomains; preload",
    },
    { key: "Content-Security-Policy", value: contentSecurityPolicy },
  ];
}

/** Browser capability only; trade eligibility and participant identity are checked by the server. */
export function buildTradeRoomLocationHeaders(): SecurityHeader[] {
  return [{ key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=(self), payment=()" }];
}

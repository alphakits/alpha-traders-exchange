import { PRIVATE_SEARCH_ROUTE_NAMES } from "./src/lib/seo-indexing";
import type { NextConfig } from "next";
import createNextIntlPlugin from "next-intl/plugin";
import { isProductionSecurityRuntime } from "./src/lib/runtime-safety";
import { buildPublicBrandAssetHeaders, buildPublicCourseDocumentHeaders, buildSecurityHeaders, buildTradeRoomLocationHeaders } from "./src/lib/security-headers";

const withNextIntl = createNextIntlPlugin("./src/i18n/request.ts");
const isDev = process.env.NODE_ENV !== "production";

const securityHeaders = buildSecurityHeaders({ isProduction: isProductionSecurityRuntime() });

const nextConfig: NextConfig = {
  // Keep canonical, hreflang, ownership and social tags in the initial head.
  // Streaming metadata can leave these in the body for ordinary browsers.
  htmlLimitedBots: /.*/,
  serverExternalPackages: ["discord.js"],
  transpilePackages: ["@alpha-traders/contracts", "@alpha-traders/design-tokens"],
  // Keep development artifacts separate from production build artifacts.
  // This prevents dev-server module resolution failures when `.next` is cleaned or reused by other workflows.
  distDir: isDev ? ".next-dev" : ".next",
  outputFileTracingRoot: process.cwd(),
  images: {
    formats: ["image/avif", "image/webp"],
    qualities: [75, 85],
    minimumCacheTTL: 31536000,
  },
  experimental: {
    // Disabled to avoid intermittent missing-vendor-chunk errors in development.
    // Keep static export writes deterministic. With multiple export workers,
    // Next can recreate `.next/export/500.html` while the parent process removes
    // the temporary directory, intermittently failing an otherwise valid build
    // with ENOTEMPTY after every page has been generated. The production-build
    // wrapper also gives that exact generated-directory cleanup a bounded retry.
    cpus: 1,
  },
  // Some Apple clients probe conventional icon paths before parsing page metadata.
  async rewrites() {
    return ["apple-touch-icon","apple-touch-icon-precomposed","apple-touch-icon-240x240","apple-touch-icon-240x240-precomposed"]
      .map(name => ({ source: "/" + name + ".png", destination: "/icon.png" }));
  },
  // Redirect legacy discovery links before Next streams the document.
  async redirects() {
    return [
      { source: "/he", destination: "/he/start", permanent: true },
      ...["ar", "en", "he"].flatMap(locale =>
        ["usdt-ils", "p2p-usdt-israel"].map(alias => ({
          source: `/${locale}/${alias}`,
          destination: `/${locale}/buy-usdt-israel`,
          permanent: true,
        })),
      ),
    ];
  },
  async headers() {
    return [
      {
        source: "/:path*",
        headers: securityHeaders,
      },
      ...["/api/:path*", ...[...PRIVATE_SEARCH_ROUTE_NAMES, "u"].map(route => "/:locale(ar|en)/" + route + "/:path*")].map(source => ({
        source,
        headers: [{ key: "X-Robots-Tag", value: "noindex, nofollow, nosnippet, noimageindex" }],
      })),
      { source: "/:locale(ar|en)/trade-room/:path*", headers: buildTradeRoomLocationHeaders() },
      // Long-lived immutable cache for public images (fingerprinted by content in most CDNs)
      {
        source: "/images/:path*",
        headers: [
          { key: "Cache-Control", value: "public, max-age=31536000, immutable" },
        ],
      },
      {
        source: "/images/brand/:path*",
        headers: buildPublicBrandAssetHeaders(),
      },
      {
        source: "/uploads/:path*",
        headers: [
          { key: "Cache-Control", value: "public, max-age=604800, stale-while-revalidate=86400, stale-if-error=604800" },
        ],
      },
      {
        source: "/files/:path*",
        headers: [
          { key: "Cache-Control", value: "public, max-age=604800, stale-while-revalidate=86400, stale-if-error=604800" },
        ],
      },
      // Only trusted, public course documents may be framed by our own lessons.
      {
        source: "/files/course/pdfs/:path*",
        headers: buildPublicCourseDocumentHeaders({ isProduction: isProductionSecurityRuntime() }),
      },
      {
        source: "/files/course/academy-course-notes.html",
        headers: buildPublicCourseDocumentHeaders({ isProduction: isProductionSecurityRuntime() }),
      },
    ];
  },
  webpack: (config) => {
    // Exclude the runtime data directory from HMR watching.
    // Without this, every DB write (login, session creation, etc.) triggers
    // a Fast Refresh rebuild that interrupts async JS execution in the browser.
    if (process.env.NODE_ENV !== "production") {
      config.cache = false;
    }
    config.watchOptions = {
      ...config.watchOptions,
      ignored: [
        ...(Array.isArray(config.watchOptions?.ignored) ? config.watchOptions.ignored : []),
        // The glob list replaces Next's default RegExp. Watching emitted
        // manifests would trigger another client build on every dev build.
        "**/.next-dev/**",
        "**/.next/**",
        "**/.git/**",
        "**/node_modules/**",
        "**/data/alpha-exchange-db.json",
        "**/data/alpha-exchange-db.json.*.tmp",
        "**/data/alpha-exchange-evidence/**",
        "**/tmp/marketplace-email-attempts*.jsonl",
      ],
    };
    return config;
  },
};

export default withNextIntl(nextConfig);

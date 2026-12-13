/* Local preview only. Loaded before Next and inherited by its worker processes. */
/* eslint-disable @typescript-eslint/no-require-imports -- Node --require loads this CommonJS guard synchronously. */
const net = require("node:net");
const http = require("node:http");
const fs = require("node:fs");
const path = require("node:path");
const { syncBuiltinESMExports } = require("node:module");
/* eslint-enable @typescript-eslint/no-require-imports */

if (process.env.ALPHA_USDT_OFFLINE_PREVIEW !== "1" || process.env.VERCEL || process.env.VERCEL_ENV
  || process.env.RAILWAY_PROJECT_ID || process.env.RAILWAY_ENVIRONMENT_ID) {
  throw new Error("The offline network guard requires the isolated local preview launcher.");
}

if (!globalThis.__alphaUsdtOfflineNetworkGuard) {
  globalThis.__alphaUsdtOfflineNetworkGuard = true;
  const local = (host) => ["localhost", "127.0.0.1", "::1", "[::1]"].includes(String(host).toLowerCase());
  const denied = () => Object.assign(new Error("External networking is disabled in the USDT offline preview."), { code: "USDT_OFFLINE_NETWORK_BLOCKED" });
  const originalConnect = net.Socket.prototype.connect;
  net.Socket.prototype.connect = function (...args) {
    const first = args[0];
    // Node normalizes connect arguments into an array in some built-in clients.
    const options = Array.isArray(first) ? first[0] : typeof first === "object" ? first : null;
    if (options?.path || (typeof first === "string" && !/^\d+$/.test(first))) {
      throw denied();
    }
    const host = options?.host ?? (typeof args[1] === "string" ? args[1] : "localhost");
    if (!local(host)) throw denied();
    return originalConnect.apply(this, args);
  };
  syncBuiltinESMExports();

  // This marker exists only in a process loaded through this network guard.
  // Fixture helpers refuse generic test-enabled servers without these guards.
  const originalEmit = http.Server.prototype.emit;
  // Test-only receiver observation: WebKit does not expose native beacon bodies
  // through request.postDataJSON(). Capture the actual bytes without consuming
  // the stream early or changing the application's response/delivery behavior.
  const analytics = { enabled: false, records: [], dropped: 0, problems: 0 };
  const observeAnalytics = (request, response) => {
    if (!analytics.enabled || request.method !== "POST" || request.url !== "/api/analytics/trade-room") return;
    if (analytics.records.length >= 64) { analytics.dropped++; return; }
    const record = { body: "", bodyBytes: 0, capturedBytes: 0, truncated: false,
      ended: false, aborted: false, finished: false, status: null };
    analytics.records.push(record);
    const chunks = [];
    const originalRequestEmit = request.emit;
    request.emit = function (name, ...values) {
      try {
        if (name === "data") {
          const chunk = Buffer.isBuffer(values[0]) ? values[0] : Buffer.from(values[0]);
          record.bodyBytes += chunk.length;
          const remaining = Math.max(0, 1024 - record.capturedBytes);
          if (remaining) { const kept = chunk.subarray(0, remaining); chunks.push(kept); record.capturedBytes += kept.length; }
          record.truncated = record.bodyBytes > record.capturedBytes;
        } else if (name === "end") {
          record.ended = true;
          record.body = Buffer.concat(chunks).toString("utf8");
        } else if (name === "aborted") record.aborted = true;
      } catch { analytics.problems++; }
      return originalRequestEmit.call(this, name, ...values);
    };
    response.once("finish", () => { record.finished = true; record.status = response.statusCode; });
  };
  const quoteScenarios = process.env.ALPHA_USDT_OFFLINE_QUOTE_SCENARIOS === "1";
  const quoteFile = path.join(process.env.TMPDIR, "usdt-offline-quote.json");
  const originalSetHeader = http.ServerResponse.prototype.setHeader;
  http.ServerResponse.prototype.setHeader = function (name, value) {
    if (String(name).toLowerCase() === "content-security-policy" && typeof value === "string") {
      value = value.replace(/connect-src[^;]*/, "connect-src 'self' ws://127.0.0.1:* ws://localhost:*")
        .replace(/img-src[^;]*/, "img-src 'self' data: blob:").replace(/media-src[^;]*/, "media-src 'self' blob:");
      // Next dev's refresh loader evaluates its own bundle. This exception is
      // confined to this isolated process; production source CSP stays intact.
      if (process.env.NODE_ENV === "development") value = value.replace("script-src 'self' 'unsafe-inline'", "script-src 'self' 'unsafe-inline' 'unsafe-eval'");
    }
    return originalSetHeader.call(this, name, value);
  };
  http.Server.prototype.emit = function (event, ...args) {
    if (event === "request" && args[0]?.url === "/__usdt-offline-analytics") {
      const [request, response] = args;
      const safe = request.headers["x-alpha-test-support"] === "enabled"
        && process.env.ALPHA_E2E_TEST_SUPPORT === "1" && process.env.ALPHA_E2E_LOOPBACK_ONLY === "1"
        && process.env.ALPHA_EXCHANGE_FORCE_INMEMORY_REPOSITORY === "1"
        && process.env.ALPHA_USDT_REQUEST_EMAIL_DELIVERY_ENABLED === "0";
      const valid = safe && ["GET", "POST", "DELETE"].includes(request.method);
      if (valid && request.method !== "GET") {
        analytics.enabled = request.method === "POST";
        analytics.records = []; analytics.dropped = 0; analytics.problems = 0;
      }
      response.writeHead(valid ? 200 : 404, { "Content-Type": "application/json", "Cache-Control": "no-store" });
      response.end(JSON.stringify(valid ? { kind: "alpha-usdt-offline-analytics-v1", ...analytics } : { error: "Not found." }));
      return true;
    }
    if (event === "request") observeAnalytics(args[0], args[1]);
    if (event === "request" && args[0]?.method === "GET" && args[0]?.url === "/__usdt-offline-health") {
      const safe = process.env.ALPHA_EXCHANGE_FORCE_INMEMORY_REPOSITORY === "1"
        && process.env.ALPHA_USDT_REQUEST_EMAIL_DELIVERY_ENABLED === "0";
      args[1].writeHead(safe ? 200 : 503, { "Content-Type": "application/json", "Cache-Control": "no-store" });
      args[1].end(JSON.stringify({ kind: "alpha-usdt-offline-preview-v1", isolated: safe, externalNetworkBlocked: true, quoteScenarios }));
      return true;
    }
    // Only the explicitly opted-in test launcher exposes this fixture. It is
    // absent from the application bundle and from the user's normal preview.
    // A shared file keeps Next's server/worker synthetic quotes consistent.
    if (event === "request" && quoteScenarios && args[0]?.url?.startsWith("/__usdt-offline-quote?")) {
      const [request, response] = args;
      const query = new URL(request.url, "http://localhost").searchParams;
      const price = query.get("price"); const mode = query.get("mode");
      const safe = request.method === "PUT" && request.headers["x-alpha-test-support"] === "enabled"
        && process.env.ALPHA_EXCHANGE_FORCE_INMEMORY_REPOSITORY === "1"
        && process.env.ALPHA_USDT_REQUEST_EMAIL_DELIVERY_ENABLED === "0";
      const valid = price !== null && /^\d{1,2}(?:\.\d{1,6})?$/.test(price) && Number(price) > 0
        && ["live", "unavailable", "stale"].includes(mode);
      if (safe && valid) fs.writeFileSync(quoteFile, JSON.stringify({ price: Number(price), mode }), "utf8");
      response.writeHead(!safe ? 404 : valid ? 200 : 400, { "Content-Type": "application/json", "Cache-Control": "no-store" });
      response.end(JSON.stringify({ ok: safe && valid }));
      return true;
    }
    return originalEmit.call(this, event, ...args);
  };

  // The market ribbon requests one ordered basket of public 24h tickers.
  // Match its exact GET and keep every other external request blocked.
  const tickerPrices = {
    BTCUSDT: "90000", ETHUSDT: "3000", BNBUSDT: "600", XRPUSDT: "1.50",
    SOLUSDT: "100", TRXUSDT: "0.20", HYPEUSDT: "30", ZECUSDT: "40",
    DOGEUSDT: "0.10", LINKUSDT: "15", ADAUSDT: "0.40", XLMUSDT: "0.20",
    BCHUSDT: "400", NEARUSDT: "2", LTCUSDT: "80",
  };
  const tickerUrl = new URL("https://data-api.binance.vision/api/v3/ticker/24hr");
  tickerUrl.searchParams.set("symbols", JSON.stringify(Object.keys(tickerPrices)));

  const originalFetch = globalThis.fetch;
  globalThis.fetch = async (input, init) => {
    const url = new URL(typeof input === "string" || input instanceof URL ? input : input.url);
    if (url.href === tickerUrl.href && (init?.method ?? input?.method ?? "GET").toUpperCase() === "GET") {
      const closeTime = Date.now();
      return Response.json(Object.entries(tickerPrices).map(([symbol, lastPrice]) => ({
        symbol, lastPrice, priceChangePercent: "0", closeTime,
      })));
    }
    if (url.href === "https://usdt-offline.invalid/quote") {
      const quote = quoteScenarios && fs.existsSync(quoteFile)
        ? JSON.parse(fs.readFileSync(quoteFile, "utf8")) : { price: 3.30, mode: "live" };
      if (quote.mode === "unavailable") return Response.json({ error: "Synthetic provider unavailable" }, { status: 503 });
      return Response.json({ base: "USD", quote: "ILS", symbol: "WISE:USDILS", price: quote.price,
        quotedAt: new Date(Date.now() - (quote.mode === "stale" ? 24 * 3600_000 : 0)).toISOString(), marketState: "open" });
    }
    if (!local(url.hostname) || !["http:", "https:"].includes(url.protocol)) throw denied();
    return originalFetch(input, init);
  };
}

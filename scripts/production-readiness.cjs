"use strict";

// This file is loaded directly by the CommonJS Railway entrypoint.
const http = process.getBuiltinModule("node:http");
const tls = process.getBuiltinModule("node:tls");

// No visitor-controlled headers, target, request body, redirect or credentials.
// The public host is supplied by the already validated deployment configuration.
function probe(hostname, port = 8080, timeoutMs = 36_000) {
  return new Promise((resolve) => {
    const req = http.get({
      host: "127.0.0.1", port, path: "/api/health", agent: false,
      headers: { Host: hostname, "X-Forwarded-Proto": "https", Accept: "application/json" },
      signal: AbortSignal.timeout(timeoutMs),
    }, (res) => {
      let body = "";
      res.setEncoding("utf8");
      res.on("error", () => resolve(false));
      res.on("data", (chunk) => {
        if (body.length + chunk.length > 4096) { resolve(false); res.destroy(); return; }
        body += chunk;
      });
      res.on("end", () => {
        try {
          const value = JSON.parse(body);
          resolve(res.complete && res.statusCode === 200 && value?.status === "ok" && value?.checks?.database === "ok");
        } catch { resolve(false); }
      });
    });
    req.on("error", () => resolve(false));
  });
}

// Readiness is a rollout gate, not a reason to kill a live process and lose
// its last verified screening data when an upstream service is degraded.
function startReadiness(hostname, check = probe, schedule = setTimeout) {
  let promoted = false;
  let previous;
  let stopped = false;
  let timer;
  async function run() {
    let ok = false;
    try {
      ok = await check(hostname);
    } catch { /* fail closed and retry */ }
    if (stopped) return;
    if (previous !== ok) {
      if (ok) console.info("alpha_entry_readiness healthy");
      else console.warn("alpha_entry_readiness unavailable");
    }
    previous = ok;
    promoted ||= ok;
    timer = schedule(run, ok ? 300_000 : (promoted ? 30_000 : 5_000));
    timer.unref();
  }
  void run();
  return {
    ready: () => promoted && !stopped,
    stop() { stopped = true; clearTimeout(timer); },
  };
}

function certificateState(validTo, now = Date.now()) {
  const ms = Date.parse(validTo) - now;
  if (!Number.isFinite(ms) || ms <= 0) return "invalid";
  return ms <= 14 * 86400_000 ? "expires_soon" : "healthy";
}

function startCertificateWatch() {
  const run = () => {
    for (const host of ["www.alphatraders.co.il", "alphatraders.co.il"]) {
      const conn = tls.connect({host, port: 443, servername: host, rejectUnauthorized: true});
      conn.setTimeout(8000, () => conn.destroy(new Error("timeout")));
      conn.once("error", () => console.warn("alpha_tls_check unavailable", host));
      conn.once("secureConnect", () => {
        const expiry = conn.getPeerCertificate().valid_to;
        const state = certificateState(expiry);
        console[state === "healthy" ? "info" : "warn"]("alpha_tls_check", state, host, expiry);
        conn.destroy();
      });
    }
  };
  run();
  const interval = setInterval(run, 6 * 3600_000);
  interval.unref();
  return () => clearInterval(interval);
}

module.exports = { probe, startReadiness, certificateState, startCertificateWatch };

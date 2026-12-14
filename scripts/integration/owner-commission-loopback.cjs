// Network isolation for the real production server in the PostgreSQL browser
// test. It retains production authorization, storage readiness and CSP rules.
/* eslint-disable @typescript-eslint/no-require-imports -- Node preloads this file before Next. */
const net = require("node:net");
/* eslint-enable @typescript-eslint/no-require-imports */
const local = host => ["localhost", "127.0.0.1", "::1", "[::1]"].includes(String(host).toLowerCase());
const denied = () => new Error("External networking is disabled in this PostgreSQL browser test");
const connect = net.Socket.prototype.connect;
net.Socket.prototype.connect = function (...args) {
  const first = Array.isArray(args[0]) ? args[0][0] : args[0];
  const host = typeof first === "object" ? first.host ?? first.hostname : typeof args[1] === "string" ? args[1] : undefined;
  if (host && !local(host)) throw denied();
  return connect.apply(this, args);
};
const fetchLocal = globalThis.fetch;
globalThis.fetch = (input, init) => {
  const url = new URL(typeof input === "string" || input instanceof URL ? input : input.url);
  if (!local(url.hostname) || !["http:", "https:"].includes(url.protocol)) return Promise.reject(denied());
  return fetchLocal(input, init);
};

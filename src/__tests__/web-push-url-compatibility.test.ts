// @vitest-environment node
import { createECDH, createPublicKey, randomBytes, verify } from "node:crypto";
import { EventEmitter } from "node:events";
import type { ClientRequest, IncomingMessage } from "node:http";
import type { RequestOptions } from "node:https";
import { createRequire } from "node:module";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const require = createRequire(path.join(process.cwd(), "package.json"));
const https = require("node:https") as typeof import("node:https");
const legacyUrl = require("node:url") as typeof import("node:url");
const webpush = require("web-push") as typeof import("web-push");
const ece = require("http_ece") as { decrypt(body: Buffer, options: Record<string, unknown>): Buffer };
const vapid = { ...webpush.generateVAPIDKeys(), subject: "mailto:synthetic-push@example.invalid" };
const receiver = createECDH("prime256v1");
receiver.generateKeys();
const auth = randomBytes(16);
const subscription = (endpoint: string) => ({
  endpoint,
  keys: { p256dh: receiver.getPublicKey().toString("base64url"), auth: auth.toString("base64url") },
});

let parse: ReturnType<typeof vi.spyOn>;
let calls: { options: RequestOptions; chunks: Buffer[] }[];
beforeEach(() => {
  calls = [];
  parse = vi.spyOn(legacyUrl, "parse");
  // Capture the real library's HTTPS request without opening a socket.
  vi.spyOn(https, "request").mockImplementation(((options: RequestOptions, callback: (response: IncomingMessage) => void) => {
    const request = new EventEmitter();
    const chunks: Buffer[] = [];
    calls.push({ options, chunks });
    Object.assign(request, {
      write(chunk: Uint8Array) { chunks.push(Buffer.from(chunk)); return true; },
      end() {
        queueMicrotask(() => {
          const response = Object.assign(new EventEmitter(), { statusCode: 201, headers: {} });
          callback(response as IncomingMessage);
          response.emit("end");
        });
        return request;
      },
    });
    return request as ClientRequest;
  }) as typeof https.request);
});
afterEach(() => vi.restoreAllMocks());

function verifiedClaims(authorization: string) {
  const token = /(?:\bt=|^WebPush )([^,\s]+)/.exec(authorization)?.[1];
  expect(token).toBeTruthy();
  const [header, payload, signature] = token!.split(".");
  const point = Buffer.from(vapid.publicKey, "base64url");
  const key = createPublicKey({ format: "jwk", key: {
    kty: "EC", crv: "P-256", x: point.subarray(1, 33).toString("base64url"), y: point.subarray(33).toString("base64url"),
  } });
  expect(verify("sha256", Buffer.from(`${header}.${payload}`), { key, dsaEncoding: "ieee-p1363" }, Buffer.from(signature, "base64url"))).toBe(true);
  return JSON.parse(Buffer.from(payload, "base64url").toString("utf8")) as { aud: string; sub: string; exp: number };
}

describe("web-push WHATWG URL compatibility", () => {
  it.each([
    { endpoint: "https://fcm.googleapis.com/fcm/send/a%2Fb?token=a%2Bb&repeat=1&repeat=2", audience: "https://fcm.googleapis.com", port: "", path: "/fcm/send/a%2Fb?token=a%2Bb&repeat=1&repeat=2" },
    { endpoint: "https://updates.push.services.mozilla.com:443/wpush/v2/a%2Fb?q=%2F", audience: "https://updates.push.services.mozilla.com", port: "", path: "/wpush/v2/a%2Fb?q=%2F" },
    // The dependency supports explicit ports; the application independently rejects non-default ports.
    { endpoint: "https://push.example.invalid:8443/send/a%2Fb?x=1", audience: "https://push.example.invalid:8443", port: "8443", path: "/send/a%2Fb?x=1" },
  ])("preserves signed audience and encoded HTTPS routing for $endpoint", async ({ endpoint, audience, port, path: expectedPath }) => {
    const details = webpush.generateRequestDetails(subscription(endpoint), undefined, { vapidDetails: vapid });
    const claims = verifiedClaims(String(details.headers.Authorization));
    expect(claims).toMatchObject({ aud: audience, sub: vapid.subject });
    expect(claims.exp).toBeGreaterThan(Date.now() / 1000);
    await expect(webpush.sendNotification(subscription(endpoint), undefined, { vapidDetails: vapid, TTL: 3600, timeout: 5000, urgency: "high" })).resolves.toMatchObject({ statusCode: 201 });
    expect(calls).toHaveLength(1);
    expect(calls[0].options).toMatchObject({ hostname: new URL(endpoint).hostname, port, path: expectedPath, method: "POST", timeout: 5000,
      headers: { TTL: 3600, Urgency: "high", "Content-Length": 0 } });
    expect(calls[0].chunks).toHaveLength(0);
    expect(parse).not.toHaveBeenCalled();
  });

  it.each(["aes128gcm", "aesgcm"] as const)("preserves decryptable %s payloads and VAPID authorization", async contentEncoding => {
    const payload = "Synthetic local URL compatibility receipt";
    await webpush.sendNotification(subscription("https://fcm.googleapis.com/fcm/send/fixture?mode=synthetic"), payload,
      { vapidDetails: vapid, contentEncoding, TTL: 3600, timeout: 5000, urgency: "normal" });
    expect(calls).toHaveLength(1);
    const headers = calls[0].options.headers as Record<string, string | number>;
    expect(headers).toMatchObject({ "Content-Encoding": contentEncoding, "Content-Type": "application/octet-stream", TTL: 3600, Urgency: "normal" });
    expect(verifiedClaims(String(headers.Authorization)).aud).toBe("https://fcm.googleapis.com");
    const encrypted = Buffer.concat(calls[0].chunks);
    expect(headers["Content-Length"]).toBe(encrypted.length);
    const legacy = contentEncoding === "aesgcm" ? {
      salt: /^salt=(.+)$/.exec(String(headers.Encryption))![1],
      dh: /(?:^|;)dh=([^;]+)/.exec(String(headers["Crypto-Key"]))![1],
    } : {};
    expect(ece.decrypt(encrypted, { version: contentEncoding, privateKey: receiver, authSecret: auth, ...legacy }).toString("utf8")).toBe(payload);
    expect(parse).not.toHaveBeenCalled();
  });

  it.each(["not-an-absolute-url", "https://fcm.googleapis.com:invalid/send"])("rejects malformed endpoints before transport: %s", async endpoint => {
    await expect(webpush.sendNotification(subscription(endpoint), undefined, { vapidDetails: vapid })).rejects.toThrow();
    expect(calls).toHaveLength(0);
    expect(parse).not.toHaveBeenCalled();
  });
});

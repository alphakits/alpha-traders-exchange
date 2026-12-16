import { createECDH, createHash, timingSafeEqual } from "node:crypto";
import webpush from "web-push";

export const pushHash = (value: string) => createHash("sha256").update(value).digest("hex");

let reportedRotationKey: string | undefined;

export function browserPushConfiguration() {
  const publicKey = process.env.WEB_PUSH_VAPID_PUBLIC_KEY?.trim();
  const privateKey = process.env.WEB_PUSH_VAPID_PRIVATE_KEY?.trim();
  const subject = process.env.WEB_PUSH_VAPID_SUBJECT?.trim();
  if (!publicKey || !privateKey || !subject || process.env.WEB_PUSH_ENABLED !== "true") return null;
  try {
    const pair = createECDH("prime256v1");
    pair.setPrivateKey(Buffer.from(privateKey, "base64url"));
    const configuredPublic = Buffer.from(publicKey, "base64url");
    const derivedPublic = pair.getPublicKey();
    if (configuredPublic.length !== derivedPublic.length || !timingSafeEqual(configuredPublic, derivedPublic)) return null;
    // Validate before advertising a working channel to a user.
    webpush.generateRequestDetails({ endpoint: "https://fcm.googleapis.com/fcm/send/config-check", keys: { p256dh: publicKey, auth: Buffer.alloc(16).toString("base64url") } }, undefined,
      { vapidDetails: { subject, publicKey, privateKey } });
    const previousPublicKey = process.env.WEB_PUSH_VAPID_PREVIOUS_PUBLIC_KEY?.trim();
    if (previousPublicKey && (previousPublicKey === publicKey || !/^[A-Za-z0-9_-]{87}$/.test(previousPublicKey)
        || Buffer.from(previousPublicKey, "base64url")[0] !== 4)) return null;
    if (previousPublicKey && reportedRotationKey !== publicKey) {
      console.info("browser_push_signing_ready", { activeKeyId: pushHash(publicKey).slice(0, 16), previousKeyId: pushHash(previousPublicKey).slice(0, 16) });
      reportedRotationKey = publicKey;
    }
    return { subject, publicKey, privateKey, ...(previousPublicKey ? { previousPublicKey } : {}) };
  } catch { return null; }
}

export function parseBrowserPushSubscription(value: unknown): webpush.PushSubscription | null {
  if (!value || typeof value !== "object") return null;
  const candidate = value as Partial<webpush.PushSubscription>;
  if (typeof candidate.endpoint !== "string" || candidate.endpoint.length > 2048) return null;
  try {
    const url = new URL(candidate.endpoint);
    const trusted = url.hostname === "fcm.googleapis.com"
      || url.hostname === "updates.push.services.mozilla.com"
      || /^[a-z0-9-]+\.push\.services\.mozilla\.com$/.test(url.hostname)
      || /^[a-z0-9-]+\.push\.apple\.com$/.test(url.hostname)
      || /^[a-z0-9-]+\.notify\.windows\.com$/.test(url.hostname);
    if (!trusted || url.protocol !== "https:" || url.port || url.username || url.password || url.hash) return null;
    const { p256dh, auth } = candidate.keys ?? {};
    if (typeof p256dh !== "string" || typeof auth !== "string"
      || !/^[A-Za-z0-9_-]{87}=?$/.test(p256dh) || !/^[A-Za-z0-9_-]{22}={0,2}$/.test(auth)
      || Buffer.from(p256dh, "base64url").length !== 65 || Buffer.from(p256dh, "base64url")[0] !== 4
      || Buffer.from(auth, "base64url").length !== 16) return null;
    return { endpoint: url.href, keys: { p256dh, auth } };
  } catch { return null; }
}

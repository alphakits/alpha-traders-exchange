"use client";

export type DevicePushState = "on" | "off" | "blocked" | "install" | "unsupported" | "unavailable";
type PushScope = { signal?: AbortSignal; userId?: string; publicKey?: string; previousPublicKey?: string };
export function canUseBrowserPush() {
  return typeof window !== "undefined" && window.isSecureContext
    && "Notification" in window && "PushManager" in window && "serviceWorker" in navigator;
}

export class BrowserPushSessionExpired extends Error {}

export function isAppleMobileDevice() {
  if (typeof navigator === "undefined") return false;
  return /iPhone|iPad|iPod/.test(navigator.userAgent)
    || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
}

export function needsHomeScreenInstall() {
  return isAppleMobileDevice() && !(navigator as Navigator & { standalone?: boolean }).standalone
    && !window.matchMedia?.("(display-mode: standalone)").matches;
}

function applicationKey(value: string) {
  return Uint8Array.from(atob(value.replace(/-/g, "+").replace(/_/g, "/")), c => c.charCodeAt(0));
}

function matchesApplicationKey(subscription: PushSubscription, key: Uint8Array) {
  const previous = subscription.options.applicationServerKey;
  if (!previous) return false;
  const bytes = new Uint8Array(previous);
  return bytes.length === key.length && bytes.every((byte, index) => byte === key[index]);
}

async function persist(subscription: PushSubscription, locale: "ar" | "en", action: "subscribe" | "refresh" | "unsubscribe" | "prepare_rotation" | "rotate", scope: PushScope, previous?: PushSubscription) {
  scope.signal?.throwIfAborted();
  const response = await fetch("/api/alpha-exchange/browser-push", {
    method: "POST", headers: { "Content-Type": "application/json" }, cache: "no-store", signal: scope.signal,
    body: JSON.stringify({ action, subscription: subscription.toJSON(), locale, expectedUserId: scope.userId,
      ...(scope.previousPublicKey ? { applicationServerKey: scope.publicKey } : {}), ...(previous ? { previous: previous.toJSON() } : {}) }),
  });
  scope.signal?.throwIfAborted();
  if (response.status === 401) throw new BrowserPushSessionExpired("Your session has ended.");
  if (response.status === 409) {
    const body = await response.json().catch(() => null) as { code?: string } | null;
    scope.signal?.throwIfAborted();
    if (body?.code === "subscription_inactive") return false;
  }
  if (!response.ok) throw new Error("Push registration failed");
  if (action === "prepare_rotation") return (await response.json()).eligible === true;
  return true;
}

/** Keep the original root registration and its endpoint intact during signing-key rotation. */
async function rotatedBrowserPush(locale: "ar" | "en", scope: PushScope & { publicKey: string }, explicit: boolean): Promise<DevicePushState> {
  const sw = navigator.serviceWorker;
  const key = applicationKey(scope.publicKey);
  const workerScope = "/alpha-notification-push/" + encodeURIComponent(scope.publicKey) + "/";
  const found = await sw.getRegistration(workerScope);
  let registration = found && new URL(found.scope).pathname === workerScope ? found : undefined;
  if (registration && typeof registration.update === "function") void registration.update().catch(() => undefined);
  let current = await registration?.pushManager.getSubscription();
  scope.signal?.throwIfAborted();
  if (current && matchesApplicationKey(current, key)) {
    if (await persist(current, locale, explicit ? "subscribe" : "refresh", scope)) return "on";
    if (explicit) {
      // The user can replace a provider-retired endpoint in the new scope.
      scope.signal?.throwIfAborted();
      if (!await current.unsubscribe()) return "off";
      current = null;
    }
  }
  let previous: PushSubscription | null = null;
  if (!explicit) {
    const root = await sw.getRegistration("/");
    previous = await root?.pushManager.getSubscription() ?? null;
    scope.signal?.throwIfAborted();
    if (!previous || !scope.previousPublicKey || !matchesApplicationKey(previous, applicationKey(scope.previousPublicKey))
        || !await persist(previous, locale, "prepare_rotation", scope)) return "off";
  }
  scope.signal?.throwIfAborted();
  registration ??= await sw.register("/alpha-push-sw.js", { scope: workerScope, updateViaCache: "none" });
  if (!registration.active) {
    const worker = registration.installing ?? registration.waiting;
    if (!worker) return "off";
    await new Promise<void>((resolve, reject) => {
      const finish = (error?: Error) => {
        clearTimeout(timer); worker.removeEventListener("statechange", changed);
        scope.signal?.removeEventListener("abort", aborted);
        if (error) reject(error); else resolve();
      };
      const changed = () => {
        if (worker.state === "activated") finish();
        if (worker.state === "redundant") finish(new Error("Push worker stopped"));
      };
      const aborted = () => finish(new DOMException("Aborted", "AbortError"));
      const timer = setTimeout(() => finish(new Error("Push worker not ready")), 10000);
      worker.addEventListener("statechange", changed); scope.signal?.addEventListener("abort", aborted, { once: true });
      if (scope.signal?.aborted) aborted(); else changed();
    });
  }
  scope.signal?.throwIfAborted();
  if (!current) {
    try { current = await registration.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: key }); }
    catch (error) {
      scope.signal?.throwIfAborted();
      current = await registration.pushManager.getSubscription();
      if (!current && !explicit && error instanceof DOMException && error.name === "NotAllowedError") return "off";
      if (!current) throw error;
    }
  }
  if (!current || !matchesApplicationKey(current, key)) return "off";
  return await persist(current, locale, explicit ? "subscribe" : "rotate", scope, previous ?? undefined) ? "on" : "off";
}

export async function checkBrowserPush(locale: "ar" | "en", enabled: boolean, scope: PushScope = {}): Promise<DevicePushState> {
  scope.signal?.throwIfAborted();
  if (needsHomeScreenInstall()) return "install";
  if (!canUseBrowserPush()) return "unsupported";
  if (Notification.permission === "denied") return "blocked";
  if (Notification.permission !== "granted") return "off";
  if (scope.publicKey && scope.previousPublicKey) {
    if (!enabled || !scope.userId) return "off";
    return rotatedBrowserPush(locale, { ...scope, publicKey: scope.publicKey }, false);
  }
  const registration = await navigator.serviceWorker.getRegistration("/");
  if (registration && typeof registration.update === "function") void registration.update().catch(() => undefined);
  const subscription = await registration?.pushManager.getSubscription();
  if (!subscription || !enabled) return "off";
  if (scope.publicKey && !matchesApplicationKey(subscription, applicationKey(scope.publicKey))) return "off";
  return await persist(subscription, locale, "refresh", scope) ? "on" : "off";
}

/** Called directly by a click handler; no await before the permission request. */
export async function enableBrowserPush(locale: "ar" | "en", publicKey: string, scope: PushScope = {}): Promise<DevicePushState> {
  scope.signal?.throwIfAborted();
  if (needsHomeScreenInstall()) return "install";
  if (!canUseBrowserPush()) return "unsupported";
  if (Notification.permission === "denied") return "blocked";
  const permission = Notification.permission === "granted" ? "granted" : await Notification.requestPermission();
  scope.signal?.throwIfAborted();
  if (permission !== "granted") return permission === "denied" ? "blocked" : "off";
  if (scope.previousPublicKey) return rotatedBrowserPush(locale, { ...scope, publicKey }, true);
  await navigator.serviceWorker.register("/alpha-push-sw.js", { scope: "/", updateViaCache: "none" });
  scope.signal?.throwIfAborted();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const registration = await Promise.race([
    navigator.serviceWorker.ready,
    new Promise<never>((_, reject) => { timer = setTimeout(() => reject(new Error("Service worker not ready")), 10_000); }),
  ]).finally(() => clearTimeout(timer));
  scope.signal?.throwIfAborted();
  const key = applicationKey(publicKey);
  let subscription = await registration.pushManager.getSubscription();
  scope.signal?.throwIfAborted();
  if (subscription && !matchesApplicationKey(subscription, key)) {
    await persist(subscription, locale, "unsubscribe", scope);
    scope.signal?.throwIfAborted();
    await subscription.unsubscribe();
    scope.signal?.throwIfAborted();
    subscription = null;
  }
  subscription ??= await registration.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: key });
  if (!await persist(subscription, locale, "subscribe", scope)) {
    // Only an explicit Enable action replaces a provider-retired subscription.
    // Permission may still be granted while getSubscription() returns it.
    scope.signal?.throwIfAborted();
    await subscription.unsubscribe();
    scope.signal?.throwIfAborted();
    subscription = await registration.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: key });
    if (!await persist(subscription, locale, "subscribe", scope)) throw new Error("Push subscription is still inactive");
  }
  return "on";
}

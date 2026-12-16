import { canUseBrowserPush, needsHomeScreenInstall } from "@/lib/browser-push-client";

const scope = "/alpha-intelligence-push/";

export function deviceIssue() {
  if (needsHomeScreenInstall()) return "On iPhone, use Safari’s Share menu to add Alpha Traders to your Home Screen, then open it there.";
  if (!canUseBrowserPush()) return "This browser does not support Web Push here.";
  if (Notification.permission === "denied") return "Allow notifications in your device settings, then reopen this page.";
  return null;
}

// A dedicated scope keeps the Exchange subscription and its consent unchanged.
export async function registerDevice(publicKey: string, signal: AbortSignal) {
  signal.throwIfAborted();
  const issue = deviceIssue();
  if (issue) throw new Error(issue);
  // Reject a bad configuration before requesting consent or rotating the old endpoint.
  const key = Uint8Array.from(atob(publicKey.replace(/-/g,"+").replace(/_/g,"/")), c => c.charCodeAt(0));
  if (key.byteLength !== 65 || key[0] !== 4) throw new Error("Invalid push configuration.");
  // iOS requires the permission prompt to follow the tap synchronously.
  if (Notification.permission !== "granted" && await Notification.requestPermission() !== "granted") {
    throw new Error("Permission was not granted.");
  }
  signal.throwIfAborted();
  const reg = await navigator.serviceWorker.register(scope + "sw.js", {scope, updateViaCache:"none"});
  signal.throwIfAborted();
  if (reg.scope !== new URL(scope, location.origin).href) throw new Error("Unexpected worker scope.");
  // serviceWorker.ready refers to the current page, outside this worker's scope.
  const worker = reg.active ?? reg.installing ?? reg.waiting;
  if (!worker || worker.scriptURL !== reg.scope + "sw.js") throw new Error("Unexpected worker.");
  if (worker.state !== "activated") {
    await new Promise<void>((resolve, reject) => {
      const finish = (ready: boolean) => {
        clearTimeout(timeout);
        worker.removeEventListener("statechange", changed);
        signal.removeEventListener("abort", cancel);
        if (ready) resolve();
        else reject(new Error("Worker activation failed."));
      };
      const cancel = () => finish(false);
      const changed = () => {
        if (worker.state === "activated") finish(true);
        if (worker.state === "redundant") cancel();
      };
      const timeout = setTimeout(cancel, 12000);
      worker.addEventListener("statechange", changed);
      signal.addEventListener("abort", cancel);
      if (signal.aborted) cancel();
      else changed();
    });
  }
  signal.throwIfAborted();
  let subscription = await reg.pushManager.getSubscription();
  const existing = subscription?.options.applicationServerKey;
  // An endpoint without a verifiable application key might be tied to a
  // previous signing key. Rotate it only during this owner-initiated opt-in.
  if (subscription && (!existing || key.length !== existing.byteLength || !new Uint8Array(existing).every((v,i) => key[i] === v))) {
    signal.throwIfAborted();
    if (!await subscription.unsubscribe()) throw new Error("Could not rotate key.");
    subscription = null;
  }
  signal.throwIfAborted();
  subscription ??= await reg.pushManager.subscribe({userVisibleOnly:true, applicationServerKey:key});
  signal.throwIfAborted();
  const { endpoint, keys } = subscription.toJSON();
  if (!endpoint || !keys?.p256dh || !keys.auth) throw new Error("Missing subscription details.");
  return {endpoint, keys:{p256dh:keys.p256dh, auth:keys.auth}};
}

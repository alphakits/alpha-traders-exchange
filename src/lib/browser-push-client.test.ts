import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { BrowserPushSessionExpired, checkBrowserPush, enableBrowserPush, isAppleMobileDevice, needsHomeScreenInstall } from "./browser-push-client";
const registration={update:vi.fn(),pushManager:{getSubscription:vi.fn(),subscribe:vi.fn()}};
const subscription={toJSON:()=>({endpoint:"https://fcm.googleapis.com/fcm/send/test",keys:{p256dh:"key",auth:"auth"}}),options:{applicationServerKey: new Uint8Array([0]).buffer},unsubscribe:vi.fn()};
beforeEach(()=>{
 vi.stubGlobal("isSecureContext",true);vi.stubGlobal("PushManager",{});vi.stubGlobal("Notification",{permission:"granted",requestPermission:vi.fn().mockResolvedValue("granted")});
 Object.defineProperty(navigator,"serviceWorker",{configurable:true,value:{getRegistration:vi.fn().mockResolvedValue(registration),register:vi.fn().mockResolvedValue(registration),ready:Promise.resolve(registration)}});
 registration.update.mockReset().mockResolvedValue(undefined);
 registration.pushManager.getSubscription.mockReset().mockResolvedValue(subscription);registration.pushManager.subscribe.mockReset().mockResolvedValue(subscription);
 subscription.options.applicationServerKey = new Uint8Array([0]).buffer;
 subscription.unsubscribe.mockReset().mockResolvedValue(true);
 vi.stubGlobal("fetch",vi.fn().mockResolvedValue(new Response("{}",{status:200})));
});

it("requires explicit re-enabling after the server application key rotates", async () => {
  expect(await checkBrowserPush("en", true, { publicKey: "AQ" })).toBe("off");
  expect(fetch).not.toHaveBeenCalled();
  expect(subscription.unsubscribe).not.toHaveBeenCalled();
  expect(await enableBrowserPush("en", "AQ", { userId: "buyer" })).toBe("on");
  expect(subscription.unsubscribe).toHaveBeenCalledTimes(1);
  expect(registration.pushManager.subscribe).toHaveBeenCalledWith(expect.objectContaining({ applicationServerKey: new Uint8Array([1]) }));
});

it("refreshes only a subscription using the current application key", async () => {
  expect(await checkBrowserPush("en", true, { publicKey: "AA" })).toBe("on");
  expect(fetch).toHaveBeenCalledTimes(1);
});

it("detects an installed iPad using a desktop user agent without requesting installation", () => {
 vi.stubGlobal("navigator", { userAgent: "Mozilla/5.0 (Macintosh)", platform: "MacIntel", maxTouchPoints: 5, standalone: true });
 expect(isAppleMobileDevice()).toBe(true);
 expect(needsHomeScreenInstall()).toBe(false);
});

it.each(["refresh", "subscribe"])("distinguishes a session 401 from provider failures during %s", async action => {
 const run = () => action === "refresh"
   ? checkBrowserPush("en", true, { publicKey: "AA", userId: "buyer" })
   : enableBrowserPush("en", "AA", { userId: "buyer" });
 const fetcher = vi.mocked(fetch);
 fetcher.mockResolvedValueOnce(new Response(null, { status: 401 }));
 await expect(run()).rejects.toBeInstanceOf(BrowserPushSessionExpired);
 fetcher.mockResolvedValueOnce(new Response(null, { status: 503 }));
 await expect(run()).rejects.toThrow("Push registration failed");
 expect(subscription.unsubscribe).not.toHaveBeenCalled();
});
it("reports provider-retired subscriptions off without automatically replacing them", async () => {
  vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response(JSON.stringify({ code: "subscription_inactive" }), { status: 409 })));
  expect(await checkBrowserPush("en", true, { userId: "buyer", publicKey: "AA" })).toBe("off");
  expect(subscription.unsubscribe).not.toHaveBeenCalled();
  expect(registration.pushManager.subscribe).not.toHaveBeenCalled();
  expect(Notification.requestPermission).not.toHaveBeenCalled();
});
it("replaces a provider-retired subscription only after explicit Enable", async () => {
  const replacement = { ...subscription, toJSON: () => ({ ...subscription.toJSON(), endpoint: "https://fcm.googleapis.com/fcm/send/replacement" }) };
  registration.pushManager.subscribe.mockResolvedValue(replacement);
  const fetcher = vi.fn()
    .mockResolvedValueOnce(new Response(JSON.stringify({ code: "subscription_inactive" }), { status: 409 }))
    .mockResolvedValueOnce(new Response(JSON.stringify({ registered: true }), { status: 200 }));
  vi.stubGlobal("fetch", fetcher);
  expect(await enableBrowserPush("en", "AA", { userId: "buyer" })).toBe("on");
  expect(subscription.unsubscribe).toHaveBeenCalledTimes(1);
  expect(registration.pushManager.subscribe).toHaveBeenCalledTimes(1);
  expect(JSON.parse(fetcher.mock.calls[1][1].body)).toMatchObject({ action: "subscribe", expectedUserId: "buyer", subscription: { endpoint: "https://fcm.googleapis.com/fcm/send/replacement" } });
  expect(Notification.requestPermission).not.toHaveBeenCalled();
});
it("does not report on when replacement registration is still retired", async () => {
  vi.stubGlobal("fetch", vi.fn().mockImplementation(async () => new Response(JSON.stringify({ code: "subscription_inactive" }), { status: 409 })));
  await expect(enableBrowserPush("en", "AA", { userId: "buyer" })).rejects.toThrow("still inactive");
  expect(subscription.unsubscribe).toHaveBeenCalledTimes(1);
  expect(registration.pushManager.subscribe).toHaveBeenCalledTimes(1);
});
it("does not replace a retired subscription after logout during unsubscribe", async () => {
  const controller = new AbortController();
  vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response(JSON.stringify({ code: "subscription_inactive" }), { status: 409 })));
  subscription.unsubscribe.mockImplementation(async () => { controller.abort(); return true; });
  await expect(enableBrowserPush("en", "AA", { userId: "buyer", signal: controller.signal })).rejects.toMatchObject({ name: "AbortError" });
  expect(registration.pushManager.subscribe).not.toHaveBeenCalled();
  expect(fetch).toHaveBeenCalledTimes(1);
});
afterEach(()=>{vi.unstubAllGlobals();delete (navigator as unknown as Record<string,unknown>).serviceWorker;});
describe("browser permission and registration",()=>{
 it("refreshes a healthy subscription without a permission popup",async()=>{expect(await checkBrowserPush("en",true)).toBe("on");expect(registration.update).toHaveBeenCalledOnce();expect(Notification.requestPermission).not.toHaveBeenCalled();});
 it("does not call a stale unregistered subscription healthy",async()=>{registration.pushManager.getSubscription.mockResolvedValue(null);expect(await checkBrowserPush("en",true)).toBe("off");});
 it("does not report on if backend persistence failed",async()=>{vi.stubGlobal("fetch",vi.fn().mockResolvedValue(new Response("{}",{status:503})));await expect(checkBrowserPush("en",true)).rejects.toThrow();});
 it("does not prompt blocked permissions again",async()=>{vi.stubGlobal("Notification",{permission:"denied",requestPermission:vi.fn()});expect(await enableBrowserPush("en","AA")).toBe("blocked");expect(Notification.requestPermission).not.toHaveBeenCalled();});
 it("asks permission synchronously during the click and waits for persistence",async()=>{vi.stubGlobal("Notification",{permission:"default",requestPermission:vi.fn().mockResolvedValue("granted")});const promise=enableBrowserPush("en","AA");expect(Notification.requestPermission).toHaveBeenCalledTimes(1);expect(await promise).toBe("on");expect(fetch).toHaveBeenCalledWith("/api/alpha-exchange/browser-push",expect.objectContaining({body:expect.stringContaining('"action":"subscribe"')}));});
 it("does not repeat permission requests for an already granted browser", async () => {
   expect(await enableBrowserPush("en", "AA", { userId: "buyer" })).toBe("on");
   expect(Notification.requestPermission).not.toHaveBeenCalled();
   expect(fetch).toHaveBeenCalledWith("/api/alpha-exchange/browser-push", expect.objectContaining({ body: expect.stringContaining('"expectedUserId":"buyer"') }));
 });
 it("does not register after logout while the permission dialog is open", async () => {
   let resolve!: (permission: string) => void;
   vi.stubGlobal("Notification", { permission: "default", requestPermission: vi.fn(() => new Promise(r => { resolve = r; })) });
   const controller = new AbortController();
   const result = enableBrowserPush("en", "AA", { userId: "buyer", signal: controller.signal });
   const rejected = expect(result).rejects.toMatchObject({ name: "AbortError" });
   controller.abort(); resolve("granted"); await rejected;
   expect(navigator.serviceWorker.register).not.toHaveBeenCalled(); expect(fetch).not.toHaveBeenCalled();
 });
 it("does not persist a background renewal after its account changes", async () => {
   let resolve!: (value: typeof subscription) => void;
   registration.pushManager.getSubscription.mockImplementation(() => new Promise(r => { resolve = r; }));
   const controller = new AbortController();
   const result = checkBrowserPush("en", true, { userId: "buyer", signal: controller.signal });
   const rejected = expect(result).rejects.toMatchObject({ name: "AbortError" });
   await Promise.resolve(); controller.abort(); resolve(subscription); await rejected;
   expect(fetch).not.toHaveBeenCalled();
 });
 it("handles browsers without notification support without throwing", async () => {
   vi.stubGlobal("Notification", undefined); delete (window as unknown as Record<string, unknown>).Notification;
   expect(await enableBrowserPush("en", "AA")).toBe("unsupported"); expect(fetch).not.toHaveBeenCalled();
 });
});

describe("parallel VAPID registration", () => {
  function rotationFixture() {
    const older={...subscription, options:{applicationServerKey:new Uint8Array([0]).buffer}};
    const newer={...subscription, options:{applicationServerKey:new Uint8Array([1]).buffer},
      toJSON:()=>({...subscription.toJSON(),endpoint:"https://fcm.googleapis.com/fcm/send/new-test"})};
    const root={scope:window.location.origin+"/",pushManager:{getSubscription:vi.fn().mockResolvedValue(older)}};
    const alternate={scope:window.location.origin+"/alpha-notification-push/AQ/",active:{state:"activated"},
      pushManager:{getSubscription:vi.fn().mockResolvedValue(null),subscribe:vi.fn().mockResolvedValue(newer)}};
    const getRegistration=vi.fn().mockResolvedValue(root),register=vi.fn().mockResolvedValue(alternate);
    Object.defineProperty(navigator,"serviceWorker",{configurable:true,value:{getRegistration,register}});
    const scope={publicKey:"AQ",previousPublicKey:"AA",userId:"buyer"};
    return {older,newer,root,alternate,scope,getRegistration,register};
  }
  it("renews a previously consented device without removing the old endpoint or prompting",async()=>{
    const f=rotationFixture();
    const fetcher=vi.mocked(fetch);
    fetcher.mockResolvedValueOnce(new Response(JSON.stringify({eligible:true}))).mockResolvedValueOnce(new Response("{}"));
    expect(await checkBrowserPush("en",true,f.scope)).toBe("on");
    expect(f.register).toHaveBeenCalledWith("/alpha-push-sw.js",{scope:"/alpha-notification-push/AQ/",updateViaCache:"none"});
    expect(f.alternate.pushManager.subscribe).toHaveBeenCalledTimes(1);
    const actions=fetcher.mock.calls.map(call=>JSON.parse(call[1]?.body as string));
    expect(actions.map(x=>x.action)).toEqual(["prepare_rotation","rotate"]);
    expect(actions[1].previous).toEqual(f.older.toJSON());
    expect(actions[1].subscription).toEqual(f.newer.toJSON());
    expect(f.older.unsubscribe).not.toHaveBeenCalled();
    expect(Notification.requestPermission).not.toHaveBeenCalled();
  });
  it("retains permission and subscription if the browser requires a gesture",async()=>{
    const f=rotationFixture();vi.mocked(fetch).mockResolvedValueOnce(new Response(JSON.stringify({eligible:true})));
    f.alternate.pushManager.subscribe.mockRejectedValue(new DOMException("gesture required","NotAllowedError"));
    expect(await checkBrowserPush("en",true,f.scope)).toBe("off");
    expect(f.older.unsubscribe).not.toHaveBeenCalled();expect(Notification.requestPermission).not.toHaveBeenCalled();
  });
  it("requires account authorization before creating the replacement registration",async()=>{
    const f=rotationFixture();vi.mocked(fetch).mockResolvedValueOnce(new Response(JSON.stringify({eligible:false})));
    expect(await checkBrowserPush("en",true,f.scope)).toBe("off");
    expect(f.register).not.toHaveBeenCalled();expect(f.older.unsubscribe).not.toHaveBeenCalled();
    expect(await checkBrowserPush("en",false,f.scope)).toBe("off");
    expect(fetch).toHaveBeenCalledTimes(1);
  });
  it("abandons the rotated registration when the user signs out during the authorization check",async()=>{
    const f=rotationFixture(),controller=new AbortController();
    vi.mocked(fetch).mockImplementationOnce(async()=>{controller.abort();return new Response(JSON.stringify({eligible:true}));});
    await expect(checkBrowserPush("en",true,{...f.scope,signal:controller.signal})).rejects.toMatchObject({name:"AbortError"});
    expect(f.register).not.toHaveBeenCalled();expect(f.older.unsubscribe).not.toHaveBeenCalled();
  });
  it("does not reactivate a provider-disabled replacement in an automatic refresh",async()=>{
    const f=rotationFixture();f.getRegistration.mockResolvedValueOnce(f.alternate).mockResolvedValueOnce(f.root);
    f.alternate.pushManager.getSubscription.mockResolvedValue(f.newer);
    vi.mocked(fetch).mockResolvedValueOnce(new Response(JSON.stringify({code:"subscription_inactive"}),{status:409}))
      .mockResolvedValueOnce(new Response(JSON.stringify({eligible:false})));
    expect(await checkBrowserPush("en",true,f.scope)).toBe("off");
    expect(f.alternate.pushManager.subscribe).not.toHaveBeenCalled();expect(f.older.unsubscribe).not.toHaveBeenCalled();
  });
  it("refreshes an existing current-scope device without touching its old worker",async()=>{
    const f=rotationFixture();f.getRegistration.mockResolvedValue(f.alternate);
    f.alternate.pushManager.getSubscription.mockResolvedValue(f.newer);
    expect(await checkBrowserPush("en",true,f.scope)).toBe("on");
    expect(JSON.parse(vi.mocked(fetch).mock.calls[0][1]?.body as string).action).toBe("refresh");
    expect(f.register).not.toHaveBeenCalled();expect(f.older.unsubscribe).not.toHaveBeenCalled();
  });
});

import { act, cleanup, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { PropsWithChildren } from "react";
import type { WebViewProps } from "react-native-webview";
import type { WebViewMessageEvent, WebViewNavigation } from "react-native-webview/lib/WebViewTypes";

const mocks = vi.hoisted(() => ({
  values: new Map<string, string>(),
  getItem: vi.fn(),
  setItem: vi.fn(),
  loadTokens: vi.fn(),
  canOpenURL: vi.fn(),
  openURL: vi.fn(),
  getPresented: vi.fn(), dismissNotification: vi.fn(), postMessage: vi.fn(), uuid: vi.fn(),
  appState: "active",
  onAppState: null as ((state: string) => void) | null,
  props: null as WebViewProps | null,
  launchReady: null as (() => void) | null,
}));
vi.mock("@react-native-async-storage/async-storage", () => ({
  default: { getItem: mocks.getItem, setItem: mocks.setItem },
}));
vi.mock("react-native", () => ({
  View: ({ children }: PropsWithChildren) => children,
  ActivityIndicator: () => null,
  Image: () => null,
  Pressable: ({ children }: PropsWithChildren) => children,
  AppState: { get currentState() { return mocks.appState; }, addEventListener: (_event: string, listener: (state: string) => void) => {
    mocks.onAppState = listener; return { remove: vi.fn() };
  } },
  BackHandler: { addEventListener: () => ({ remove: vi.fn() }) },
  Linking: { canOpenURL: mocks.canOpenURL, openURL: mocks.openURL },
  Platform: { OS: "ios" },
  StyleSheet: { create: (styles: unknown) => styles },
}));
vi.mock("./branded-text", () => ({ BrandedText: ({ children }: PropsWithChildren) => children }));
vi.mock("./launch-screen", () => ({ LaunchScreen: ({ onReady }: { onReady: () => void }) => {
  mocks.launchReady = onReady;
  return <div data-testid="launch-screen" />;
} }));
vi.mock("react-native-safe-area-context", () => ({ SafeAreaView: ({ children }: PropsWithChildren) => children }));
vi.mock("react-native-webview", async () => {
  const { forwardRef, useImperativeHandle } = await import("react");
  return { default: forwardRef<unknown, WebViewProps>((props, ref) => {
    mocks.props = props;
    useImperativeHandle(ref, () => ({ postMessage: mocks.postMessage, injectJavaScript: vi.fn(), reload: vi.fn() }));
    return null;
  }) };
});
vi.mock("expo-crypto", () => ({ randomUUID: mocks.uuid }));
vi.mock("expo-constants", () => ({ default: { expoConfig: { version: "1.2.0" } } }));
vi.mock("expo-status-bar", () => ({ StatusBar: () => null }));
vi.mock("expo-notifications", () => ({
  getPresentedNotificationsAsync: mocks.getPresented,
  dismissNotificationAsync: mocks.dismissNotification,
  getLastNotificationResponse: () => null,
  addNotificationResponseReceivedListener: () => ({ remove: vi.fn() }),
  addNotificationReceivedListener: () => ({ remove: vi.fn() }),
  addPushTokenListener: () => ({ remove: vi.fn() }),
  setBadgeCountAsync: () => Promise.resolve(),
}));
vi.mock("../api/mobile-api", () => ({ MobileApiError: class extends Error {}, refreshMobile: vi.fn() }));
vi.mock("../auth/session-storage", () => ({
  loadStoredTokens: mocks.loadTokens,
  loadRememberedLogin: vi.fn(), saveRememberedLogin: vi.fn(), clearRememberedLogin: vi.fn(),
  saveStoredTokens: vi.fn(), clearStoredTokens: vi.fn(), getOrCreateDeviceId: vi.fn(),
}));
vi.mock("../notifications/native-notifications", () => ({
  registerForNativePushNotifications: () => Promise.resolve({ status: "unavailable" }),
  requestAppReviewAfterCompletedTrade: vi.fn(),
  reviewReferenceFromPushData: () => null,
  trustedPushWebsiteUrl: () => null,
}));
vi.mock("../network/network-context", () => ({ useNetworkStatus: () => ({ isOnline: true }) }));
vi.mock("../readiness/use-mobile-app-readiness", () => ({ useMobileAppReadiness: () => ({ status: "ready" }) }));

import { WebsiteAppShell } from "./website-app-shell";
import { WEBSITE_SESSION_LOCALE_KEY } from "../web/website-session-language";

const origin = "https://www.alphatraders.co.il";
const resumeKey = "alpha.mobile.website.resume-url.v1";
function sessionEvent(authenticated: boolean, locale: "ar" | "en", url = `${origin}/${locale}`) {
  return { nativeEvent: { url, data: JSON.stringify({
    type: "alpha.web.session", version: 1, authenticated, locale,
    ...(authenticated ? { userId: "test-user" } : {}),
  }) } } as WebViewMessageEvent;
}

beforeEach(() => {
  vi.resetAllMocks();
  mocks.values.clear();
  mocks.props = null;
  mocks.launchReady = null;
  mocks.appState = "active";
  mocks.onAppState = null;
  mocks.getPresented.mockResolvedValue([]);
  mocks.dismissNotification.mockResolvedValue(undefined);
  mocks.uuid.mockImplementation(() => `random-${mocks.uuid.mock.calls.length}`);
  mocks.values.set("alpha.mobile.website.session-migrated.v1", "1");
  mocks.getItem.mockImplementation(async (key: string) => mocks.values.get(key) ?? null);
  mocks.setItem.mockImplementation(async (key: string, value: string) => { mocks.values.set(key, value); });
  mocks.canOpenURL.mockResolvedValue(true);
  mocks.openURL.mockResolvedValue(undefined);
});
afterEach(cleanup);

describe("active mobile website shell language", () => {
  it("keeps iframe loads inside the frame-aware handler and opens only deliberate external navigation", async () => {
    render(<WebsiteAppShell />);
    await waitFor(() => expect(mocks.props).not.toBeNull());
    expect(mocks.props?.originWhitelist).toEqual(["*"]);
    const decide = (url: string, isTopFrame?: boolean, navigationType?: string) =>
      mocks.props?.onShouldStartLoadWithRequest?.({ url, isTopFrame, navigationType } as never);
    expect(decide("https://s.tradingview.com/widgetembed/?symbol=ETHUSDT", false, "other")).toBe(false);
    expect(decide("https://s.tradingview.com/widgetembed/?symbol=ETHUSDT", true, "click")).toBe(false);
    expect(decide("https://www.tradingview.com/chart/")).toBe(false);
    act(() => mocks.props?.onOpenWindow?.({ nativeEvent: { targetUrl: "https://www.tradingview.com/chart/" } } as never));
    expect(decide("https://unknown.example.test/frame", false, "other")).toBe(false);
    expect(decide("https://unknown.example.test/frame", true, "other")).toBe(false);
    expect(decide("javascript:alert(1)", true, "click")).toBe(false);
    expect(mocks.canOpenURL).not.toHaveBeenCalled();
    expect(decide("https://www.alphatraders.co.il/en/contact")).toBe(true);
    expect(decide("https://example.test/help", true, "click")).toBe(false);
    await waitFor(() => expect(mocks.openURL).toHaveBeenCalledExactlyOnceWith("https://example.test/help"));
  });

  it("reveals the animated native screen before web loading finishes, then removes it immediately", async () => {
    const ready = vi.fn();
    render(<WebsiteAppShell onNativeReady={ready} />);
    await waitFor(() => expect(mocks.props).not.toBeNull());
    expect(screen.queryByTestId("launch-screen")).not.toBeNull();
    act(() => mocks.launchReady?.());
    expect(ready).toHaveBeenCalledTimes(1);
    expect(screen.queryByTestId("launch-screen")).not.toBeNull();
    act(() => mocks.props?.onLoadEnd?.({ nativeEvent: { url: `${origin}/en/login`, canGoBack: false } } as never));
    expect(screen.queryByTestId("launch-screen")).toBeNull();
    expect(ready).toHaveBeenCalledTimes(1);
    expect(mocks.props?.sharedCookiesEnabled).toBe(true);
    expect(mocks.props?.domStorageEnabled).toBe(true);
  });

  it("replaces opening animation with retry controls when the website fails", async () => {
    render(<WebsiteAppShell />);
    await waitFor(() => expect(mocks.props).not.toBeNull());
    act(() => mocks.props?.onError?.({ nativeEvent: { url: `${origin}/en/login` } } as never));
    expect(screen.queryByTestId("launch-screen")).toBeNull();
    expect(document.body.textContent).toContain("Try again");
  });

  it("ignores the old Arabic device preference and resumes the destination in English", async () => {
    mocks.values.set("alpha.mobile.locale.v1", "ar");
    mocks.values.set(resumeKey, `${origin}/ar/trades?filter=completed#history`);
    render(<WebsiteAppShell />);
    await waitFor(() => expect(mocks.props?.source).toEqual({ uri: `${origin}/en/trades?filter=completed#history` }));
    expect(mocks.loadTokens).not.toHaveBeenCalled();
  });

  it("retains an authenticated Arabic choice on reopen, then resets it on logout", async () => {
    const first = render(<WebsiteAppShell />);
    await waitFor(() => expect(mocks.props).not.toBeNull());
    await act(async () => mocks.props?.onMessage?.(sessionEvent(true, "ar")));
    act(() => mocks.props?.onNavigationStateChange?.({
      url: `${origin}/ar/usdt-exchange#commission-status`, canGoBack: false,
    } as WebViewNavigation));
    expect(mocks.values.get(WEBSITE_SESSION_LOCALE_KEY)).toBe("ar");
    first.unmount();
    mocks.props = null;
    const second = render(<WebsiteAppShell />);
    await waitFor(() => expect(mocks.props?.source).toEqual({ uri: `${origin}/ar/usdt-exchange#commission-status` }));
    await act(async () => mocks.props?.onMessage?.(sessionEvent(false, "ar")));
    expect(mocks.values.get(WEBSITE_SESSION_LOCALE_KEY)).toBe("en");
    // A late navigation event from the old document must not restore Arabic.
    act(() => mocks.props?.onNavigationStateChange?.({
      url: `${origin}/ar/usdt-exchange`, canGoBack: true,
    } as WebViewNavigation));
    expect(mocks.values.get(WEBSITE_SESSION_LOCALE_KEY)).toBe("en");
    second.unmount();
    mocks.props = null;
    render(<WebsiteAppShell />);
    await waitFor(() => expect(mocks.props?.source).toEqual({ uri: `${origin}/en/usdt-exchange` }));
  });

  it("does not allow external documents or ordinary Arabic navigation to persist a session choice", async () => {
    render(<WebsiteAppShell />);
    await waitFor(() => expect(mocks.props).not.toBeNull());
    await act(async () => mocks.props?.onMessage?.(sessionEvent(true, "ar", "https://attacker.example/ar")));
    act(() => mocks.props?.onNavigationStateChange?.({
      url: `${origin}/ar/login`, canGoBack: false,
    } as WebViewNavigation));
    expect(mocks.values.has(WEBSITE_SESSION_LOCALE_KEY)).toBe(false);
  });
});

describe("Trade Room native refresh gesture isolation", () => {
  it.each(["en", "ar"] as const)("disables refresh for the initial %s Trade Room and restores it after navigation", async (locale) => {
    mocks.values.set(WEBSITE_SESSION_LOCALE_KEY, locale);
    mocks.values.set(resumeKey, `${origin}/${locale}/trade-room/test-request#chat`);
    render(<WebsiteAppShell />);
    await waitFor(() => expect(mocks.props?.source).toEqual({ uri: `${origin}/${locale}/trade-room/test-request#chat` }));
    expect(mocks.props?.pullToRefreshEnabled).toBe(false);
    act(() => mocks.props?.onNavigationStateChange?.({
      url: `${origin}/${locale}/profile`, canGoBack: true,
    } as WebViewNavigation));
    expect(mocks.props?.pullToRefreshEnabled).toBe(true);
    act(() => mocks.props?.onNavigationStateChange?.({
      url: `${origin}/${locale}/trade-room/test-request?action=open-trade#chat`, canGoBack: true,
    } as WebViewNavigation));
    expect(mocks.props?.pullToRefreshEnabled).toBe(false);
  });

  it("keeps ordinary refresh, ignores untrusted navigation state and follows trusted window destinations", async () => {
    mocks.values.set(resumeKey, `${origin}/en/profile`);
    render(<WebsiteAppShell />);
    await waitFor(() => expect(mocks.props).not.toBeNull());
    expect(mocks.props?.pullToRefreshEnabled).toBe(true);
    act(() => mocks.props?.onOpenWindow?.({ nativeEvent: { targetUrl: `${origin}/en/trade-room/test-request` } } as never));
    expect(mocks.props?.source).toEqual({ uri: `${origin}/en/trade-room/test-request` });
    expect(mocks.props?.pullToRefreshEnabled).toBe(false);
    act(() => mocks.props?.onNavigationStateChange?.({
      url: "https://attacker.example/en/profile", canGoBack: false,
    } as WebViewNavigation));
    expect(mocks.props?.pullToRefreshEnabled).toBe(false);
    act(() => mocks.props?.onOpenWindow?.({ nativeEvent: { targetUrl: `${origin}/en/profile` } } as never));
    expect(mocks.props?.pullToRefreshEnabled).toBe(true);
    act(() => mocks.props?.onNavigationStateChange?.({
      url: `${origin}/en/login?redirectTo=/en/trade-room/test-request`, canGoBack: true,
    } as WebViewNavigation));
    expect(mocks.props?.pullToRefreshEnabled).toBe(true);
  });
});



describe("native Notification Center bridge integration", () => {
  const revision = "2026-11-28T10:00:00.000Z";
  const presented = { request: { identifier: "exact-os-card", content: { data: {
    userId: "test-user", notificationId: "notice-1", notificationRevision: revision,
  } } } };
  const sendMessage = (message: object, url = `${origin}/en/notifications`) => mocks.props?.onMessage?.({
    nativeEvent: { url, data: JSON.stringify(message) },
  } as WebViewMessageEvent);
  const start = async () => {
    mocks.getPresented.mockResolvedValue([presented]);
    render(<WebsiteAppShell />);
    await waitFor(() => expect(mocks.props).not.toBeNull());
    await act(async () => sendMessage({ type: "alpha.web.session", version: 1, authenticated: true,
      userId: "test-user", bridgeSessionId: "document-1", locale: "en" }));
    const request = mocks.postMessage.mock.calls.map(([data]) => JSON.parse(data as string))
      .find(message => message.type === "alpha.native.notification-state-request");
    expect(request).toMatchObject({ userId: "test-user", bridgeSessionId: "document-1", notificationIds: ["notice-1"] });
    return { type: "alpha.web.notification-state", version: 1, userId: "test-user",
      bridgeSessionId: "document-1", requestId: request.requestId,
      notifications: [{ id: "notice-1", revision, isRead: true }] };
  };

  it("requires a trusted document and matching canonical handshake before an individual OS dismissal", async () => {
    const response = await start();
    expect(mocks.dismissNotification).not.toHaveBeenCalled();
    await act(async () => sendMessage(response, "https://attacker.example/en/notifications"));
    await act(async () => sendMessage({ ...response, requestId: "guessed" }));
    expect(mocks.dismissNotification).not.toHaveBeenCalled();
    await act(async () => sendMessage(response));
    expect(mocks.dismissNotification).toHaveBeenCalledExactlyOnceWith("exact-os-card");
  });

  it.each(["logout", "navigation", "failure", "process-recovery", "background"])(
    "invalidates a delayed canonical response on %s", async transition => {
      const response = await start();
      await act(async () => {
        if (transition === "logout") sendMessage({ type: "alpha.web.session", version: 1, authenticated: false, locale: "en" });
        if (transition === "navigation") mocks.props?.onLoadStart?.({ nativeEvent: { url: `${origin}/en/login` } } as never);
        if (transition === "failure") mocks.props?.onError?.({ nativeEvent: { url: `${origin}/en/notifications` } } as never);
        if (transition === "process-recovery") mocks.props?.onRenderProcessGone?.({} as never);
        if (transition === "background") { mocks.appState = "background"; mocks.onAppState?.("background"); }
        sendMessage(response);
      });
      expect(mocks.dismissNotification).not.toHaveBeenCalled();
    });

  it("rechecks on foreground without treating the current badge as read authority", async () => {
    const response = await start();
    await act(async () => sendMessage({ ...response, notifications: [{ id: "notice-1", revision, isRead: false }] }));
    expect(mocks.dismissNotification).not.toHaveBeenCalled();
    await act(async () => { mocks.appState = "background"; mocks.onAppState?.("background"); });
    await act(async () => { mocks.appState = "active"; mocks.onAppState?.("active"); });
    const requests = mocks.postMessage.mock.calls.map(([data]) => JSON.parse(data as string))
      .filter(message => message.type === "alpha.native.notification-state-request");
    expect(requests).toHaveLength(2);
    expect(requests[1].requestId).not.toBe(response.requestId);
    await act(async () => sendMessage({ ...response, requestId: requests[1].requestId }));
    expect(mocks.dismissNotification).toHaveBeenCalledExactlyOnceWith("exact-os-card");
  });
});

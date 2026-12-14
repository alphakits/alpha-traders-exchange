import { describe, expect, it } from "vitest";
import {
  NATIVE_WEB_BRIDGE_VERSION,
  parseNativeToWebBridgeMessage,
  parseWebToNativeBridgeMessage,
} from "@alpha-traders/contracts";

describe("native website bridge protocol", () => {
  it("accepts the bounded authenticated-session message", () => {
    expect(parseWebToNativeBridgeMessage(JSON.stringify({
      type: "alpha.web.session",
      version: NATIVE_WEB_BRIDGE_VERSION,
      authenticated: true,
      userId: "user-1",
      locale: "en",
    }))).toEqual({
      type: "alpha.web.session",
      version: NATIVE_WEB_BRIDGE_VERSION,
      authenticated: true,
      userId: "user-1",
      locale: "en",
    });
  });

  it("rejects malformed, unknown, and oversized messages", () => {
    expect(parseWebToNativeBridgeMessage("not-json")).toBeNull();
    expect(parseWebToNativeBridgeMessage(JSON.stringify({
      type: "alpha.web.session",
      version: 999,
      authenticated: false,
      locale: "en",
    }))).toBeNull();
    expect(parseNativeToWebBridgeMessage(JSON.stringify({
      type: "alpha.native.push-registration",
      version: NATIVE_WEB_BRIDGE_VERSION,
      status: "registered",
      expoPushToken: "x".repeat(300),
      installationId: "installation-1",
      platform: "ios",
      appVersion: "1.0.0",
      locale: "en",
    }))).toBeNull();
  });

  it("parses a successful physical-device registration", () => {
    const message = {
      type: "alpha.native.push-registration",
      version: NATIVE_WEB_BRIDGE_VERSION,
      status: "registered",
      expoPushToken: "ExponentPushToken[abcdefghijklmnop]",
      installationId: "550e8400-e29b-41d4-a716-446655440000",
      platform: "ios",
      appVersion: "1.0.0",
      locale: "ar",
    } as const;
    expect(parseNativeToWebBridgeMessage(message)).toEqual(message);
  });

  it("accepts only bounded whole-number notification badge counts", () => {
    const valid = {
      type: "alpha.web.notification-count",
      version: NATIVE_WEB_BRIDGE_VERSION,
      userId: "user-1",
      unreadCount: 42,
      locale: "en",
    } as const;
    expect(parseWebToNativeBridgeMessage(valid)).toEqual(valid);
    expect(parseWebToNativeBridgeMessage({ ...valid, unreadCount: -1 })).toBeNull();
    expect(parseWebToNativeBridgeMessage({ ...valid, unreadCount: 1.5 })).toBeNull();
    expect(parseWebToNativeBridgeMessage({ ...valid, unreadCount: 10_000 })).toBeNull();
  });

  it("accepts only account-scoped push persistence acknowledgements", () => {
    const registered = {
      type: "alpha.web.push-registration",
      version: NATIVE_WEB_BRIDGE_VERSION,
      userId: "user-1",
      status: "registered",
      locale: "en",
    } as const;
    expect(parseWebToNativeBridgeMessage(registered)).toEqual(registered);
    expect(parseWebToNativeBridgeMessage({ ...registered, status: "failed" })).toEqual({
      ...registered,
      status: "failed",
    });
    expect(parseWebToNativeBridgeMessage({ ...registered, status: "pending" })).toBeNull();
    expect(parseWebToNativeBridgeMessage({ ...registered, userId: "" })).toBeNull();
  });
});

it("parses explicit notification management actions and rejects missing user scope", () => {
  for (const type of ["alpha.web.push-settings", "alpha.web.notification-reminders"]) {
    expect(parseWebToNativeBridgeMessage({ type, version: 1, userId: "user", locale: "ar" })).toEqual({ type, version: 1, userId: "user", locale: "ar" });
    expect(parseWebToNativeBridgeMessage({ type, version: 1, locale: "ar" })).toBeNull();
  }
});


describe("native notification state protocol", () => {
  const common = { version: 1, userId: "user-1", bridgeSessionId: "random-document", requestId: "random-request" };
  const state = { type: "alpha.web.notification-state", ...common,
    notifications: [{ id: "notification-1", revision: "2026-11-28T10:00:00.000Z", isRead: true }] };
  it("round trips bounded state requests and owned replies with a document nonce", () => {
    const request = { type: "alpha.native.notification-state-request", ...common, notificationIds: ["notification-1"] };
    expect(parseNativeToWebBridgeMessage(JSON.stringify(request))).toEqual(request);
    expect(parseWebToNativeBridgeMessage(JSON.stringify(state))).toEqual(state);
    const session = { type: "alpha.web.session", version: 1, authenticated: true,
      userId: common.userId, bridgeSessionId: common.bridgeSessionId, locale: "en" };
    expect(parseWebToNativeBridgeMessage(session)).toEqual(session);
  });
  it("rejects missing nonces, unknown read states, invalid revisions, duplicate IDs and oversized batches", () => {
    expect(parseWebToNativeBridgeMessage({ ...state, bridgeSessionId: undefined })).toBeNull();
    expect(parseWebToNativeBridgeMessage({ ...state, requestId: "" })).toBeNull();
    expect(parseWebToNativeBridgeMessage({ ...state, notifications: [{ ...state.notifications[0], isRead: "true" }] })).toBeNull();
    expect(parseWebToNativeBridgeMessage({ ...state, notifications: [{ ...state.notifications[0], revision: "today" }] })).toBeNull();
    expect(parseWebToNativeBridgeMessage({ ...state, notifications: [state.notifications[0], state.notifications[0]] })).toBeNull();
    expect(parseWebToNativeBridgeMessage({ ...state, notifications: Array.from({ length: 26 }, (_, i) => ({ ...state.notifications[0], id: `n-${i}` })) })).toBeNull();
    expect(parseNativeToWebBridgeMessage({ type: "alpha.native.notification-state-request", ...common, notificationIds: [] })).toBeNull();
    expect(parseNativeToWebBridgeMessage({ type: "alpha.native.notification-state-request", ...common, notificationIds: Array.from({ length: 26 }, (_, i) => `n-${i}`) })).toBeNull();
  });
});

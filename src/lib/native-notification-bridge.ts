"use client";

import {
  isNativeNotificationRevision,
  NATIVE_NOTIFICATION_STATE_BATCH_SIZE,
  NATIVE_WEB_BRIDGE_VERSION,
  parseNativeToWebBridgeMessage,
  type NativeNotificationState,
  type NativeNotificationStateRequest,
  type WebToNativeBridgeMessage,
} from "@alpha-traders/contracts";

const CONFIRMED_READ_EVENT = "alpha:notification-read-confirmed";
type Scope = { userId: string; bridgeSessionId: string; isCurrent: () => boolean };

function record(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function canonicalStates(payload: unknown, request: NativeNotificationStateRequest): NativeNotificationState[] | null {
  if (!record(payload) || payload.userId !== request.userId
    || !isNativeNotificationRevision(payload.sessionStartedAt) || !Array.isArray(payload.notifications)
    || payload.notifications.length > NATIVE_NOTIFICATION_STATE_BATCH_SIZE) return null;
  const states: NativeNotificationState[] = [];
  const seen = new Set<string>();
  for (const item of payload.notifications) {
    if (!record(item) || item.userId !== request.userId || typeof item.id !== "string"
      || !request.notificationIds.includes(item.id) || seen.has(item.id)
      || !isNativeNotificationRevision(item.revision) || typeof item.isRead !== "boolean") return null;
    seen.add(item.id);
    states.push({ id: item.id, revision: item.revision, isRead: item.isRead });
  }
  return states;
}

/** The native tray gets a response only from a fresh, owned canonical read. */
export function installNativeNotificationBridge(
  scope: Scope,
  post: (message: WebToNativeBridgeMessage) => void,
) {
  let stopped = false;
  const pending = new Map<string, AbortController>();
  const completed: string[] = [];
  const current = () => !stopped && scope.isCurrent();

  const verify = async (request: NativeNotificationStateRequest) => {
    if (!current() || request.userId !== scope.userId || request.bridgeSessionId !== scope.bridgeSessionId
      || pending.has(request.requestId) || completed.includes(request.requestId) || pending.size >= 1) return;
    const controller = new AbortController();
    pending.set(request.requestId, controller);
    const timeout = setTimeout(() => controller.abort(), 4_500);
    try {
      const response = await fetch("/api/alpha-exchange/browser-push-state", {
        method: "POST", credentials: "same-origin", cache: "no-store", signal: controller.signal,
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ expectedUserId: scope.userId, notificationIds: request.notificationIds }),
      });
      if (!response.ok || !current() || controller.signal.aborted) return;
      const notifications = canonicalStates(await response.json(), request);
      if (!notifications || !current() || controller.signal.aborted) return;
      post({ type: "alpha.web.notification-state", version: NATIVE_WEB_BRIDGE_VERSION,
        userId: scope.userId, bridgeSessionId: scope.bridgeSessionId,
        requestId: request.requestId, notifications });
    } catch { /* Offline, expired or malformed responses authorize no OS action. */ }
    finally {
      clearTimeout(timeout);
      pending.delete(request.requestId);
      completed.push(request.requestId);
      if (completed.length > 100) completed.shift();
    }
  };

  const handleMessage = (event: MessageEvent) => {
    const message = parseNativeToWebBridgeMessage(event.data);
    if (message?.type === "alpha.native.notification-state-request") void verify(message);
  };
  const handleRead = (event: Event) => {
    const detail = (event as CustomEvent<unknown>).detail;
    if (!current() || !record(detail) || detail.userId !== scope.userId
      || !Array.isArray(detail.notifications) || !detail.notifications.length || detail.notifications.length > 1_000
      || !detail.notifications.every(item => record(item) && typeof item.id === "string"
        && item.id.length > 0 && item.id.length <= 512 && isNativeNotificationRevision(item.revision))) return;
    // A successful read is a wake-up hint, never permission to dismiss a card.
    post({ type: "alpha.web.notifications-changed", version: NATIVE_WEB_BRIDGE_VERSION,
      userId: scope.userId, bridgeSessionId: scope.bridgeSessionId });
  };
  window.addEventListener("message", handleMessage);
  document.addEventListener("message", handleMessage as EventListener);
  window.addEventListener(CONFIRMED_READ_EVENT, handleRead);
  return () => {
    stopped = true;
    for (const controller of pending.values()) controller.abort();
    pending.clear();
    window.removeEventListener("message", handleMessage);
    document.removeEventListener("message", handleMessage as EventListener);
    window.removeEventListener(CONFIRMED_READ_EVENT, handleRead);
  };
}

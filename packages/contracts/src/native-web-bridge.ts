import type { MobileLocale, MobilePlatform } from "./mobile-v1";

export const NATIVE_WEB_BRIDGE_VERSION = 1 as const;
export const NATIVE_NOTIFICATION_STATE_BATCH_SIZE = 25;
export type NativeNotificationState = { id: string; revision: string; isRead: boolean };
export type NativeNotificationStateRequest = {
  type: "alpha.native.notification-state-request";
  version: typeof NATIVE_WEB_BRIDGE_VERSION;
  userId: string;
  bridgeSessionId: string;
  requestId: string;
  notificationIds: string[];
};
export type NativeNotificationStateReply = {
  type: "alpha.web.notification-state";
  version: typeof NATIVE_WEB_BRIDGE_VERSION;
  userId: string;
  bridgeSessionId: string;
  requestId: string;
  notifications: NativeNotificationState[];
};

export type WebToNativeBridgeMessage =
  | NativeNotificationStateReply
  | {
      type: "alpha.web.notifications-changed";
      version: typeof NATIVE_WEB_BRIDGE_VERSION;
      userId: string;
      bridgeSessionId: string;
    }
  | {
      type: "alpha.web.push-settings" | "alpha.web.notification-reminders";
      version: typeof NATIVE_WEB_BRIDGE_VERSION;
      userId: string;
      locale: MobileLocale;
    }
  | {
      type: "alpha.web.session";
      version: typeof NATIVE_WEB_BRIDGE_VERSION;
      authenticated: false;
      locale: MobileLocale;
    }
  | {
      type: "alpha.web.session";
      version: typeof NATIVE_WEB_BRIDGE_VERSION;
      authenticated: true;
      bridgeSessionId?: string;
      userId: string;
      locale: MobileLocale;
    }
  | {
      type: "alpha.web.trade-completed";
      version: typeof NATIVE_WEB_BRIDGE_VERSION;
      userId: string;
      notificationId: string;
      tradeReference: string;
      locale: MobileLocale;
    }
  | {
      type: "alpha.web.notification-count";
      version: typeof NATIVE_WEB_BRIDGE_VERSION;
      userId: string;
      unreadCount: number;
      locale: MobileLocale;
    }
  | {
      type: "alpha.web.push-registration";
      version: typeof NATIVE_WEB_BRIDGE_VERSION;
      userId: string;
      status: "registered" | "failed";
      locale: MobileLocale;
    };

export type NativeToWebBridgeMessage =
  | NativeNotificationStateRequest
  | {
      userId?: string;
      type: "alpha.native.push-registration";
      version: typeof NATIVE_WEB_BRIDGE_VERSION;
      status: "registered";
      expoPushToken: string;
      installationId: string;
      platform: MobilePlatform;
      appVersion: string;
      locale: MobileLocale;
    }
  | {
      type: "alpha.native.push-registration";
      userId?: string;
      version: typeof NATIVE_WEB_BRIDGE_VERSION;
      status: "denied" | "unavailable" | "failed";
    };

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function isLocale(value: unknown): value is MobileLocale {
  return value === "ar" || value === "en";
}

function isPlatform(value: unknown): value is MobilePlatform {
  return value === "ios" || value === "android";
}

function boundedString(value: unknown, maxLength: number) {
  if (typeof value !== "string") return null;
  const normalized = value.trim();
  return normalized && normalized.length <= maxLength ? normalized : null;
}

export function isNativeNotificationRevision(value: unknown): value is string {
  return typeof value === "string" && value.length <= 40
    && /^\d{4}-\d{2}-\d{2}T/.test(value) && Number.isFinite(Date.parse(value));
}

function notificationScope(value: Record<string, unknown>) {
  const userId = boundedString(value.userId, 160);
  const bridgeSessionId = boundedString(value.bridgeSessionId, 120);
  return userId && bridgeSessionId ? { userId, bridgeSessionId } : null;
}

function notificationStates(value: unknown): NativeNotificationState[] | null {
  if (!Array.isArray(value) || value.length > NATIVE_NOTIFICATION_STATE_BATCH_SIZE) return null;
  const states: NativeNotificationState[] = [];
  const seen = new Set<string>();
  for (const item of value) {
    if (!isRecord(item)) return null;
    const id = boundedString(item.id, 180);
    if (!id || seen.has(id) || !isNativeNotificationRevision(item.revision) || typeof item.isRead !== "boolean") return null;
    seen.add(id);
    states.push({ id, revision: item.revision, isRead: item.isRead });
  }
  return states;
}

function decodedRecord(raw: unknown) {
  if (isRecord(raw)) return raw;
  if (typeof raw !== "string" || raw.length > 8_192) return null;
  try {
    const parsed = JSON.parse(raw) as unknown;
    return isRecord(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

export function parseWebToNativeBridgeMessage(raw: unknown): WebToNativeBridgeMessage | null {
  const value = decodedRecord(raw);
  if (!value || value.version !== NATIVE_WEB_BRIDGE_VERSION) return null;

  if (value.type === "alpha.web.notifications-changed") {
    const scope = notificationScope(value);
    return scope ? { type: value.type, version: NATIVE_WEB_BRIDGE_VERSION, ...scope } : null;
  }
  if (value.type === "alpha.web.notification-state") {
    const scope = notificationScope(value);
    const requestId = boundedString(value.requestId, 120);
    const notifications = notificationStates(value.notifications);
    return scope && requestId && notifications
      ? { type: value.type, version: NATIVE_WEB_BRIDGE_VERSION, ...scope, requestId, notifications } : null;
  }

  if (value.type === "alpha.web.session" && isLocale(value.locale)) {
    if (value.authenticated === false) {
      return {
        type: "alpha.web.session",
        version: NATIVE_WEB_BRIDGE_VERSION,
        authenticated: false,
        locale: value.locale,
      };
    }
    const userId = boundedString(value.userId, 160);
    const bridgeSessionId = boundedString(value.bridgeSessionId, 120);
    if (value.bridgeSessionId !== undefined && !bridgeSessionId) return null;
    if (value.authenticated === true && userId) {
      return {
        type: "alpha.web.session",
        version: NATIVE_WEB_BRIDGE_VERSION,
        authenticated: true,
        ...(bridgeSessionId ? { bridgeSessionId } : {}),
        userId,
        locale: value.locale,
      };
    }
  }

  if (value.type === "alpha.web.trade-completed" && isLocale(value.locale)) {
    const userId = boundedString(value.userId, 160);
    const notificationId = boundedString(value.notificationId, 180);
    const tradeReference = boundedString(value.tradeReference, 180);
    if (userId && notificationId && tradeReference) {
      return {
        type: "alpha.web.trade-completed",
        version: NATIVE_WEB_BRIDGE_VERSION,
        userId,
        notificationId,
        tradeReference,
        locale: value.locale,
      };
    }
  }

  if (value.type === "alpha.web.notification-count" && isLocale(value.locale)) {
    const userId = boundedString(value.userId, 160);
    const unreadCount = value.unreadCount;
    if (
      userId
      && typeof unreadCount === "number"
      && Number.isInteger(unreadCount)
      && unreadCount >= 0
      && unreadCount <= 9_999
    ) {
      return {
        type: "alpha.web.notification-count",
        version: NATIVE_WEB_BRIDGE_VERSION,
        userId,
        unreadCount,
        locale: value.locale,
      };
    }
  }

  if ((value.type === "alpha.web.push-settings" || value.type === "alpha.web.notification-reminders") && isLocale(value.locale)) {
    const userId = boundedString(value.userId, 160);
    if (userId) return { type: value.type, version: NATIVE_WEB_BRIDGE_VERSION, userId, locale: value.locale };
  }

  if (value.type === "alpha.web.push-registration" && isLocale(value.locale)) {
    const userId = boundedString(value.userId, 160);
    if (userId && (value.status === "registered" || value.status === "failed")) {
      return {
        type: "alpha.web.push-registration",
        version: NATIVE_WEB_BRIDGE_VERSION,
        userId,
        status: value.status,
        locale: value.locale,
      };
    }
  }

  return null;
}

export function parseNativeToWebBridgeMessage(raw: unknown): NativeToWebBridgeMessage | null {
  const value = decodedRecord(raw);
  if (!value || value.version !== NATIVE_WEB_BRIDGE_VERSION) return null;
  if (value.type === "alpha.native.notification-state-request") {
    const scope = notificationScope(value);
    const requestId = boundedString(value.requestId, 120);
    if (!scope || !requestId || !Array.isArray(value.notificationIds)
      || value.notificationIds.length < 1 || value.notificationIds.length > NATIVE_NOTIFICATION_STATE_BATCH_SIZE
      || value.notificationIds.some(id => !boundedString(id, 180))) return null;
    return { type: value.type, version: NATIVE_WEB_BRIDGE_VERSION, ...scope, requestId,
      notificationIds: [...new Set(value.notificationIds.map(id => (id as string).trim()))] };
  }
  if (value.type !== "alpha.native.push-registration") return null;

  const userId = boundedString(value.userId, 160);
  if (value.userId !== undefined && !userId) return null;
  const scope = userId ? { userId } : {};

  if (value.status === "denied" || value.status === "unavailable" || value.status === "failed") {
    return {
      ...scope,
      type: "alpha.native.push-registration",
      version: NATIVE_WEB_BRIDGE_VERSION,
      status: value.status,
    };
  }

  const expoPushToken = boundedString(value.expoPushToken, 256);
  const installationId = boundedString(value.installationId, 200);
  const appVersion = boundedString(value.appVersion, 40);
  if (
    value.status === "registered"
    && expoPushToken
    && installationId
    && appVersion
    && isPlatform(value.platform)
    && isLocale(value.locale)
  ) {
    return {
      type: "alpha.native.push-registration",
      ...scope,
      version: NATIVE_WEB_BRIDGE_VERSION,
      status: "registered",
      expoPushToken,
      installationId,
      platform: value.platform,
      appVersion,
      locale: value.locale,
    };
  }

  return null;
}

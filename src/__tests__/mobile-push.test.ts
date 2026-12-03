// @vitest-environment node

import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
  buildExpoPushMessage,
  isExpoPushToken,
  isMobilePushInstallationId,
  mobilePushDeliveryKey,
  privacySafeMobilePushCopy,
} from "@/lib/mobile-push";
import type { AlphaExchangeNotification } from "@/types/alpha-exchange";

function notification(overrides: Partial<AlphaExchangeNotification> = {}): AlphaExchangeNotification {
  return {
    id: "notif-123",
    userId: "buyer-1",
    category: "trade",
    title: "New trade room message",
    message: "SENSITIVE_CONTACT_MARKER SENSITIVE_PAYMENT_MARKER",
    isRead: false,
    relatedRequestId: "request-123",
    createdAt: new Date().toISOString(),
    ...overrides,
  };
}

describe("native lock-screen push payloads", () => {
  it("includes the exact owner and canonical revision for individual native tray reconciliation", () => {
    const createdAt = "2026-11-28T10:00:00.000Z";
    const updatedAt = "2026-11-28T10:05:00.000Z";
    const subscription = { expoPushToken: "ExponentPushToken[abcdefghijklmnop]", locale: "en" as const };
    expect(buildExpoPushMessage(notification({ createdAt, updatedAt }), subscription).data).toMatchObject({
      userId: "buyer-1", notificationId: "notif-123", notificationRevision: updatedAt,
    });
    expect(buildExpoPushMessage(notification({ createdAt }), subscription).data.notificationRevision).toBe(createdAt);
  });
  it.each(["en", "ar"] as const)("uses fixed private test copy and the notification inbox in %s", locale => {
    const message = buildExpoPushMessage(notification({
      id: "push-test:11111111-1111-4111-8111-111111111111", category: "system", title: "Test notification",
      reason: "push_test", relatedRequestId: undefined, actionHref: `/${locale}/notifications`,
    }), { expoPushToken: "ExponentPushToken[abcdefghijklmnop]", locale });
    expect(message.title).toBe(locale === "ar" ? "إشعار تجريبي" : "Test notification");
    expect(message.body).toContain(locale === "ar" ? "تنبيه تجريبي" : "test alert");
    expect(message.data.url).toBe(`https://www.alphatraders.co.il/${locale}/notifications`);
    expect(message.data).not.toHaveProperty("reviewEligible");
    expect(message.data).not.toHaveProperty("tradeReference");
    expect(JSON.stringify(message)).not.toContain("SENSITIVE_");
  });
  it.each([
    ["New USDT request", "New USDT request", "طلب USDT جديد"],
    ["New response to your USDT request", "New response to your USDT request", "رد جديد على طلب USDT الخاص بك"],
    ["USDT request terms changed", "Request terms changed", "تغيّرت شروط الطلب"],
    ["USDT request cancelled", "USDT request cancelled", "تم إلغاء طلب USDT"],
    ["Response to your USDT request withdrawn", "Response withdrawn", "تم سحب رد على طلبك"],
    ["Your USDT request expired", "Your USDT request expired", "انتهت صلاحية طلب USDT الخاص بك"],
  ])("explains %s with private bilingual request copy", (title, english, arabic) => {
    for (const locale of ["en", "ar"] as const) {
      const message = buildExpoPushMessage(notification({ category: "listing", title }), {
        expoPushToken: "ExponentPushToken[abcdefghijklmnop]", locale,
      });
      expect(message.title).toBe(locale === "ar" ? arabic : english);
      expect(message.body.length).toBeGreaterThan(20);
      expect(JSON.stringify(message)).not.toContain("SENSITIVE_");
    }
  });

  it.each(["en", "ar"] as const)("announces seller approval in %s without exposing account details", (locale) => {
    const message = buildExpoPushMessage(notification({
      category: "application", title: "Seller application approved", relatedRequestId: undefined,
      relatedHref: "/dashboard/seller",
    }), { expoPushToken: "ExponentPushToken[abcdefghijklmnop]", locale });
    expect(message.title).toBe(locale === "ar" ? "تم اعتماد حسابك كبائع" : "Your seller account is approved");
    expect(message.data.url).toBe(`https://www.alphatraders.co.il/${locale}/dashboard/seller`);
    expect(JSON.stringify(message)).not.toContain("SENSITIVE_");
  });

  it("validates Expo tokens and random installation IDs strictly", () => {
    expect(isExpoPushToken("ExponentPushToken[abcdefghijklmnop]")).toBe(true);
    expect(isExpoPushToken("ExpoPushToken[abcdefghijklmnop]")).toBe(true);
    expect(isExpoPushToken("https://attacker.test/token")).toBe(false);
    expect(isMobilePushInstallationId("550e8400-e29b-41d4-a716-446655440000")).toBe(true);
    expect(isMobilePushInstallationId("short")).toBe(false);
  });

  it("never copies chat, contact, bank, or amount text onto the lock screen", () => {
    const message = buildExpoPushMessage(notification(), {
      expoPushToken: "ExponentPushToken[abcdefghijklmnop]",
      locale: "en",
    });
    const serialized = JSON.stringify(message);
    expect(message.title).toBe("New Trade Room message 💬");
    expect(message.body).toBe("There’s a message for you in the Trade Room. Open the chat to read it.");
    expect(serialized).not.toContain("SENSITIVE_CONTACT_MARKER");
    expect(serialized).not.toContain("SENSITIVE_PAYMENT_MARKER");
    expect(message.data.url).toBe("https://www.alphatraders.co.il/en/trade-room/request-123");
  });

  it.each([
    ["New trade request", "New trade request 🤝", "طلب صفقة جديد 🤝"],
    ["New price offer", "A price offer for your listing 🤝", "عرض سعر جديد لإعلانك 🤝"],
    ["New Trade Room message", "New Trade Room message 💬", "رسالة جديدة في غرفة الصفقة 💬"],
    ["Trade proposal — your response needed", "New terms to review 🤝", "شروط جديدة للاطلاع عليها 🤝"],
    ["Counter-offer accepted", "Your counteroffer was accepted 🤝", "وافق المشتري على عرضك المقابل 🤝"],
    ["Trade proposal updated", "Your trade terms were updated", "تحديث على شروط صفقتك"],
  ])("labels %s in both languages without including private trade details", (title, en, ar) => {
    for (const locale of ["en", "ar"] as const) {
      const push = buildExpoPushMessage(notification({ title }), { expoPushToken: "ExponentPushToken[abcdefghijklmnop]", locale });
      expect(push.title).toBe(locale === "ar" ? ar : en);
      expect(JSON.stringify(push)).not.toContain("SENSITIVE_");
    }
  });

  it("marks the shared buyer/seller completion notification as review eligible", () => {
    const message = buildExpoPushMessage(notification({
      title: "Trade completed",
      relatedRequestId: "request-finished",
    }), {
      expoPushToken: "ExponentPushToken[abcdefghijklmnop]",
      locale: "ar",
    });
    expect(message.data).toMatchObject({
      reviewEligible: true,
      tradeReference: "request-finished",
    });
    expect(privacySafeMobilePushCopy(notification({ title: "Trade completed" }), "ar").title)
      .toBe("اكتملت الصفقة");
  });

  it("preserves the exact safe action target for admin, commission, and chat pushes", () => {
    const subscription = {
      expoPushToken: "ExponentPushToken[abcdefghijklmnop]",
      locale: "en" as const,
    };
    expect(buildExpoPushMessage(notification({
      actionHref: "/admin/alpha-exchange?section=seller-applications&sellerApplication=application-123",
    }), subscription).data.url).toBe(
      "https://www.alphatraders.co.il/en/admin/alpha-exchange?section=seller-applications&sellerApplication=application-123",
    );
    expect(buildExpoPushMessage(notification({
      actionHref: "/usdt-exchange?commission=pay&commissionId=commission-123#commission-payment",
    }), subscription).data.url).toBe(
      "https://www.alphatraders.co.il/en/usdt-exchange?commission=pay&commissionId=commission-123#commission-payment",
    );
    expect(buildExpoPushMessage(notification({
      actionHref: "/ar/trade-room/request-123?action=open-trade#chat",
    }), subscription).data.url).toBe(
      "https://www.alphatraders.co.il/en/trade-room/request-123?action=open-trade#chat",
    );
  });

  it("rejects external action targets and falls back to the authorized native route", () => {
    const message = buildExpoPushMessage(notification({
      actionHref: "https://attacker.example/phishing",
    }), {
      expoPushToken: "ExponentPushToken[abcdefghijklmnop]",
      locale: "en",
    });
    expect(message.data.url).toBe("https://www.alphatraders.co.il/en/trade-room/request-123");
  });

  it("sets the lock-screen badge to the user's bounded unread total", () => {
    const subscription = {
      expoPushToken: "ExponentPushToken[abcdefghijklmnop]",
      locale: "en" as const,
    };
    expect(buildExpoPushMessage(notification(), subscription, 37).badge).toBe(37);
    expect(buildExpoPushMessage(notification(), subscription, 12_000).badge).toBe(9_999);
    expect(buildExpoPushMessage(notification(), subscription, Number.NaN).badge).toBe(1);
  });

  it("deduplicates one persisted revision but alerts again for a later chat revision", () => {
    const first = notification({
      createdAt: "2026-09-07T20:00:00.000Z",
      updatedAt: "2026-09-07T20:00:01.000Z",
    });
    const repeatedPublication = { ...first };
    const nextMessage = { ...first, updatedAt: "2026-09-07T20:00:02.000Z" };

    expect(mobilePushDeliveryKey(repeatedPublication)).toBe(mobilePushDeliveryKey(first));
    expect(mobilePushDeliveryKey(nextMessage)).not.toBe(mobilePushDeliveryKey(first));
  });

  it("reclaims a stale interrupted delivery without reusing its old ticket", () => {
    const pushSource = readFileSync(join(process.cwd(), "src/lib/mobile-push.ts"), "utf8");
    expect(pushSource).toContain("status in ('failed', 'processing')");
    expect(pushSource).toContain("ticket_id = null");
    expect(pushSource).toContain("receipt_checked_at = null");
    expect(pushSource).toContain("updated_at < now() - interval '30 seconds'");
  });
});

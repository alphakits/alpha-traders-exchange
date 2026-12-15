// @vitest-environment node
import { expect, it } from "vitest";
import type { AlphaExchangeNotification, CommissionRecord } from "@/types/alpha-exchange";
import { adminCommissionDestination } from "./action-destinations";
import { commissionNoticeProjector } from "./commission-notification-visibility";
import { COMMISSION_PAYMENT_DUE_NOTIFICATION_REASON, commissionPaymentDestination } from "./commission-payment-destination";

const createdAt = "2020-01-01T00:00:00.000Z";
const fee: CommissionRecord = {
  id: "fee-1", sellerId: "seller", purchaseRequestId: "request-1", tradeId: "trade-1",
  paymentStatus: "paid", rate: 0.01, grossAmount: 100, commissionAmount: 1, createdAt, updatedAt: createdAt,
};
const href = commissionPaymentDestination(fee.id);
const due: AlphaExchangeNotification = {
  id: "notice-1", userId: fee.sellerId, category: "trade", title: "Commission overdue",
  message: "Commission is overdue and requires payment.", isRead: false, createdAt,
  reason: COMMISSION_PAYMENT_DUE_NOTIFICATION_REASON, relatedRequestId: fee.purchaseRequestId,
  relatedTradeId: fee.tradeId, actionHref: href, relatedHref: href, actionLabel: "Pay Commission",
};

it("hides only the resolved fee's reminders, preserving an old unpaid correction on that same trade", () => {
  const correction: CommissionRecord = { ...fee, id: "fee-2", paymentStatus: "overdue" };
  const correctionHref = commissionPaymentDestination(correction.id);
  const open = { ...due, actionHref: correctionHref, relatedHref: correctionHref };
  for (const paymentStatus of ["paid", "waived"] as const) {
    const project = commissionNoticeProjector([{ ...fee, paymentStatus }, correction], fee.sellerId);
    for (const title of ["Commission payment required", "Commission overdue", "Commission verification pending", "Commission payment needs attention"]) {
      expect(project({ ...due, title })).toBe(null);
    }
    expect(project(open)).toBe(open);
  }
  expect(commissionNoticeProjector([{ ...fee, paymentStatus: "pending" }], fee.sellerId)(due)).toBe(due);
});

it("handles an explicitly addressed manual commission with no trade", () => {
  const manual = { ...fee, purchaseRequestId: undefined, tradeId: undefined };
  const project = commissionNoticeProjector([manual], fee.sellerId);
  expect(project({ ...due, title: "Commission payment required", relatedRequestId: undefined, relatedTradeId: undefined })).toBe(null);
});

it("keeps trade completions with neutral bilingual copy and a trade link, leaving the original event intact", () => {
  const project = commissionNoticeProjector([{ ...fee, paymentStatus: "waived" }], fee.sellerId);
  for (const title of ["Trade completed", "Trade completed by admin", "Face-to-Face trade completed", "Cardless ATM trade completed"]) {
    const original = Object.freeze({ ...due, title, whatsappEvent: "trade_completed" as const, messageAr: "ادفع العمولة" });
    const projected = project(original);
    expect(projected).toEqual({
      ...original, reason: undefined, message: "This trade was completed.", messageEn: "This trade was completed.",
      messageAr: "اكتملت هذه الصفقة.", relatedHref: "/trade-room/request-1", actionHref: "/trade-room/request-1",
      actionLabel: "Open Trade Room",
    });
    expect(original.actionHref).toBe(href);
  }
});

it("preserves receipts, archive, unrelated accounts and missing, conflicting or malformed references", () => {
  const project = commissionNoticeProjector([fee], fee.sellerId);
  for (const patch of [
    { title: "Commission payment verified" }, { reason: undefined }, { userId: "someone-else" }, { state: "archived" },
    { relatedRequestId: "another-request" }, { relatedTradeId: "another-trade" },
    { actionHref: commissionPaymentDestination("other") }, { relatedHref: "/trade-room/request-1" },
  ] satisfies Partial<AlphaExchangeNotification>[]) {
    const notice = { ...due, ...patch };
    expect(project(notice)).toBe(notice);
  }
  for (const link of [undefined, "/usdt-exchange?commission=pay", commissionPaymentDestination("missing"),
    `https://example.org${href}`, href.replace("#", "&commissionId=fee-2#"), href.replace("fee-1", "%ZZ")]) {
    const notice = { ...due, actionHref: link, relatedHref: link };
    expect(project(notice)).toBe(notice);
  }
  expect(commissionNoticeProjector([{ ...fee, sellerId: "someone-else" }], fee.sellerId)(due)).toBe(due);
});

it("only hides exact administrative overdue or verification alerts when their fee is resolved", () => {
  const link = adminCommissionDestination(fee.id);
  const admin = { ...due, userId: "owner", reason: undefined, actionHref: link, relatedHref: link, actionLabel: "Review Commission" };
  const project = commissionNoticeProjector([fee], admin.userId);
  expect(project(admin)).toBe(null);
  expect(project({ ...admin, title: "Commission verification pending" })).toBe(null);
  for (const title of ["Seller commission created", "Commission payment received"]) {
    const history = { ...admin, title };
    expect(project(history)).toBe(history);
  }
  expect(commissionNoticeProjector([{ ...fee, paymentStatus: "overdue" }], admin.userId)(admin)).toBe(admin);
  expect(commissionNoticeProjector([], admin.userId)(admin)).toBe(admin);
});

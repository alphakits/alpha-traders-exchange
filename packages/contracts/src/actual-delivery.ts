import { canonicalizeTradeAmount } from "./trade-amount";
import { calculateTradeFinancialBreakdown } from "./trade-financials";

export type ActualDeliveryTerms = {
  usdtAmount: string;
  pricePerUsdt?: string;
  feePolicyVersion?: string;
  commissionCalculationVersion?: string;
};

export function actualDeliveryPreview(terms: ActualDeliveryTerms, entry: string) {
  const amount = canonicalizeTradeAmount(entry);
  const agreed = canonicalizeTradeAmount(terms.usdtAmount);
  const matches = amount !== null && amount === agreed;
  const breakdown = amount && terms.pricePerUsdt
    ? calculateTradeFinancialBreakdown({ ...terms, usdtAmount: amount, pricePerUsdt: terms.pricePerUsdt }) : null;
  const micros = (value: string) => {
    const [whole, fraction = ""] = value.split(".");
    return BigInt(whole!) * BigInt(1_000_000) + BigInt(fraction.padEnd(6, "0"));
  };
  const partial = Boolean(amount && agreed && micros(amount) < micros(agreed) && breakdown);
  return { amount, matches, partial, breakdown };
}

export function deliveryCopy(locale: string) {
  const t = (en: string, ar: string, he: string) => locale === "ar" ? ar : locale === "he" ? he : en;
  return {
    amount: t("How much USDT did you actually send?", "كم USDT أرسلت فعليًا؟", "כמה USDT שלחת בפועל?"),
    cash: t("Cash actually received", "النقد الذي استلمته فعليًا", "מזומן שהתקבל בפועל"),
    paid: t("Cash actually paid", "النقد الذي دفعته فعليًا", "מזומן ששולם בפועל"),
    total: t("Cash total", "إجمالي النقد", "סכום המזומן"),
    sellerFee: t("Seller fee", "عمولة البائع", "עמלת המוכר"),
    buyerFee: t("Buyer fee", "عمولة المشتري", "עמלת הקונה"),
    report: t("Confirm delivery and ask buyer to verify", "تأكيد التسليم وطلب تحقق المشتري", "אישור המסירה ובקשת אימות מהקונה"),
    accept: t("I received the USDT and paid this cash", "استلمت USDT ودفعت هذا المبلغ نقدًا", "קיבלתי את ה־USDT ושילמתי סכום זה במזומן"),
    decline: t("The amounts do not match", "المبالغ غير مطابقة", "הסכומים אינם תואמים"),
    withdraw: t("Withdraw report", "سحب البلاغ", "ביטול הדיווח"),
    pending: t("Waiting for the buyer to verify delivery and cash", "بانتظار تحقق المشتري من التسليم والنقد", "ממתינים שהקונה יאשר את המסירה והמזומן"),
    review: t("Verify the actual USDT received and cash paid before confirming.", "تحقّق من كمية USDT المستلمة والنقد المدفوع قبل التأكيد.", "יש לאמת את כמות ה־USDT שהתקבלה ואת המזומן ששולם לפני האישור."),
    support: t("Ask the owner to review this discrepancy in Support. The trade stays open.", "اطلب من المالك مراجعة فرق المبلغ عبر الدعم. تبقى الصفقة مفتوحة.", "בקשו מהבעלים לבדוק את הפער דרך התמיכה. העסקה תישאר פתוחה."),
    useAgreed: t("Use agreed quantity", "استخدام الكمية المتفق عليها", "שימוש בכמות המוסכמת"),
    failed: t("Could not confirm the update. Refresh the trade and check its status.", "تعذّر تأكيد التحديث. حدّث الصفقة وتحقق من حالتها.", "לא ניתן לאשר את העדכון. רעננו את העסקה ובדקו את מצבה."),
  };
}

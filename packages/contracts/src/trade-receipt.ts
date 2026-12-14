/** Private, allowlisted record. Never add contact details, credentials or free text. */
export interface TradeCompletionReceipt {
  version: 1;
  receiptNumber: string;
  tradeReference: string;
  source: "completion" | "historical_record";
  fiatAmountBasis?: "saved_quote_reconstruction";
  createdAt: string | null;
  completedAt: string | null;
  buyerPublicId: string;
  sellerPublicId: string;
  usdtAmount: string;
  currency: string;
  pricePerUsdt: string | null;
  baseFiatAmount: string | null;
  buyerFeeFiat: string | null;
  fiatAmount: string;
  buyerFeeUsdt: string | null;
  sellerFeeUsdt: string | null;
  totalPlatformFeeUsdt: string | null;
  network: string;
  paymentMethod: string;
  history: Array<{ event: string; at: string; actor: "buyer" | "seller" | "owner" | "admin" | "system" }>;
}

type ReceiptLocale = "ar" | "en" | "he";

export const RECEIPT_EVENT_LABELS: Record<string, Record<ReceiptLocale, string>> = {
  request_submitted: { en: "Request submitted", ar: "تم تقديم الطلب", he: "הבקשה נשלחה" },
  price_offer_submitted: { en: "Price offer submitted", ar: "تم تقديم عرض السعر", he: "הצעת המחיר נשלחה" },
  request_accepted: { en: "Request accepted", ar: "تم قبول الطلب", he: "הבקשה אושרה" },
  price_offer_accepted: { en: "Price offer accepted", ar: "تم قبول عرض السعر", he: "הצעת המחיר אושרה" },
  payment_sent: { en: "Buyer confirmed payment sent", ar: "أكد المشتري إرسال الدفع", he: "הקונה אישר שליחת תשלום" },
  seller_confirmed_funds: { en: "Seller confirmed funds received", ar: "أكد البائع استلام الأموال", he: "המוכר אישר קבלת תשלום" },
  buyer_confirmed_funds: { en: "Buyer confirmed cash handover", ar: "أكد المشتري تسليم النقد", he: "הקונה אישר מסירת מזומן" },
  usdt_release_started: { en: "USDT release started", ar: "بدأ إرسال USDT", he: "שלב שליחת USDT התחיל" },
  usdt_sent: { en: "Seller confirmed USDT sent", ar: "أكد البائع إرسال USDT", he: "המוכר אישר שליחת USDT" },
  trade_completed: { en: "Trade completed", ar: "اكتملت الصفقة", he: "העסקה הושלמה" },
  trade_locked: { en: "Trade locked", ar: "تم قفل الصفقة", he: "העסקה ננעלה" },
  review_unlocked: { en: "Review window opened", ar: "تم فتح التقييم", he: "המשוב נפתח" },
  trade_timed_out: { en: "Trade deadline elapsed", ar: "انتهت مهلة الصفقة", he: "מועד העסקה חלף" },
  dispute_opened: { en: "Dispute opened", ar: "تم فتح نزاع", he: "נפתחה מחלוקת" },
  dispute_resolved: { en: "Dispute resolved", ar: "تم حل النزاع", he: "המחלוקת טופלה" },
  commission_recorded: { en: "Platform fees recorded", ar: "تم تسجيل رسوم المنصة", he: "עמלות הפלטפורמה נרשמו" },
  commission_paid: { en: "Platform fees paid", ar: "تم دفع رسوم المنصة", he: "עמלות הפלטפורמה שולמו" },
  buyer_evidence_uploaded: { en: "Buyer evidence uploaded", ar: "تم رفع إثبات المشتري", he: "אסמכתת הקונה הועלתה" },
  seller_evidence_uploaded: { en: "Seller evidence uploaded", ar: "تم رفع إثبات البائع", he: "אסמכתת המוכר הועלתה" },
  request_declined: { en: "Request declined", ar: "تم رفض الطلب", he: "הבקשה נדחתה" },
  price_offer_declined: { en: "Price offer declined", ar: "تم رفض عرض السعر", he: "הצעת המחיר נדחתה" },
  request_cancelled: { en: "Request cancelled", ar: "تم إلغاء الطلب", he: "הבקשה בוטלה" },
  buyer_confirmed_receipt: { en: "Buyer confirmed USDT receipt", ar: "أكد المشتري استلام USDT", he: "הקונה אישר קבלת USDT" },
  buyer_confirmation_overdue: { en: "Buyer confirmation overdue", ar: "تأخر تأكيد المشتري", he: "אישור הקונה מתעכב" },
  trade_closed_manually: { en: "Trade administratively closed", ar: "تم إغلاق الصفقة إداريًا", he: "העסקה נסגרה על ידי ההנהלה" },
  trade_inactivity_warning_sent: { en: "Inactivity reminder sent", ar: "تم إرسال تذكير بعدم النشاط", he: "נשלחה תזכורת חוסר פעילות" },
  completed_trade_corrected: { en: "Completed trade corrected by the owner", ar: "صحح مالك المنصة الصفقة المكتملة", he: "העסקה שהושלמה תוקנה על ידי הבעלים" },
  bank_details_revealed: { en: "Payment details shared securely", ar: "تمت مشاركة بيانات الدفع بأمان", he: "פרטי תשלום שותפו באופן מוגן" },
};

export function hasOwnerCorrectedReceipt(receipt?: TradeCompletionReceipt) {
  return receipt?.history?.some(entry => entry.event === "completed_trade_corrected") === true;
}

export function receiptEventLabel(event: string, locale: ReceiptLocale) {
  return RECEIPT_EVENT_LABELS[event]?.[locale] ?? (locale === "he" ? "עדכון העסקה" : locale === "ar" ? "تحديث الصفقة" : "Trade update");
}

export function receiptDate(value: string | null, locale: ReceiptLocale) {
  if (!value || !Number.isFinite(Date.parse(value))) return locale === "he" ? "לא נרשם" : locale === "ar" ? "غير مسجل" : "Not recorded";
  // The same explicitly named timezone in email, browser and native app.
  return new Intl.DateTimeFormat(locale === "he" ? "he-IL" : locale === "ar" ? "ar" : "en-GB", {
    dateStyle: "medium", timeStyle: "medium", timeZone: "UTC",
  }).format(new Date(value)) + " UTC";
}

type ReceiptDisplayRow = [label: string, value: string, isMoney?: boolean];

export function tradeReceiptDisplayRows(receipt: TradeCompletionReceipt, locale: ReceiptLocale): ReceiptDisplayRow[] {
  const t = (en: string, ar: string, he: string) => locale === "he" ? he : locale === "ar" ? ar : en;
  const missing = t("Not recorded", "غير مسجل", "לא נרשם");
  const methods: Record<string, string> = { "Bank Transfer": t("Bank transfer", "تحويل بنكي", "העברה בנקאית"), "Cardless ATM": t("Cardless ATM", "سحب من الصراف دون بطاقة", "משיכה ללא כרטיס"), "Face-to-Face": t("Face-to-Face", "لقاء شخصي", "מפגש פנים אל פנים"), "Wise (USD)": t("Wise (USD)", "Wise (دولار أمريكي)", "Wise (דולר אמריקאי)") };
  const method = Object.hasOwn(methods, receipt.paymentMethod) ? (methods[receipt.paymentMethod] ?? missing) : missing;
  const moneyRow = (label: string, value: string | null, currency = receipt.currency): ReceiptDisplayRow =>
    value === null ? [label, missing] : [label, `${value} ${currency}`, true];
  return [
    [t("Receipt number", "رقم الإيصال", "מספר קבלה"), receipt.receiptNumber],
    [t("Trade", "الصفقة", "עסקה"), receipt.tradeReference],
    [t("Buyer", "المشتري", "קונה"), receipt.buyerPublicId],
    [t("Seller", "البائع", "מוכר"), receipt.sellerPublicId],
    [t("Requested", "وقت الطلب", "מועד הבקשה"), receiptDate(receipt.createdAt, locale)],
    [t("Completed", "وقت الإتمام", "מועד ההשלמה"), receiptDate(receipt.completedAt, locale)],
    moneyRow(t("USDT amount", "كمية USDT", "כמות USDT"), receipt.usdtAmount, "USDT"),
    moneyRow(t("Price per USDT", "السعر لكل USDT", "מחיר לכל USDT"), receipt.pricePerUsdt),
    moneyRow(t("Trade subtotal", "قيمة الصفقة قبل الرسوم", "ערך העסקה לפני עמלות"), receipt.baseFiatAmount),
    moneyRow(t("Buyer fee included in payment", "رسوم المشتري المشمولة بالدفع", "עמלת הקונה הכלולה בתשלום"), receipt.buyerFeeFiat),
    moneyRow(hasOwnerCorrectedReceipt(receipt) ? t("Corrected trade total", "إجمالي الصفقة بعد التصحيح", "סכום העסקה המתוקן") : receipt.fiatAmountBasis ? t("Payment total reconstructed from saved quote", "إجمالي الدفع المحسوب من السعر المحفوظ", "סכום התשלום ששוחזר מהמחיר השמור") : t("Recorded payment total to seller", "إجمالي الدفع المسجل للبائع", "סכום התשלום הרשום למוכר"), receipt.fiatAmount),
    moneyRow(t("Buyer platform fee (USDT equivalent)", "رسوم المشتري للمنصة بما يعادل USDT", "עמלת הקונה לפלטפורמה (שווי ב־USDT)"), receipt.buyerFeeUsdt, "USDT"),
    moneyRow(t("Seller platform fee", "رسوم البائع للمنصة", "עמלת המוכר לפלטפורמה"), receipt.sellerFeeUsdt, "USDT"),
    moneyRow(t("Total platform fees assessed", "إجمالي رسوم المنصة المسجلة", "סך עמלות הפלטפורמה שנרשמו"), receipt.totalPlatformFeeUsdt, "USDT"),
    [t("Network", "الشبكة", "רשת"), receipt.network],
    [t("Payment method", "طريقة الدفع", "אמצעי תשלום"), method],
  ];
}

export function tradeReceiptRows(receipt: TradeCompletionReceipt, locale: ReceiptLocale): Array<[string, string]> {
  return tradeReceiptDisplayRows(receipt, locale).map(([label, value]) => [label, value]);
}

export function receiptNotice(receipt: TradeCompletionReceipt, locale: ReceiptLocale) {
  if (hasOwnerCorrectedReceipt(receipt)) return locale === "he"
    ? "הקבלה מציגה את הסכומים שתוקנו על ידי הבעלים. התשלומים שכבר נרשמו נשמרים בהיסטוריית התשלומים."
    : locale === "ar" ? "يعرض الإيصال المبالغ التي صحّحها المالك. يمكنك مراجعة الدفعات المسجّلة في سجل المدفوعات."
    : "This receipt shows the amounts corrected by the owner. Previously recorded payments remain in the payment history.";
  if (locale === "he") return receipt.source === "historical_record"
    ? "קבלה מהיסטוריית העסקה השמורה. פרטים או זמנים שלא נרשמו נשארים לא מוגדרים. רישום עמלה אינו מעיד ששולמה."
    : "הקבלה נשמרה עם השלמת העסקה. עמלת הקונה כלולה בסכום הכולל כאשר היא חלה; רישום עמלות אינו מעיד ששולמו לפלטפורמה.";
  if (receipt.source === "historical_record") return locale === "ar"
    ? "إيصال من السجل المحفوظ. أي بيانات أو أوقات غير مسجلة تبقى غير محددة. الرسوم المسجلة لا تعني أنها مدفوعة."
    : "Receipt from the saved trade record. Unrecorded details or times remain unspecified. Assessed fees do not indicate payment.";
  return locale === "ar"
    ? "تم حفظ هذا الإيصال عند إتمام الصفقة. رسوم المشتري مشمولة في إجمالي الدفع عند تطبيقها؛ الرسوم المسجلة لا تعني أنها مدفوعة للمنصة."
    : "Saved when the trade completed. The buyer fee is included in the payment total where applicable; assessed fees do not indicate payment to the platform.";
}

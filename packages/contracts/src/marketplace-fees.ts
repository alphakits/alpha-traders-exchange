import { canonicalizeTradeAmount } from "./trade-amount";

/** Multiplies a six-decimal USDT amount by a two-decimal unit price, rounded half-up to cents. */
export function calculateFiatAmount(usdtAmount: string, unitPrice: string) {
  const canonicalAmount = canonicalizeTradeAmount(usdtAmount);
  const priceMatch = unitPrice.match(/^(?:0|[1-9]\d*)(?:\.(\d{1,2}))?$/);
  if (!canonicalAmount || !priceMatch) return null;
  const [amountWhole, amountDecimal = ""] = canonicalAmount.split(".");
  const [priceWhole, priceDecimal = ""] = unitPrice.split(".");
  const amountMicrounits = BigInt(amountWhole!) * BigInt(1_000_000) + BigInt(amountDecimal.padEnd(6, "0"));
  const priceCents = BigInt(priceWhole!) * BigInt(100) + BigInt(priceDecimal.padEnd(2, "0"));
  const fiatCents = (amountMicrounits * priceCents + BigInt(500_000)) / BigInt(1_000_000);
  return `${fiatCents / BigInt(100)}.${(fiatCents % BigInt(100)).toString().padStart(2, "0")}`;
}

export function calculateBuyerFiatFee(fiatAmount: string) {
  const match = fiatAmount.match(/^(?:0|[1-9]\d*)(?:\.(\d{1,2}))?$/);
  if (!match) return null;
  const [wholePart, decimalPart = ""] = fiatAmount.split(".");
  const fiatCents = BigInt(wholePart!) * BigInt(100) + BigInt(decimalPart.padEnd(2, "0"));
  // One percent of fiat cents, rounded half-up to the nearest cent.
  const feeCents = (fiatCents + BigInt(50)) / BigInt(100);
  return `${feeCents / BigInt(100)}.${(feeCents % BigInt(100)).toString().padStart(2, "0")}`;
}

export function calculateBuyerFiatTotal(fiatAmount: string) {
  const fee = calculateBuyerFiatFee(fiatAmount);
  if (fee === null) return null;
  const [baseWhole, baseDecimal = ""] = fiatAmount.split(".");
  const [feeWhole, feeDecimal = ""] = fee.split(".");
  const baseCents = BigInt(baseWhole!) * BigInt(100) + BigInt(baseDecimal.padEnd(2, "0"));
  const feeCents = BigInt(feeWhole!) * BigInt(100) + BigInt(feeDecimal.padEnd(2, "0"));
  const totalCents = baseCents + feeCents;
  return `${totalCents / BigInt(100)}.${(totalCents % BigInt(100)).toString().padStart(2, "0")}`;
}

export const MARKETPLACE_FEE_POLICY = "buyer_seller_1pct_v1" as const;

export function calculateTradePaymentTotal(amount: string, price: string, includesBuyerFee = false) {
  const base = calculateFiatAmount(amount, price);
  if (base === null || !includesBuyerFee) return base;
  const canonicalAmount = canonicalizeTradeAmount(amount)!;
  const [whole, fraction = ""] = canonicalAmount.split(".");
  const [priceWhole, priceFraction = ""] = price.split(".");
  const micros = BigInt(whole!) * BigInt(1_000_000) + BigInt(fraction.padEnd(6, "0"));
  const priceCents = BigInt(priceWhole!) * BigInt(100) + BigInt(priceFraction.padEnd(2, "0"));
  // Round the inclusive total once. Rounding the base first creates gaps
  // (e.g. an exact 5,000 ILS ATM withdrawal becomes unrepresentable).
  const cents = (micros * priceCents * BigInt(101) + BigInt(50_000_000)) / BigInt(100_000_000);
  return `${cents / BigInt(100)}.${(cents % BigInt(100)).toString().padStart(2, "0")}`;
}

/** Allocate rounding to the displayed buyer fee so the two lines always sum to the total. */
export function calculateTradeBuyerFiatFee(amount: string, price: string) {
  const base = calculateFiatAmount(amount, price);
  const total = calculateTradePaymentTotal(amount, price, true);
  if (base === null || total === null) return null;
  const cents = (value: string) => BigInt(value.replace(".", ""));
  const fee = cents(total) - cents(base);
  return `${fee / BigInt(100)}.${(fee % BigInt(100)).toString().padStart(2, "0")}`;
}

export function sellerFeeResponsibilityNotice(locale: string) {
  if (locale === "he") return "בעסקאות חדשות: יש לשלם ל־Alpha עמלה כוללת של 2% ב־USDT לאחר ההשלמה (1% לכל צד). קבלו את מלוא התשלום לפני שליחת USDT; כל חוסר בחלק הקונה באחריות המוכר.";
  return locale === "ar"
    ? "للصفقات الجديدة: ادفع لألفا 2% بعملة USDT بعد الإكمال (1% لكل طرف). حصّل كامل الدفع قبل إرسال USDT؛ وتحمّل أي نقص في حصة المشتري."
    : "New trades: pay Alpha 2% in USDT after completion (1% each). Collect the full payment before sending USDT; cover any missing buyer fee yourself.";
}

/** One published fee policy for website and native terms, preserving legacy trades. */
export function marketplaceFeeTerms(locale: string) {
  return locale === "ar"
    ? "الصفقات الجديدة تحمل عمولة 1% على المشتري و1% على البائع، بإجمالي 2% من كمية USDT المتفق عليها. عمولة المشتري مشمولة في إجمالي الدفع الظاهر للبائع وبنفس وسيلة دفع الصفقة؛ ويستلم المشتري كامل كمية USDT. البائع مسؤول عن تحويل كامل الـ2% إلى Alpha Traders بعملة USDT بعد الإكمال، ويتحمل من ماله أي نقص في حصة المشتري. العمولات غير المدفوعة تمنع البائع من قبول صفقات جديدة أو الشراء أو إنشاء عروض حتى التحقق من السداد؛ تبقى عروضه الحالية ظاهرة وتستقبل طلبات المشترين، ويمكن إكمال الصفقات الحالية. تحتفظ الصفقات القديمة بشروط العمولة المعروضة عند تقديمها. أي تغيير لاحق في العمولات يُعلن قبل تطبيقه على صفقات جديدة."
    : "New trades carry a 1% buyer fee and a 1% seller fee, totaling 2% of the agreed USDT amount. The buyer fee is included in the displayed payment total to the seller through the trade's selected payment method; the buyer receives the full agreed USDT amount. After completion, the seller must remit the full 2% to Alpha Traders in USDT and cover any uncollected buyer fee from their own funds. Unpaid commissions prevent the seller from accepting new trades, buying, or creating listings until payment is verified. Existing listings remain visible and receive buyer requests; existing trades can finish. Legacy trades retain the fee terms shown when submitted. Future fee changes are announced before applying to new trades.";
}

/** Inverse of the inclusive payment total, retaining six-decimal USDT precision. */
export function calculateUsdtForPaymentTotal(total: string, price: string, includesBuyerFee = false) {
  if (!/^\d{1,12}(?:\.\d{1,2})?$/.test(total) || !/^\d{1,7}(?:\.\d{1,2})?$/.test(price)) return null;
  const cents = (value: string) => { const [whole, fraction = ""] = value.split("."); return BigInt(whole!) * BigInt(100) + BigInt(fraction.padEnd(2, "0")); };
  const totalCents = cents(total), priceCents = cents(price);
  if (totalCents <= BigInt(0) || priceCents <= BigInt(0)) return null;
  const divisor = priceCents * (includesBuyerFee ? BigInt(101) : BigInt(100));
  const micros = (totalCents * BigInt(100_000_000) + divisor / BigInt(2)) / divisor;
  const amount = `${micros / BigInt(1_000_000)}.${(micros % BigInt(1_000_000)).toString().padStart(6, "0")}`;
  const canonical = canonicalizeTradeAmount(amount);
  return canonical && calculateTradePaymentTotal(canonical, price, includesBuyerFee) === `${totalCents / BigInt(100)}.${(totalCents % BigInt(100)).toString().padStart(2, "0")}` ? canonical : null;
}

/** Receipt attestation uses the agreed inclusive total; never adds the buyer fee twice. */
export function tradePaymentReceiptConfirmation(locale: string, currency: string, total: string, includesBuyerFee: boolean) {
  const formatted = Number(total).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  if (locale === "he") return `אני מאשר שקיבלתי את מלוא הסכום ${currency} ${formatted}${includesBuyerFee ? ", כולל עמלת הקונה של 1%" : ""}. אין לאשר תשלום חסר. האישור מקדם את העסקה לשליחת USDT.`;
  return locale === "ar"
    ? `أؤكد أنني استلمت كامل المبلغ ${currency} ${formatted}${includesBuyerFee ? "، شاملاً عمولة المشتري 1%" : ""}. لا تؤكد إذا كان المبلغ ناقصاً. بعد التأكيد تتابع الصفقة إلى إرسال USDT.`
    : `I confirm I received the full ${currency} ${formatted}${includesBuyerFee ? ", including the buyer’s 1% fee" : ""}. Do not confirm a short payment. Confirming advances the trade to USDT delivery.`;
}

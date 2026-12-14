"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import { canonicalizeTradeAmount, canonicalizeNonNegativeTradeAmount } from "@alpha-traders/contracts";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { requestOwnerCommandOnce } from "@/lib/owner-account-command";
import type { CompletedTradeCorrectionSummary } from "@/lib/completed-trade-correction";
import type { TradeRoomLocale } from "@/lib/trade-room-copy";
import type { PurchaseRequest } from "@/types/alpha-exchange";

const copy = {
  open: ["Correct completed trade", "تصحيح الصفقة المكتملة", "תיקון עסקה שהושלמה"],
  amount: ["USDT sold", "كمية USDT المباعة", "כמות USDT שנמכרה"],
  buyerFee: ["Buyer fee", "عمولة المشتري", "עמלת הקונה"],
  sellerFee: ["Seller fee", "عمولة البائع", "עמלת המוכר"],
  current: ["Keep current fee rule", "الإبقاء على قاعدة العمولة الحالية", "שמירת כלל העמלה הנוכחי"],
  original: ["Use original trade rate", "تطبيق نسبة الصفقة الأصلية", "שימוש בשיעור העמלה המקורי"],
  percent: ["Set percentage (%)", "تحديد نسبة مئوية (%)", "קביעת אחוז (%)"],
  fixed: ["Set amount (USDT)", "تحديد مبلغ (USDT)", "קביעת סכום (USDT)"],
  reason: ["Reason for the audit log", "سبب التصحيح لسجل التدقيق", "סיבת התיקון לתיעוד"],
  preview: ["Preview correction", "معاينة التصحيح", "תצוגה מקדימה של התיקון"],
  confirm: ["Confirm correction", "تأكيد التصحيح", "אישור התיקון"],
  back: ["Edit correction", "تعديل التصحيح", "עריכת התיקון"],
  cancel: ["Cancel", "إلغاء", "ביטול"],
  working: ["Working…", "جارٍ التنفيذ…", "מתבצע…"],
  before: ["Before", "قبل", "לפני"],
  after: ["After", "بعد", "אחרי"],
  field: ["Trade details", "تفاصيل الصفقة", "פרטי העסקה"],
  fiatAmount: ["Buyer total", "إجمالي المشتري", "סך התשלום של הקונה"],
  commission: ["Total commission", "إجمالي العمولة", "סך העמלות"],
  listing: ["Listing balance", "رصيد الإعلان", "יתרת המודעה"],
  listingStatus: ["Listing status", "حالة الإعلان", "מצב המודעה"],
  sellerVolume: ["Seller lifetime volume", "إجمالي حجم تداول البائع", "מחזור המוכר המצטבר"],
  buyerVolume: ["Buyer lifetime volume", "إجمالي حجم تداول المشتري", "מחזור הקונה המצטבר"],
  sellerRank: ["Seller rank", "رتبة البائع", "דרגת המוכר"],
  buyerRank: ["Buyer rank", "رتبة المشتري", "דרגת הקונה"],
  balance: ["Commission still due on this trade", "العمولة المتبقية على هذه الصفقة", "יתרת העמלה לתשלום בעסקה זו"],
  credit: ["Seller commission credit", "رصيد عمولة لصالح البائع", "זיכוי עמלות למוכר"],
  success: ["Correction saved in the audit history.", "تم حفظ التصحيح في سجل التدقيق.", "התיקון נשמר ביומן הביקורת."],
  recover: ["Retry the same correction", "إعادة محاولة التصحيح نفسه", "ניסיון חוזר של אותו התיקון"],
  uncertain: ["The save could not be confirmed. Retry this same correction to check its result.", "تعذّر تأكيد الحفظ. أعد محاولة التصحيح نفسه للتحقق من النتيجة.", "לא התקבל אישור שמירה. יש לנסות שוב את אותו התיקון כדי לבדוק את התוצאה."],
  stale: ["The record changed or is currently locked. Check the latest details and preview again.", "تغيّر السجل أو أنه مقفل حاليًا. تحقق من التفاصيل وأعد المعاينة.", "הרשומה השתנתה או נעולה. יש לבדוק את הפרטים ולהציג תצוגה מקדימה שוב."],
  unavailable: ["Unable to load a verified preview. Try again.", "تعذّر تحميل معاينة مؤكدة. حاول مجددًا.", "לא ניתן להציג תצוגה מקדימה מאומתת. אפשר לנסות שוב."],
  access: ["Owner access is required. Check your sign-in.", "يجب تسجيل الدخول بحساب المالك.", "נדרשת הרשאת בעלים. יש לבדוק את ההתחברות."],
  invalid: ["Check the amount, fee rules, and reason.", "تحقق من الكمية وقواعد العمولة وسبب التصحيح.", "יש לבדוק את הכמות, כללי העמלה והסיבה."],
  refreshAction: ["Refresh trade details", "تحديث تفاصيل الصفقة", "רענון פרטי העסקה"],
  refresh: ["Saved. Refresh to see the latest trade details.", "تم الحفظ. حدّث الصفحة لعرض أحدث تفاصيل الصفقة.", "נשמר. יש לרענן להצגת פרטי העסקה המעודכנים."],
  retryLater: ["Too many requests. Wait a moment and retry.", "طلبات كثيرة. انتظر قليلًا ثم أعد المحاولة.", "יותר מדי בקשות. יש להמתין מעט ולנסות שוב."],
  audit: ["View correction details", "عرض تفاصيل التصحيح", "הצגת פרטי התיקון"],
} as const;

const statusLabels: Record<string, readonly [string, string, string]> = {
  bronze: ["Bronze", "برونزي", "ארד"], silver: ["Silver", "فضي", "כסף"], gold: ["Gold", "ذهبي", "זהב"],
  diamond: ["Diamond", "ماسي", "יהלום"], elite: ["Elite", "النخبة", "עילית"], platinum: ["Platinum", "بلاتيني", "פלטינה"],
  active: ["Active", "نشط", "פעילה"], paused: ["Paused", "متوقف مؤقتًا", "מושהית"], completed: ["Completed", "مكتمل", "הושלמה"],
  expired: ["Expired", "منتهي الصلاحية", "פג תוקף"], closed: ["Closed", "مغلق", "סגורה"],
  cancelled: ["Cancelled", "ملغى", "בוטלה"], matched: ["Matched", "تمت المطابقة", "הותאמה"], in_trade: ["In trade", "قيد التداول", "בעסקה"],
  pending: ["Pending", "قيد الانتظار", "ממתינה"], draft: ["Draft", "مسودة", "טיוטה"],
};
const langIndex = (locale: TradeRoomLocale) => locale === "ar" ? 1 : locale === "he" ? 2 : 0;
const labels = (locale: TradeRoomLocale, key: keyof typeof copy) => copy[key][langIndex(locale)];

type FeeMode = "keep" | "default" | "percent" | "fixed";
type FeeDraft = { mode: FeeMode; value: string };
type FeeRule = { mode: "default" } | { mode: "percent" | "fixed"; value: string };
type Submission = {
  operationId: string; reason: string; usdtAmount?: string; buyerFee?: FeeRule; sellerFee?: FeeRule;
};
type Preview = { summary: CompletedTradeCorrectionSummary; previewHash: string; submission: Submission };
type Props = { locale: TradeRoomLocale; request: Pick<PurchaseRequest, "id" | "usdtAmount" | "completedTradeCorrectionId" | "timeline">; onUpdated: () => void | Promise<void>; disabled?: boolean };
const blankFee: FeeDraft = { mode: "keep", value: "" };
function feeRule(draft: FeeDraft): FeeRule | null | undefined {
  if (draft.mode === "keep") return undefined;
  if (draft.mode === "default") return { mode: "default" };
  const value = canonicalizeNonNegativeTradeAmount(draft.value);
  return value === null || (draft.mode === "percent" && Number(value) > 100) ? null : { mode: draft.mode, value };
}

function money(amount: string, unit: string) {
  // Format the server's decimal string without rounding micro-USDT through Number.
  const [whole, fraction = ""] = amount.split(".");
  const decimals = fraction.replace(/0+$/, "").padEnd(2, "0");
  return `${whole.replace(/\B(?=(\d{3})+(?!\d))/g, ",")}.${decimals} ${unit}`;
}

function correctionSummary(value: unknown, requestId: string): value is CompletedTradeCorrectionSummary {
  if (!value || typeof value !== "object") return false;
  const item = value as Partial<CompletedTradeCorrectionSummary>;
  if (item.requestId !== requestId || typeof item.currency !== "string" ||
    typeof item.creditUsdt !== "string" || typeof item.outstandingUsdt !== "string") return false;
  return [item.before, item.after].every(side => side &&
    [side.usdtAmount, side.fiatAmount, side.buyerFeeUsdt, side.sellerFeeUsdt, side.commissionUsdt,
      side.sellerLifetimeVolumeUsdt, side.buyerLifetimeVolumeUsdt].every(v => typeof v === "string") &&
    [side.listingAvailableUsdt, side.listingStatus, side.sellerRank, side.buyerRank].every(v => v === null || typeof v === "string"));
}

function CorrectionFigures({ summary, locale }: { summary: CompletedTradeCorrectionSummary; locale: TradeRoomLocale }) {
  const t = (key: keyof typeof copy) => labels(locale, key);
  type Figures = CompletedTradeCorrectionSummary["before"];
  const rows: Array<[keyof typeof copy, keyof Figures, string?]> = [
    ["amount", "usdtAmount", "USDT"], ["fiatAmount", "fiatAmount", summary.currency],
    ["buyerFee", "buyerFeeUsdt", "USDT"], ["sellerFee", "sellerFeeUsdt", "USDT"], ["commission", "commissionUsdt", "USDT"],
    ["listing", "listingAvailableUsdt", "USDT"], ["listingStatus", "listingStatus"], ["sellerVolume", "sellerLifetimeVolumeUsdt", "USDT"],
    ["sellerRank", "sellerRank"], ["buyerVolume", "buyerLifetimeVolumeUsdt", "USDT"], ["buyerRank", "buyerRank"],
  ];
  const format = (value: string | null | undefined, unit?: string) => value == null ? "—"
    : unit ? money(value, unit) : statusLabels[value]?.[langIndex(locale)] ?? value;
  return <div className="space-y-3">
    <table className="w-full table-fixed text-start text-xs leading-5 sm:text-sm">
      <thead><tr className="text-[#AEB7C3]">
        <th scope="col" className="w-[36%] py-1 text-start">{t("field")}</th>
        <th scope="col" className="p-1 text-end">{t("before")}</th><th scope="col" className="p-1 text-end">{t("after")}</th>
      </tr></thead>
      <tbody>{rows.map(([label, key, unit]) => <tr key={key} className="border-t border-white/10">
        <th scope="row" className="py-2 pe-1 text-start font-normal text-[#D1D5DB]">{t(label)}</th>
        <td className="break-words p-1 text-end tabular-nums"><bdi>{format(summary.before[key], unit)}</bdi></td>
        <td className="break-words p-1 text-end font-semibold tabular-nums text-white"><bdi>{format(summary.after[key], unit)}</bdi></td>
      </tr>)}</tbody>
    </table>
    <dl className="space-y-1 rounded-xl border border-white/10 p-3 text-sm">
      <div className="flex flex-wrap justify-between gap-2"><dt>{t("balance")}</dt><dd><bdi dir="ltr">{money(summary.outstandingUsdt, "USDT")}</bdi></dd></div>
      {Number(summary.creditUsdt) > 0 && <div className="flex flex-wrap justify-between gap-2 text-emerald-300"><dt>{t("credit")}</dt><dd><bdi dir="ltr">{money(summary.creditUsdt, "USDT")}</bdi></dd></div>}
    </dl>
  </div>;
}

export function OwnerCorrectionAuditDetail({ value, requestId, locale }: { value: unknown; requestId: string; locale: TradeRoomLocale }) {
  const entry = value as { kind?: unknown; summary?: unknown } | null;
  if (entry?.kind !== "completed_trade_correction_v1" || !correctionSummary(entry.summary, requestId)) return null;
  return <details className="mt-2"><summary className="cursor-pointer py-2 text-amber-200">{labels(locale, "audit")}</summary>
    <CorrectionFigures summary={entry.summary} locale={locale} /></details>;
}

function FeeField({ side, value, locale, onChange }: { side: "buyerFee" | "sellerFee"; value: FeeDraft; locale: TradeRoomLocale; onChange: (draft: FeeDraft) => void }) {
  const t = (key: keyof typeof copy) => labels(locale, key);
  return <div className="space-y-2">
    <label className="block space-y-1 text-sm"><span>{t(side)}</span>
      <select value={value.mode} className="min-h-11 w-full rounded-xl border border-white/20 bg-[#101010] px-3 text-base" onChange={event => onChange({ mode: event.target.value as FeeMode, value: "" })}>
        <option value="keep">{t("current")}</option><option value="default">{t("original")}</option>
        <option value="percent">{t("percent")}</option><option value="fixed">{t("fixed")}</option>
      </select>
    </label>
    {(value.mode === "percent" || value.mode === "fixed") && <Input dir="ltr" aria-label={`${t(side)} (${value.mode === "fixed" ? "USDT" : "%"})`}
      inputMode="decimal" required maxLength={32} placeholder={value.mode === "fixed" ? "USDT" : "%"} value={value.value} onChange={event => onChange({ ...value, value: event.target.value })} />}
  </div>;
}

export function CompletedTradeCorrection({ locale, request, onUpdated, disabled }: Props) {
  const t = (key: keyof typeof copy) => labels(locale, key);
  const [open, setOpen] = useState(false);
  const [original, setOriginal] = useState("");
  const [quantity, setQuantity] = useState("");
  const [buyer, setBuyer] = useState<FeeDraft>(blankFee);
  const [seller, setSeller] = useState<FeeDraft>(blankFee);
  const [reason, setReason] = useState("");
  const [review, setReview] = useState<Preview | null>(null);
  const [uncertain, setUncertain] = useState(false);
  const [savedOperationId, setSavedOperationId] = useState<string | null>(null);
  const needsRefresh = savedOperationId !== null && request.completedTradeCorrectionId !== savedOperationId &&
    !request.timeline?.some(event => event.type === "completed_trade_corrected" && event.id === `timeline-correction-${savedOperationId}`);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const inFlight = useRef(false);
  const mounted = useRef(true);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);

  function start() {
    setOpen(true); setReview(null); setUncertain(false); setSavedOperationId(null); setError("");
    setOriginal(request.usdtAmount); setQuantity(request.usdtAmount); setBuyer(blankFee); setSeller(blankFee); setReason("");
  }
  async function refreshDetails() {
    try { await onUpdated(); } catch { /* The saved operation stays visible until a canonical read confirms it. */ }
  }
  async function retryReadback() {
    if (inFlight.current) return;
    inFlight.current = true; setBusy(true);
    try { await refreshDetails(); } finally {
      inFlight.current = false;
      if (mounted.current) setBusy(false);
    }
  }
  async function submit(event: FormEvent) {
    event.preventDefault();
    if (inFlight.current || disabled || !reason.trim()) return;
    inFlight.current = true;
    setBusy(true); setError("");
    const apply = review !== null;
    try {
      const normalizedQuantity = canonicalizeTradeAmount(quantity);
      const buyerRule = feeRule(buyer);
      const sellerRule = feeRule(seller);
      if (!normalizedQuantity || buyerRule === null || sellerRule === null) {
        setError(t("invalid"));
        return;
      }
      const submission: Submission = review?.submission ?? {
        operationId: crypto.randomUUID(), reason: reason.trim(),
        ...(normalizedQuantity === canonicalizeTradeAmount(original) ? {} : { usdtAmount: normalizedQuantity }),
        buyerFee: buyerRule, sellerFee: sellerRule,
      };
      const result = await requestOwnerCommandOnce(`/api/alpha-exchange/admin/trades/${encodeURIComponent(request.id)}/correction`, "POST", {
        ...submission, mode: apply ? "apply" : "preview", ...(review ? { previewHash: review.previewHash } : {}),
      }, globalThis.fetch, 25_000);
      if (!mounted.current) return;
      const response = result.payload as { ok?: boolean; previewHash?: string; preview?: unknown; error?: string } | null;
      if (!result.ok) {
        if ([400, 401, 403, 404, 409].includes(result.status)) {
          setReview(null); setUncertain(false);
          const hint = result.status === 401 || result.status === 403 ? t("access") : result.status === 400 ? t("invalid") : t("stale");
          setError(typeof response?.error === "string" && response.error !== hint ? `${hint} ${response.error}` : hint);
          return;
        }
        if (result.status === 429) { setError(t("retryLater")); return; }
        throw new Error("Unconfirmed response");
      }
      if (!response?.ok || typeof response.previewHash !== "string" || !response.previewHash || !correctionSummary(response.preview, request.id)) throw new Error("Unconfirmed response");
      if (apply && response.previewHash !== review.previewHash) throw new Error("Unexpected correction confirmation");
      if (!apply) { setReview({ summary: response.preview, previewHash: response.previewHash, submission }); return; }
      setUncertain(false); setSavedOperationId(submission.operationId); setOpen(false); setReview(null);
      await refreshDetails();
    } catch {
      if (!mounted.current) return;
      setUncertain(apply); setError(apply ? t("uncertain") : t("unavailable"));
    } finally {
      inFlight.current = false;
      if (mounted.current) setBusy(false);
    }
  }

  return <div className="mt-4 border-t border-amber-300/20 pt-4">
    {!open ? <Button type="button" className="min-h-11 whitespace-normal" disabled={disabled || busy || needsRefresh} variant="exchange-secondary" onClick={start}>{t("open")}</Button> :
      <form className="space-y-3 rounded-xl border border-white/15 bg-black/35 p-3" onSubmit={event => void submit(event)}>
        <h3 className="font-semibold text-white">{t("open")}</h3>
        {review ? <>
          <CorrectionFigures summary={review.summary} locale={locale} />
          <p className="text-sm text-[#D1D5DB]"><strong>{t("reason")}</strong> · <bdi>{review.submission.reason}</bdi></p>
        </> : <fieldset className="space-y-3" disabled={disabled || busy}>
          <label className="block space-y-1 text-sm"><span>{t("amount")}</span><Input inputMode="decimal" dir="ltr" value={quantity} maxLength={32} required onChange={event => setQuantity(event.target.value)} /></label>
          <div className="grid gap-3 sm:grid-cols-2"><FeeField side="buyerFee" value={buyer} locale={locale} onChange={setBuyer} /><FeeField side="sellerFee" value={seller} locale={locale} onChange={setSeller} /></div>
          <label className="block space-y-1 text-sm"><span>{t("reason")}</span><Textarea required rows={2} className="min-h-16" maxLength={500} dir="auto" value={reason} onChange={event => setReason(event.target.value)} /></label>
        </fieldset>}
        <div className="flex flex-wrap gap-2">
          <Button type="submit" disabled={disabled || busy || !reason.trim() || (!review && quantity.trim() === original && buyer.mode === "keep" && seller.mode === "keep")}>
            {busy ? t("working") : uncertain ? t("recover") : review ? t("confirm") : t("preview")}
          </Button>
          {!uncertain && <Button type="button" variant="secondary" disabled={busy} onClick={() => { setError(""); if (review) setReview(null); else setOpen(false); }}>
            {review ? t("back") : t("cancel")}
          </Button>}
        </div>
      </form>}
    {error && <p role="alert" dir="auto" className="mt-2 text-sm text-amber-200">{error}</p>}
    {needsRefresh && !busy && <div className="mt-2">
      <p role="alert" className="text-sm text-amber-200">{t("refresh")}</p>
      <Button type="button" variant="secondary" onClick={() => void retryReadback()}>{t("refreshAction")}</Button>
    </div>}
    {savedOperationId && <p role="status" className="mt-2 text-sm text-emerald-300">{t("success")}</p>}
  </div>;
}

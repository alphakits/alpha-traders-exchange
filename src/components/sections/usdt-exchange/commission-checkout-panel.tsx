"use client";
import { formatMoneyAmount, formatMoneyNumber } from "@/lib/accent-text";
import { currencyText, moneyText } from "@/components/ui/currency-text";
import { COMMISSION_TOLERANCE_MICROS, COMMISSION_TOLERANCE_USDT } from "@/lib/commission-tolerance.mjs";
import { commissionAmountInput, formatCommissionAmount } from "@alpha-traders/contracts";
import Link from "next/link";
import { ChevronDown, CircleCheck, Clock3, Copy, RefreshCw, ShieldCheck, Wallet } from "lucide-react";
import { HelpDetails } from "@/components/ui/help-details";
import { GroupedDecimalInput } from "./usdt-number-input";
import { CommissionNetworkFeeNotice } from "./commission-network-fee-notice";
import { useCallback, useEffect, useRef, useState } from "react";
import { useOptionalCanonicalSession } from "@/components/auth/canonical-session-provider";
import { runClientRequest } from "@/lib/client-request-deadline";
import { checkoutWalletAddress } from "@/lib/commission-checkout-destination";
import type { CommissionCheckout } from "@/lib/commission-checkout-workflow";
import type { CommissionPaymentSummary } from "@/lib/commission-shortfall-ledger";
type PaymentNetwork = "TRC20" | "BEP20" | "ERC20";
const paymentNetworks: readonly PaymentNetwork[] = ["TRC20", "BEP20", "ERC20"];
interface CheckoutState {
  status: "ready" | "waiting" | "paid" | "changed";
  checkout: CommissionCheckout | null;
  walletAddress: string | null;
  pendingCount: number;
  totalDueUsdt: number;
  carriedShortfallUsdt?: number;
  correctionCreditUsdt?: number;
  amountBreakdown?: { commissionsUsdt: number; previousPaymentBalanceUsdt: number };
  lastPayment?: CommissionPaymentSummary | null;
  checkedAt?: string;
  lastVerificationCheckAt?: string;
  verificationCode?: string;
  canChangeNetwork?: boolean;
  allowedNewNetworks?: PaymentNetwork[];
  legacyPaymentInstructionsRetired?: boolean;
}
const ENDPOINT = "/api/alpha-exchange/commissions/checkout";
function valid(value: unknown): value is CheckoutState {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const state = value as CheckoutState;
  const nonNegativeAmount = (amount: unknown): amount is number => typeof amount === "number" && Number.isFinite(amount)
    && amount >= 0 && Number.isSafeInteger(Math.round(amount * 1e6));
  if (state.amountBreakdown !== undefined) {
    const breakdown = state.amountBreakdown;
    if (!breakdown || !nonNegativeAmount(breakdown.commissionsUsdt) || !nonNegativeAmount(breakdown.previousPaymentBalanceUsdt)
      || Math.round(breakdown.commissionsUsdt * 1e6) + Math.round(breakdown.previousPaymentBalanceUsdt * 1e6)
        !== Math.round(state.totalDueUsdt * 1e6)) return false;
  }
  if (state.lastPayment != null) {
    const payment = state.lastPayment;
    if (![payment.dueUsdt, payment.receivedUsdt, payment.carriedUsdt].every(nonNegativeAmount)
      || payment.dueUsdt <= 0 || payment.receivedUsdt <= 0
      || Math.round(payment.carriedUsdt * 1e6) !== Math.max(0, Math.round(payment.dueUsdt * 1e6) - Math.round(payment.receivedUsdt * 1e6))) return false;
    if (payment.confirmation !== undefined && (!payment.confirmation
      || payment.confirmation.source !== "automatic_blockchain"
      || !paymentNetworks.includes(payment.confirmation.network)
      || typeof payment.confirmation.confirmedAt !== "string"
      || !Number.isFinite(Date.parse(payment.confirmation.confirmedAt)))) return false;
  }
  if (state.correctionCreditUsdt !== undefined && !nonNegativeAmount(state.correctionCreditUsdt)) return false;
  if (state.carriedShortfallUsdt !== undefined && (!Number.isFinite(state.carriedShortfallUsdt) || state.carriedShortfallUsdt < 0)) return false;
  if (state.legacyPaymentInstructionsRetired !== undefined && typeof state.legacyPaymentInstructionsRetired !== "boolean") return false;
  if (state.legacyPaymentInstructionsRetired && (state.checkout && !state.checkout.onchainRoute
    || (state.status === "ready" && state.pendingCount !== 0 && state.allowedNewNetworks === undefined))) return false;
  if (state.allowedNewNetworks !== undefined && (!Array.isArray(state.allowedNewNetworks)
    || new Set(state.allowedNewNetworks).size !== state.allowedNewNetworks.length
    || state.allowedNewNetworks.some(network => !paymentNetworks.includes(network)))) return false;
  if (state.canChangeNetwork !== undefined && typeof state.canChangeNetwork !== "boolean") return false;
  if (!["ready", "waiting", "paid", "changed"].includes(state.status)
    || !Number.isSafeInteger(state.pendingCount) || state.pendingCount < 0
    || !Number.isFinite(state.totalDueUsdt) || state.totalDueUsdt < 0
    || (state.pendingCount === 0) !== (state.totalDueUsdt === 0)) return false;
  if (state.status === "paid" && state.pendingCount !== 0) return false;
  if (state.status === "ready" || state.status === "paid") return state.checkout === null && state.walletAddress === null;
  const checkout = state.checkout;
  return Boolean(checkout && typeof checkout === "object" && !Array.isArray(checkout)
    && typeof checkout.id === "string" && checkout.id && typeof checkout.sellerId === "string" && checkout.sellerId
    && Number.isSafeInteger(checkout.expectedMicros) && checkout.expectedMicros > 0
    && Number.isSafeInteger(checkout.dueMicros) && checkout.dueMicros > 0
    && Math.abs(checkout.expectedMicros - checkout.dueMicros) <= COMMISSION_TOLERANCE_MICROS
    && (checkout.roundedMicros === undefined || (Number.isSafeInteger(checkout.roundedMicros)
      && checkout.roundedMicros === Math.ceil(checkout.expectedMicros / 1e6) * 1e6
      && checkout.roundedMicros > checkout.expectedMicros && checkout.roundedMicros >= checkout.dueMicros
      && checkout.roundedMicros - checkout.dueMicros <= COMMISSION_TOLERANCE_MICROS))
    && (state.status !== "waiting" || state.pendingCount > 0)
    && paymentNetworks.includes(checkout.network)
    && typeof state.walletAddress === "string" && state.walletAddress.length > 0
    && state.walletAddress === checkoutWalletAddress(checkout));
}
type PanelProps = { isAr: boolean; embedded?: boolean; onSettled?: () => void | Promise<void> };
export function CommissionCheckoutPanel(props: PanelProps) {
  const session = useOptionalCanonicalSession();
  // Account changes must discard the previous seller's amounts and requests.
  return <CheckoutContent key={session ? session.user?.id ?? "signed-out" : "server-authorized"}
    {...props} sellerId={session?.user?.id} sessionAvailable={!session || Boolean(session.user)} />;
}
function CheckoutContent({ isAr, embedded = false, onSettled, sessionAvailable, sellerId }: PanelProps & { sessionAvailable: boolean; sellerId?: string }) {
  // Save just the seller's unsubmitted network choice. The server alone supplies
  // issued instructions, balances, verification and switches on every return.
  const preferenceKey = sellerId ? "alpha:commission:network:" + sellerId : null;
  const restored = useRef(false);
  const lastCheckoutId = useRef<string | null>(null);
  const [data, setData] = useState<CheckoutState | null>(null);
  const [network, setNetwork] = useState<PaymentNetwork>("TRC20");
  const [amount, setAmount] = useState("");
  const [confirmedNetwork, setConfirmedNetwork] = useState<PaymentNetwork | null>(null);
  const notSent = confirmedNetwork === network;
  const [editingCheckoutId, setEditingCheckoutId] = useState<string | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [checking, setChecking] = useState(false);
  const [authorized, setAuthorized] = useState(sessionAvailable);
  const [copied, setCopied] = useState("");
  const controller = useRef<AbortController | null>(null);
  const mutation = useRef<AbortController | null>(null);
  const authorizedRef = useRef(sessionAvailable);
  const mounted = useRef(true);
  const settledNotified = useRef(false);
  const hadPendingPayment = useRef(false);
  const successRef = useRef<HTMLElement | null>(null);
  const completionNavigationCleanup = useRef<(() => void) | null>(null);
  const settledCallback = useRef(onSettled);
  const lastTotalDue = useRef<number | null>(null);
  useEffect(() => { settledCallback.current = onSettled; }, [onSettled]);
  useEffect(() => () => completionNavigationCleanup.current?.(), []);
  useEffect(() => {
    if (data && data.pendingCount > 0) {
      hadPendingPayment.current = true;
      completionNavigationCleanup.current?.();
    }
    if (data?.status === "paid" && data.pendingCount === 0 && !settledNotified.current) {
      settledNotified.current = true;
      const shouldReveal = hadPendingPayment.current;
      hadPendingPayment.current = false;
      // Refresh the seller's permissions first: that update can remove cards
      // above this receipt and must not move the confirmation off-screen.
      const refreshed = Promise.resolve().then(() => settledCallback.current?.()).catch(() => undefined);
      if (shouldReveal) {
        completionNavigationCleanup.current?.();
        let cancelled = false;
        let firstFrame = 0;
        let secondFrame = 0;
        const cancel = () => {
          if (cancelled) return;
          cancelled = true;
          window.cancelAnimationFrame(firstFrame);
          window.cancelAnimationFrame(secondFrame);
          for (const event of ["pointerdown", "keydown", "wheel", "touchmove"] as const) document.removeEventListener(event, cancel, true);
          if (completionNavigationCleanup.current === cancel) completionNavigationCleanup.current = null;
        };
        completionNavigationCleanup.current = cancel;
        for (const event of ["pointerdown", "keydown", "wheel", "touchmove"] as const) document.addEventListener(event, cancel, { capture: true, passive: true });
        void refreshed.then(() => {
          if (cancelled || !mounted.current) { cancel(); return; }
          firstFrame = window.requestAnimationFrame(() => {
            secondFrame = window.requestAnimationFrame(() => {
              const target = successRef.current;
              if (cancelled || !mounted.current || !target?.isConnected) { cancel(); return; }
              target.focus({ preventScroll: true });
              target.scrollIntoView?.({
                behavior: window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth",
                block: "start",
              });
              cancel();
            });
          });
        });
      }
    } else if (data && data.pendingCount > 0) settledNotified.current = false;
  }, [data]);
  const message = (en: string, ar: string) => isAr ? ar : en;
  const cancelRead = useCallback(() => {
    const current = controller.current;
    controller.current = null;
    current?.abort();
    if (mounted.current) setChecking(false);
  }, []);
  const deny = useCallback(() => {
    authorizedRef.current = false;
    cancelRead();
    const current = mutation.current;
    mutation.current = null;
    current?.abort();
    setAuthorized(false); setData(null); setAmount(""); setConfirmedNetwork(null); setEditingCheckoutId(null); setCopied(""); setBusy(false); setChecking(false);
    lastTotalDue.current = null;
    setError(isAr ? "سجّل الدخول بحساب البائع." : "Sign in with your seller account.");
  }, [cancelRead, isAr]);
  const refresh = useCallback(async () => {
    if (!mounted.current || controller.current || mutation.current || !authorizedRef.current
      || document.hidden || navigator.onLine === false) return;
    const current = new AbortController(); controller.current = current;
    setChecking(true);
    try {
      const { response, value } = await runClientRequest(current, 12_000, async (signal) => {
        const response = await fetch(ENDPOINT, { cache: "no-store", credentials: "same-origin", signal });
        if (response.status === 401 || response.status === 403) return { response, value: null };
        return { response, value: await response.json() as unknown };
      });
      if (!mounted.current || controller.current !== current || current.signal.aborted || !authorizedRef.current) return;
      if (response.status === 401 || response.status === 403) {
        deny();
        return;
      }
      if (!response.ok || !valid(value) || (sellerId && value.checkout && value.checkout.sellerId !== sellerId)) throw new Error("unavailable");
      const totalChanged = lastTotalDue.current !== value.totalDueUsdt;
      lastTotalDue.current = value.totalDueUsdt;
      setData(value); setError("");
      const allowed = value.allowedNewNetworks;
      const checkoutId = value.checkout?.id ?? null;
      if (totalChanged || checkoutId !== lastCheckoutId.current || value.verificationCode || allowed?.length === 0) {
        setConfirmedNetwork(null); setEditingCheckoutId(null); setCopied("");
      }
      lastCheckoutId.current = checkoutId;
      if (preferenceKey && (checkoutId || !value.pendingCount)) {
        try { window.localStorage.removeItem(preferenceKey); } catch { /* Optional preference. */ }
      }
      if (allowed === undefined || allowed.length > 0) {
        const choices = allowed ?? paymentNetworks.slice(0, 2);
        let draft: PaymentNetwork | null = null;
        if (!restored.current && preferenceKey && !checkoutId && value.pendingCount) {
          try { draft = window.localStorage.getItem(preferenceKey) as PaymentNetwork | null; } catch { /* Private browsing. */ }
        }
        restored.current = true;
        setNetwork(current => draft && choices.includes(draft) ? draft : choices.includes(current) ? current : choices[0]!);
      }
      setAmount((previous) => totalChanged ? commissionAmountInput(value.totalDueUsdt) : previous || commissionAmountInput(value.totalDueUsdt));
    } catch {
      if (mounted.current && controller.current === current) { setData(null); setConfirmedNetwork(null); setEditingCheckoutId(null); setCopied(""); setError(isAr ? "تعذر تحديث حالة الدفع. لا ترسل دفعة أخرى؛ أعد المحاولة." : "Payment status is unavailable. Do not send another payment; retry the status check."); }
    } finally { if (controller.current === current) { controller.current = null; if (mounted.current) setChecking(false); } }
  }, [deny, isAr, preferenceKey, sellerId]);
  useEffect(() => {
    mounted.current = true; setBusy(false);
    if (!authorizedRef.current) deny();
    else void refresh();
    const poll = () => {
      if (document.hidden || navigator.onLine === false) cancelRead();
      else void refresh();
    };
    const balanceChanged = () => {
      // Only a new authenticated GET can change the displayed receipt. Drop
      // any in-flight read that might still show the previous payment details.
      if (mutation.current) return;
      cancelRead();
      poll();
    };
    const resume = (event: PageTransitionEvent) => {
      if (!event.persisted) return;
      setData(null); setConfirmedNetwork(null); setEditingCheckoutId(null); setCopied("");
      balanceChanged();
    };
    window.addEventListener("pageshow", resume);
    const timer = setInterval(poll, 30_000);
    window.addEventListener("alpha-commission-changed", balanceChanged);
    window.addEventListener("focus", poll); document.addEventListener("visibilitychange", poll);
    window.addEventListener("online", poll); window.addEventListener("offline", poll);
    window.addEventListener("alpha-auth-signed-out", deny);
    return () => {
      mounted.current = false; clearInterval(timer);
      window.removeEventListener("pageshow", resume);
      window.removeEventListener("alpha-commission-changed", balanceChanged);
      window.removeEventListener("focus", poll); document.removeEventListener("visibilitychange", poll);
      window.removeEventListener("online", poll); window.removeEventListener("offline", poll);
      window.removeEventListener("alpha-auth-signed-out", deny);
      cancelRead();
      const current = mutation.current; mutation.current = null; current?.abort();
    };
  }, [cancelRead, deny, refresh]);
  const allowedNetworks: readonly PaymentNetwork[] = data?.allowedNewNetworks ?? ["TRC20", "BEP20"];
  const changingNetwork = Boolean(data?.status === "waiting" && !data.verificationCode && data.checkout && allowedNetworks.some(id => id !== data.checkout?.network) && editingCheckoutId === data.checkout.id && data.canChangeNetwork === true);
  const chooseNetwork = (next: PaymentNetwork) => {
    if (busy || !allowedNetworks.includes(next)) return;
    if (next !== network) setConfirmedNetwork(null);
    setNetwork(next);
    if (preferenceKey && !data?.checkout) {
      try { window.localStorage.setItem(preferenceKey, next); } catch { /* Checkout works without storage. */ }
    }
  };
  async function create() {
    if (mutation.current || !data || data.verificationCode || !notSent || !authorizedRef.current || (data.checkout && !changingNetwork) || navigator.onLine === false) return;
    if (!allowedNetworks.includes(network) || (changingNetwork && network === data.checkout?.network)) return;
    cancelRead();
    const current = new AbortController(); mutation.current = current;
    setBusy(true); setError("");
    let reconcile = true;
    let mutationError = "";
    try {
      const { response, result } = await runClientRequest(current, 20_000, async (signal) => {
        const response = await fetch(ENDPOINT, { method: "POST", credentials: "same-origin", headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ network, hasNotPaidYet: true,
            ...(changingNetwork ? { currentCheckoutId: data.checkout!.id } : { desiredAmount: amount }) }), signal });
        if (response.status === 401 || response.status === 403) return { response, result: null };
        return { response, result: await response.json() as unknown };
      });
      if (!mounted.current || mutation.current !== current || !authorizedRef.current) return;
      if (response.status === 401 || response.status === 403) { deny(); return; }
      if (!response.ok && result && typeof result === "object" && "error" in result && result.error === "outside_tolerance") {
        reconcile = false;
        setError(isAr ? `المبلغ يجب أن يكون ضمن فرق ${COMMISSION_TOLERANCE_USDT} USDT من مجموع العمولات.` : `The amount must be within ${COMMISSION_TOLERANCE_USDT} USDT of the commission total.`);
      } else if (!response.ok) {
        mutationError = message("The payment instructions could not be changed. Check the current status before sending.", "تعذر تغيير تعليمات الدفع. راجع الحالة الحالية قبل الإرسال.");
        if (result && typeof result === "object" && "error" in result && result.error === "payment_in_progress") {
          mutationError = message("A payment is already being checked. Keep the current network and do not send again.", "يجري التحقق من دفعة بالفعل. أبقِ الشبكة الحالية ولا تُعد الإرسال.");
        }
      }
    } catch {
      // A lost response can still mean the server issued the checkout. Read its
      // canonical state; never automatically repeat a financial mutation.
    } finally {
      if (mounted.current && mutation.current === current && authorizedRef.current) {
        mutation.current = null;
        if (reconcile) {
          setData(null); setConfirmedNetwork(null); setEditingCheckoutId(null); setCopied("");
          setError(isAr ? "جارٍ التحقق من حالة الدفع. لا ترسل دفعة أخرى." : "Checking the payment status. Do not send another payment.");
          await refresh();
          if (mounted.current && authorizedRef.current && mutationError) setError(mutationError);
        }
        if (mounted.current && authorizedRef.current) setBusy(false);
      }
    }
  }
  async function copy(text: string, label: string) {
    try { await navigator.clipboard.writeText(text); setCopied(label); }
    catch { setCopied(""); setError(message("Copy unavailable. Select and copy the complete value manually.", "تعذر النسخ. حدّد القيمة كاملة وانسخها.")); }
  }
  const checkout = data?.checkout;
  const formatted = checkout ? (checkout.expectedMicros / 1e6).toFixed(6) : "";
  const displayAmountIsRounded = Boolean(checkout && checkout.expectedMicros % 10_000 !== 0);
  const formatAmount = (value: number) => `${formatMoneyAmount(value)} USDT`;
  const controls = "w-full rounded-xl border border-white/15 bg-slate-950/80 px-4 py-3 text-white outline-none transition-colors focus:border-sky-300/70 focus:ring-2 focus:ring-sky-300/15 disabled:opacity-50";
  const isPaid = data?.status === "paid" && data.pendingCount === 0;
  const isEmpty = data?.status === "ready" && data.pendingCount === 0;
  const confirmation = isPaid ? data.lastPayment?.confirmation : undefined;
  const canChooseAnotherNetwork = Boolean(checkout && data?.status === "waiting" && !data.verificationCode && allowedNetworks.some(id => id !== checkout.network) && data?.canChangeNetwork === true);
  const chainName = (value: PaymentNetwork) => ({ TRC20: "TRON", BEP20: "BNB Smart Chain", ERC20: "Ethereum" })[value];
  const beginNetworkChange = () => {
    if (!checkout || busy || !canChooseAnotherNetwork) return;
    setEditingCheckoutId(checkout.id);
    setNetwork(allowedNetworks.includes(checkout.network) ? checkout.network : allowedNetworks[0]!);
    setConfirmedNetwork(null);
    setCopied("");
    setError("");
  };
  return <section id="commission-checkout" tabIndex={-1} dir={isAr ? "rtl" : "ltr"} aria-label={message("Commission payment", "دفع العمولة")}
    className="commission-checkout-surface mx-auto w-full max-w-2xl scroll-mt-48 space-y-4 rounded-3xl border border-white/10 bg-slate-950/70 p-4 text-white shadow-xl shadow-black/10 outline-none sm:p-6">
    {!embedded ? <Link className="inline-flex min-h-11 items-center text-sm text-[#A9D8F3] transition-colors hover:text-white" href={`/${isAr ? "ar" : "en"}/usdt-exchange`}>{message("Back to marketplace", "العودة للسوق")}</Link> : null}
    <header className="flex items-center gap-3">
      <span aria-hidden="true" className="flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl border border-sky-200/15 bg-sky-200/10 text-xl">{isPaid ? "✨" : "💳"}</span>
      <div className="min-w-0">
        <h1 className="text-xl font-bold sm:text-2xl">{isPaid && data.lastPayment ? message("Payment complete", "اكتمل الدفع") : isPaid || isEmpty ? message("No commission due", "لا توجد عمولة مستحقة") : message("Pay commission", "دفع العمولة")}</h1>
        <p className="mt-1 text-xs leading-5 text-slate-400">{isPaid || isEmpty ? message("Your commission is up to date.", "عمولاتك مسددة حاليًا.") : data?.verificationCode ? message("We’re checking your payment. Do not send again.", "نتحقق من دفعتك. لا تُعد الإرسال.")
          : checkout && !changingNetwork ? message("Already sent? Wait for confirmation. Do not send again.", "أرسلت الدفعة؟ انتظر التأكيد ولا تُعد الإرسال.")
          : message("Choose a network and confirm you haven’t sent payment to see the wallet address.", "اختر الشبكة وأكّد أنك لم ترسل الدفعة بعد لعرض عنوان المحفظة.")}</p>
      </div>
    </header>
    {error ? <p role="alert" className="rounded-xl border border-amber-300/25 bg-amber-300/5 p-3 text-sm leading-6 text-amber-100">{currencyText(error)}</p> : null}
    {data && (data.correctionCreditUsdt ?? 0) > 0 ? <p className="rounded-xl border border-emerald-400/25 bg-emerald-400/5 p-3 text-sm text-emerald-200">
      {message("Unapplied credit from corrected trades", "رصيد دائن غير مستخدم من صفقات مصححة")} · <bdi dir="ltr">{formatCommissionAmount(data.correctionCreditUsdt!)} USDT</bdi>
    </p> : null}
    {!data && !error ? <p role="status" className="rounded-xl bg-white/5 p-4 text-sm">{message("Loading your commissions…", "جارٍ تحميل العمولات…")}</p> : null}
    {data && !isPaid && !isEmpty ? <ol aria-label={message("Payment steps", "خطوات الدفع")} className="grid grid-cols-3 gap-2 text-center text-xs">
      {[message("1 · Network", "١ · الشبكة"), message("2 · Payment", "٢ · الدفع"), message("3 · Confirmed", "٣ · التأكيد")].map((label, index) => <li key={index}
        aria-current={index === (checkout && !changingNetwork ? 1 : 0) ? "step" : undefined}
        className={index === (checkout && !changingNetwork ? 1 : 0) ? "rounded-xl border border-sky-300/25 bg-sky-300/10 px-2 py-2.5 font-semibold text-sky-100" : "rounded-xl border border-white/5 bg-white/[0.025] px-2 py-2.5 text-slate-400"}>{label}</li>)}
    </ol> : null}
    {isPaid ? <section ref={successRef} tabIndex={-1} aria-labelledby="commission-payment-confirmed" className="scroll-mt-48 overflow-hidden rounded-2xl border border-emerald-300/30 bg-emerald-300/[0.07] p-5 outline-none sm:p-6" data-testid="commission-payment-success">
      <div role="status" aria-live="polite" className="space-y-4">
        <div className="flex items-start gap-3">
          <span className="inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-emerald-300/15 text-emerald-200"><CircleCheck aria-hidden="true" className="h-6 w-6" /></span>
          <div className="min-w-0 space-y-2">
            <h2 id="commission-payment-confirmed" className="text-lg font-bold text-emerald-100">{data.lastPayment ? message("Payment confirmed", "تم تأكيد الدفع") : message("All clear", "كل شيء جاهز")}</h2>
            <p className="text-sm leading-6 text-emerald-50">{confirmation
              ? message("Payment received and confirmed automatically by the blockchain.", "تم استلام الدفعة وتأكيدها تلقائيًا عبر البلوكشين.")
              : data.lastPayment ? message("Payment verified. No commission payment is due now.", "تم تأكيد الدفع. لا توجد دفعة عمولة مستحقة الآن.")
              : message("No commission payment is due now.", "لا توجد دفعة عمولة مستحقة الآن.")}</p>
          </div>
        </div>
        {data.lastPayment ? <dl className="rounded-xl bg-black/20 p-4">
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <dt className="text-sm text-emerald-100">{message("Amount received", "المبلغ المستلم")}</dt>
            <dd className="currency-money text-2xl font-bold text-emerald-200" dir="ltr" data-testid="commission-confirmed-received">{formatAmount(data.lastPayment.receivedUsdt)}</dd>
          </div>
          {confirmation ? <div className="mt-2 flex flex-wrap items-baseline justify-between gap-2 text-sm">
            <dt className="text-emerald-100">{message("Confirmed network", "الشبكة المؤكدة")}</dt><dd dir="ltr" className="text-white">{confirmation.network}</dd>
          </div> : null}
        </dl> : null}
        <p className="text-sm leading-6 text-emerald-50">{message("Your commission restriction is cleared. No extra commission payment is needed now.", "تم رفع قيد العمولة. لا تحتاج إلى دفعة عمولة إضافية الآن.")}</p>
      </div>
      <Link href={`/${isAr ? "ar" : "en"}/usdt-exchange#create-listing`} className="mt-5 flex min-h-12 w-full items-center justify-center rounded-xl bg-emerald-300 px-4 py-3 text-center font-bold text-slate-950 transition-colors hover:bg-emerald-200 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-emerald-200">{message("Continue selling", "متابعة البيع")}</Link>
    </section> : null}
    {data && !isPaid && !isEmpty ? <section className="space-y-4" data-testid="commission-balance-summary">
      {!checkout || data.status === "changed" || changingNetwork ? <div className="flex flex-wrap items-baseline justify-between gap-2 rounded-2xl bg-white/[0.035] px-4 py-4">
        <span className="text-sm text-slate-300">{message("Total due", "الإجمالي المستحق")}</span>
        <strong className="currency-money text-2xl font-bold text-emerald-200" dir="ltr">{formatAmount(data.totalDueUsdt)}</strong>
      </div> : null}
      {!checkout && data.pendingCount > 0 && allowedNetworks.length === 0 ? <p role="status" className="rounded-xl border border-amber-300/20 p-4 text-sm leading-6">{message("Your existing fee instructions need review. Keep your original receipt and wait before sending a payment.", "تحتاج تعليمات العمولات الحالية إلى مراجعة. احتفظ بالإيصال الأصلي وانتظر قبل إرسال أي دفعة.")}</p> : null}
      {data.status === "changed" ? <p role="alert" className="rounded-xl border border-amber-300/20 p-4 text-sm leading-6">{currencyText(message("The amount due changed. Check your original payment. Do not send again.", "تغيّر المبلغ المستحق. راجع دفعتك الأصلية. لا تُعد الإرسال."))}</p> : null}
      {data.verificationCode && data.status !== "waiting" ? <p role="status" className="rounded-xl border border-amber-300/20 p-3 text-sm">{currencyText(data.verificationCode === "receipt_pending" ? message("Payment found. Waiting for network confirmation. Do not send again.", "وُجدت الدفعة. ننتظر تأكيد الشبكة. لا تُعد الإرسال.") : data.verificationCode === "verification_unavailable" ? message("Verification is delayed. We will keep checking. Do not send again.", "تأخر التحقق. نواصل الفحص. لا تُعد الإرسال.") : message("Payment needs review. Check the original amount, network, and address. Do not pay again.", "تحتاج الدفعة للمراجعة. راجع المبلغ والشبكة والعنوان الأصلي. لا تدفع مجددًا."))}</p> : null}
      {!data.verificationCode && (!checkout || changingNetwork) && data.pendingCount > 0 && allowedNetworks.length > 0 ? <form className="space-y-4" onSubmit={event => { event.preventDefault(); void create(); }}>
        {changingNetwork ? <p className="rounded-xl bg-sky-300/5 p-3 text-sm leading-6 text-slate-200">{message("Choose the correct network before sending. The receiving address and exact payment amount will update.", "اختر الشبكة الصحيحة قبل الإرسال. سيتم تحديث عنوان الاستلام والمبلغ الدقيق.")}</p> : null}
        <div className="space-y-3">
          {allowedNetworks.length > 1 ? <div className="flex gap-2" role="group" aria-label={message("Available networks", "الشبكات المتاحة")}>
            {allowedNetworks.map(id => <button key={id} type="button" disabled={busy} aria-pressed={network === id}
              onClick={() => chooseNetwork(id)} dir="ltr"
              className={"min-h-12 min-w-0 flex-1 rounded-xl border px-1 py-2 text-sm font-bold " + (network === id
                ? "border-sky-300 bg-sky-300/15 text-sky-100" : "border-white/15 bg-white/[0.03] text-slate-300")}>
              {network === id ? <CircleCheck aria-hidden="true" className="me-1 inline h-4 w-4" /> : null}{id}
            </button>)}
          </div> : null}
          {allowedNetworks.length > 1 ? <p className="text-center text-sm text-sky-100" dir="ltr">USDT · {chainName(network)} · {network}</p> : null}
          <label className={allowedNetworks.length > 1 ? "sr-only focus-within:not-sr-only" : "block text-sm text-slate-200"}>{message("Network", "الشبكة")}<span className="relative mt-2 block">
            <select className={controls + " appearance-none pe-10"} style={{ colorScheme: "dark" }} value={network} disabled={busy} onChange={event => chooseNetwork(event.target.value as PaymentNetwork)}>
              {allowedNetworks.map(id => <option key={id} value={id}>USDT · {id} · {chainName(id)}</option>)}
            </select><ChevronDown aria-hidden="true" className="pointer-events-none absolute end-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-300" />
          </span></label>
          {!changingNetwork ? <label className="block text-sm text-slate-200">{currencyText(message("Amount to receive (USDT)", "مبلغ الاستلام (USDT)"))}<GroupedDecimalInput className={controls + " currency-money mt-2"} value={amount} onValueChange={setAmount} maxIntegerDigits={9} maxFractionDigits={6} required disabled={busy} /></label> : null}
        </div>
        <label className="flex min-h-12 cursor-pointer items-center gap-3 rounded-xl border border-sky-300/30 bg-sky-300/5 px-3 py-2 text-sm text-sky-100"><input type="checkbox" className="h-5 w-5 shrink-0 rounded accent-sky-300" checked={notSent} disabled={busy} onChange={event => setConfirmedNetwork(event.target.checked ? network : null)} />{message("I have not sent this payment yet.", "لم أرسل هذه الدفعة بعد.")}</label>
        <button type="submit" className="exchange-action-primary min-h-12 w-full rounded-xl px-5 py-3 font-semibold transition-colors disabled:cursor-not-allowed disabled:opacity-45" disabled={busy || !notSent || (changingNetwork ? network === checkout?.network : !amount)}>{busy ? message("Preparing…", "جارٍ الإنشاء…") : changingNetwork ? message("Update payment network", "تحديث شبكة الدفع") : message("Get payment instructions", "عرض تعليمات الدفع")}</button>
        {changingNetwork ? <button type="button" className="exchange-action-secondary min-h-11 w-full rounded-xl border border-white/15 px-4 py-3" disabled={busy} onClick={() => { setEditingCheckoutId(null); setConfirmedNetwork(null); setError(""); }}>{message("Keep current network", "الإبقاء على الشبكة الحالية")}</button> : null}
      </form> : null}
      {checkout && data.status === "waiting" && !changingNetwork ? <section data-testid="commission-instructions" className="overflow-hidden rounded-2xl border border-white/10 bg-white/[0.025]">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-white/10 px-4 py-3">
          <span className="inline-flex items-center gap-2 text-sm font-medium"><Wallet aria-hidden="true" className="h-4 w-4 text-sky-200" /><bdi dir="ltr">{chainName(checkout.network)} · {checkout.network}</bdi></span>
          {canChooseAnotherNetwork ? <button type="button" className="exchange-action-secondary min-h-11 rounded-lg px-3 py-2 text-sm" disabled={busy} onClick={beginNetworkChange}>{message("Change network", "تغيير الشبكة")}</button> : <span className="text-xs text-slate-400">{message("USDT only", "USDT فقط")}</span>}
        </div>
        <div className="space-y-4 p-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="min-w-0">
              <h2 className="text-xs text-slate-400">{message("Platform must receive", "يجب أن تستلم المنصة")}</h2>
              <p className="currency-money mt-1 break-all text-2xl font-bold text-emerald-200" dir="ltr" title={`${formatted} USDT`}>{displayAmountIsRounded ? "≈ " : ""}{moneyText(formatted)} USDT</p>
              <p className="mt-1 break-all text-xs text-slate-300">{message("Exact receive amount", "مبلغ الاستلام الدقيق")}: <bdi dir="ltr" data-testid="commission-exact-receive-amount" className="select-all font-medium text-emerald-200">{formatMoneyNumber(formatted)} USDT</bdi></p>
            </div>
            <button type="button" title={`${formatted} USDT`} aria-label={copied === "amount" ? message("Copied", "تم النسخ") : message("Copy receive amount", "نسخ مبلغ الاستلام")}
              className="exchange-action-secondary inline-flex min-h-11 items-center gap-2 rounded-xl border border-white/15 px-3 py-2 text-sm" onClick={() => void copy(formatted, "amount")}>
              {copied === "amount" ? <CircleCheck aria-hidden="true" className="h-4 w-4 text-emerald-200" /> : <Copy aria-hidden="true" className="h-4 w-4" />}
              {copied === "amount" ? message("Copied", "تم النسخ") : message("Copy", "نسخ")}
            </button>
          </div>
          <div>
            <p className="mb-2 text-xs text-slate-400">{message("Receiving address", "عنوان الاستلام")} · <bdi dir="ltr">USDT {checkout.network}</bdi></p>
            <p className="select-all break-all rounded-xl border border-white/5 bg-black/20 p-3 font-mono text-sm leading-6 text-slate-100" dir="ltr">{data.walletAddress}</p>
          </div>
          <button type="button" className="exchange-action-primary flex min-h-12 w-full items-center justify-center gap-2 rounded-xl px-4 py-3 font-semibold" onClick={() => void copy(data.walletAddress ?? "", "wallet")}>
            {copied === "wallet" ? <CircleCheck aria-hidden="true" className="h-4 w-4" /> : <Copy aria-hidden="true" className="h-4 w-4" />}
            {copied === "wallet" ? message("Copied", "تم النسخ") : message("Copy receiving address", "نسخ عنوان الاستلام")}
          </button>
          <p className="text-xs leading-5 text-slate-400">{data.verificationCode ? message("Payment under review. Do not send again.", "الدفعة قيد المراجعة. لا تُعد الإرسال.") : message("Use this network and cover your wallet's transfer fee. Send one payment only.", "استخدم هذه الشبكة وتحمّل رسوم التحويل في محفظتك. أرسل دفعة واحدة فقط.")}</p>
        </div>
      </section> : null}
    </section> : null}
    {data?.status === "waiting" && !changingNetwork ? <section role="status" aria-live="polite" className="flex items-start gap-3 rounded-2xl border border-sky-300/15 bg-sky-300/[0.04] p-4" data-testid="commission-payment-progress">
      {data.verificationCode ? <Clock3 aria-hidden="true" className="mt-0.5 h-5 w-5 shrink-0 text-sky-200" /> : <ShieldCheck aria-hidden="true" className="mt-0.5 h-5 w-5 shrink-0 text-sky-200" />}
      <div className="min-w-0 space-y-1">
        <h2 className="text-sm font-semibold text-sky-100">{data.verificationCode === "receipt_pending" ? message("Payment found — confirming", "تم العثور على الدفعة — جارٍ التأكيد")
          : data.verificationCode === "verification_unavailable" ? message("Verification is taking longer", "التحقق يستغرق وقتًا أطول")
          : data.verificationCode ? message("Payment needs review", "الدفعة تحتاج إلى مراجعة")
          : message("Ready for payment", "جاهز لاستلام الدفعة")}</h2>
        <p className="text-xs leading-5 text-slate-300">{data.verificationCode === "receipt_pending"
          ? message("Your payment was found. We are waiting for the network confirmation. Do not send again.", "تم العثور على دفعتك. ننتظر تأكيد الشبكة. لا تُعد الإرسال.")
          : data.verificationCode === "verification_unavailable"
          ? message("Verification is delayed. We will keep checking automatically. Do not send again.", "تأخر التحقق. سنواصل الفحص تلقائيًا. لا تُعد الإرسال.")
          : data.verificationCode
          ? message("Keep your original receipt while we review this payment. Do not send another payment.", "احتفظ بإيصالك الأصلي أثناء مراجعة الدفعة. لا ترسل دفعة أخرى.")
          : message("After you send, this page checks automatically and takes you to your confirmation. Already sent? Wait here; do not send again.", "بعد الإرسال، تفحص الصفحة تلقائيًا وتنقلك إلى التأكيد. أرسلت بالفعل؟ انتظر هنا ولا تُعد الإرسال.")}</p>
      </div>
    </section> : null}
    {(data?.carriedShortfallUsdt ?? 0) > 0 ? <div className="space-y-2 rounded-xl border border-amber-300/15 bg-amber-300/[0.04] p-4 text-sm leading-6">
      <p className="font-semibold">{message("Remaining for your next commission", "المتبقي للعمولة التالية")}: <bdi className="currency-money" dir="ltr">{formatAmount(data!.carriedShortfallUsdt!)}</bdi></p>
      <p className="text-slate-300">{currencyText(message("Your payment arrived a little short. We'll add the remaining amount to your next commission. No extra payment is needed now.", "وصلت دفعتك ناقصة قليلًا. سنضيف المبلغ المتبقي إلى عمولتك التالية. لا تحتاج إلى دفعة إضافية الآن."))}</p>
    </div> : null}
    <div className="flex items-center justify-between gap-3">
      <button type="button" className="exchange-action-secondary inline-flex min-h-11 items-center gap-2 rounded-xl px-3 py-2 text-sm" onClick={() => void refresh()} disabled={!authorized || busy || checking} aria-busy={checking}>
        <RefreshCw aria-hidden="true" className={`h-4 w-4 ${checking ? "motion-safe:animate-spin" : ""}`} />{message("Refresh payment status", "تحديث حالة الدفع")}
      </button>
      {copied ? <span role="status" className="text-xs text-emerald-200">{message("Copied ✓", "تم النسخ ✓")}</span> : null}
    </div>
    <HelpDetails title={message("Payment details", "تفاصيل الدفع")}>
      {data && !isPaid && checkout ? <p>{message("Total due", "الإجمالي المستحق")}: <bdi className="currency-money" dir="ltr">{formatAmount(data.totalDueUsdt)}</bdi></p> : null}
      {(data?.amountBreakdown?.previousPaymentBalanceUsdt ?? 0) > 0 ? <>
        <dl className="space-y-2">
          <div className="flex flex-wrap items-baseline justify-between gap-2"><dt>{message("Current commissions", "العمولات الحالية")}</dt><dd className="currency-money" dir="ltr">{formatAmount(data!.amountBreakdown!.commissionsUsdt)}</dd></div>
          <div className="flex flex-wrap items-baseline justify-between gap-2"><dt>{message("Remaining from previous payments", "المتبقي من دفعات سابقة")}</dt><dd className="currency-money" dir="ltr">{formatAmount(data!.amountBreakdown!.previousPaymentBalanceUsdt)}</dd></div>
        </dl>
        <p>{currencyText(message("This includes the missing amount from an earlier payment. Your commission rate has not changed.", "يشمل الإجمالي المبلغ الناقص من دفعة سابقة. نسبة عمولتك لم تتغيّر."))}</p>
      </> : null}
      {data?.lastPayment && data.lastPayment.carriedUsdt > 0 ? <dl className="space-y-2">
        <div className="flex flex-wrap justify-between gap-2"><dt>{currencyText(message("Amount due then", "المبلغ المستحق حينها"))}</dt><dd className="currency-money" dir="ltr">{formatAmount(data.lastPayment.dueUsdt)}</dd></div>
        <div className="flex flex-wrap justify-between gap-2"><dt>{currencyText(message("Amount received", "المبلغ المستلم"))}</dt><dd className="currency-money" dir="ltr">{formatAmount(data.lastPayment.receivedUsdt)}</dd></div>
        <div className="flex flex-wrap justify-between gap-2"><dt>{currencyText(message("Remaining amount", "المبلغ المتبقي"))}</dt><dd className="currency-money" dir="ltr">{formatAmount(data.lastPayment.carriedUsdt)}</dd></div>
      </dl> : null}
      {!isPaid && !isEmpty ? <CommissionNetworkFeeNotice isAr={isAr} receiveAmountUsdt={checkout ? checkout.expectedMicros / 1e6 : data?.totalDueUsdt ?? 0} /> : null}
      <p>{currencyText(message(`Up to ${COMMISSION_TOLERANCE_USDT} USDT above or below the combined total is accepted after verification. Any unpaid difference carries forward to the next commission. Ambiguous payments need review. Copy the final amount, including its decimal reference.`, `يُقبل فرق حتى ${COMMISSION_TOLERANCE_USDT} USDT زيادة أو نقصانًا عن الإجمالي بعد التحقق. يُرحّل أي فرق غير مدفوع إلى العمولة التالية. الدفعات غير الواضحة تحتاج للمراجعة. انسخ المبلغ النهائي بكامل كسوره.`))}</p>
      <p>{currencyText(message("Matching payments settle automatically. No screenshot, transaction ID, or owner approval is needed. Do not send a top-up while waiting.", "تُسوّى الدفعات المطابقة تلقائيًا دون صورة أو معرّف معاملة أو موافقة المالك. لا ترسل مبلغًا إضافيًا أثناء الانتظار."))}</p>
      {checkout?.roundedMicros && !data?.verificationCode && data?.status === "waiting" && !changingNetwork ? <div className="space-y-2 rounded-xl bg-white/5 p-3">
        <h3 className="font-semibold">{message("Need a whole-number amount?", "تحتاج مبلغًا بدون كسور؟")}</h3>
        <p>{currencyText(message("The platform can receive this reserved amount instead. Cover the network fee. Send only one payment.", "يمكن أن تستلم المنصة هذا المبلغ المحجوز بدلًا منه. تحمّل رسوم الشبكة وأرسل دفعة واحدة فقط."))}</p>
        <p className="currency-money text-xl font-bold" dir="ltr">{formatMoneyAmount((checkout.roundedMicros / 1e6).toFixed(0))} USDT</p>
        <button type="button" className="exchange-action-secondary min-h-11 rounded-lg border px-4 py-2" onClick={() => void copy((checkout.roundedMicros! / 1e6).toFixed(0), "rounded")}>{currencyText(copied === "rounded" ? message("Copied", "تم النسخ") : message("Copy rounded amount", "نسخ المبلغ المقرب"))}</button>
        <p>{message("Any excess is recorded with your payment.", "تُسجّل أي زيادة مع دفعتك.")}</p>
      </div> : null}
      {data?.checkedAt && Number.isFinite(Date.parse(data.checkedAt)) ? <p>{message("Status refreshed", "آخر تحديث للحالة")}: <time dateTime={data.checkedAt}>{new Date(data.checkedAt).toLocaleString(isAr ? "ar" : "en-US")}</time></p> : null}
      {data?.lastVerificationCheckAt && Number.isFinite(Date.parse(data.lastVerificationCheckAt)) ? <p>{message("Last payment check", "آخر فحص للدفع")}: <time dateTime={data.lastVerificationCheckAt}>{new Date(data.lastVerificationCheckAt).toLocaleString(isAr ? "ar" : "en-US")}</time></p> : null}
    </HelpDetails>
  </section>;
}

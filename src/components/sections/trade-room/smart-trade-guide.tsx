"use client";

import { useEffect, useRef, useState } from "react";
import { BookOpen, HelpCircle, ShieldCheck } from "lucide-react";
import { Button } from "@/components/ui/button";
import { roomText, type TradeRoomCopyKey, type TradeRoomLocale } from "@/lib/trade-room-copy";
import type { SmartTradeGuidance } from "@/lib/smart-trade-guidance";
import { useTradeRoomLocale } from "./trade-room-locale";

const TUTORIAL_KEY = "alpha.trade-room.tutorial.v1";

export function tradeGuideBlockMessage(block: SmartTradeGuidance["block"], locale: TradeRoomLocale): string | null {
  const t = (en: TradeRoomCopyKey, ar: string) => roomText(locale, locale === "ar" ? ar : en, en);
  switch (block) {
    case "checking": return t("Checking the latest trade. Wait for a current server update before acting.", "نتحقق من أحدث حالة للصفقة. انتظر تحديث الخادم قبل تنفيذ أي إجراء.");
    case "offline": return t("You are offline. Reconnect and check the latest state before acting. No payment action is retried automatically.", "أنت غير متصل. أعد الاتصال وتحقق من أحدث حالة قبل المتابعة. لا تُعاد إجراءات الدفع تلقائيًا.");
    case "dispute": return t("Trade paused for dispute review. Do not send further payment or USDT. Chat and support remain available.", "الصفقة متوقفة لمراجعة النزاع. لا ترسل دفعات أو USDT إضافية. المحادثة والدعم متاحان.");
    case "proposal": return t("Review the proposed terms before any payment. Only accepted terms become the agreed amount.", "راجع الشروط المقترحة قبل الدفع. الشروط المقبولة فقط تصبح المبلغ المتفق عليه.");
    case "observer": return t("You are viewing this trade as platform staff, not as its buyer or seller. Use the existing reasoned management actions.", "أنت تشاهد الصفقة كعضو في إدارة المنصة، ولست المشتري أو البائع. استخدم إجراءات الإدارة الموثقة بسبب.");
    case "unknown": return t("This trade state or payment method is not recognized. Do not pay; refresh or contact support.", "حالة الصفقة أو طريقة الدفع غير معروفة. لا تدفع؛ حدّث الصفحة أو تواصل مع الدعم.");
    case "commission": return t("Pay all outstanding commission before accepting this request. Your request stays available after payment is verified.", "سدّد جميع العمولات المستحقة قبل قبول الطلب. يبقى الطلب محفوظًا بعد التحقق من السداد.");
    default: return null;
  }
}

export function tradeRecordedPaymentNotice(locale: TradeRoomLocale) {
  const text = "Payment or withdrawal details are already recorded. Do not pay again or create another code. Check the existing record and follow the current step. Contact support if the record looks wrong.";
  return roomText(locale, locale === "ar" ? "تم تسجيل دفع أو بيانات سحب بالفعل. لا تدفع مرة أخرى ولا تنشئ رمزًا جديدًا. تحقق من السجل الحالي واتبع الخطوة المعروضة. تواصل مع الدعم إذا كان السجل غير صحيح." : text, text);
}

export function tradeGuideNextActor(guidance: SmartTradeGuidance, locale: TradeRoomLocale) {
  const t = (en: TradeRoomCopyKey, ar: string) => roomText(locale, locale === "ar" ? ar : en, en);
  return {
    buyer: t("Next: buyer", "التالي: المشتري"),
    seller: t("Next: seller", "التالي: البائع"),
    participants: t("Next: meet and verify cash together", "التالي: اللقاء والتحقق من النقد معًا"),
    support: t("Next: platform review", "التالي: مراجعة المنصة"),
    sync: t("Waiting for current server state", "بانتظار الحالة الحالية من الخادم"),
    none: t("No further payment required", "لا يلزم دفع إضافي"),
  }[guidance.nextActor];
}

export function SmartTradeGuide({ guidance, onHelp, onInstructions, onNavigate }: {
  guidance: SmartTradeGuidance;
  onHelp?: () => void;
  onInstructions?: () => void;
  onNavigate: (target: "summary" | "action" | "chat" | "support") => void;
}) {
  const locale = useTradeRoomLocale("en");
  const t = (en: TradeRoomCopyKey, ar: string) => roomText(locale, locale === "ar" ? ar : en, en);
  const [offerTour, setOfferTour] = useState(false);
  const [tourStep, setTourStep] = useState<number | null>(null);
  const [preferenceError, setPreferenceError] = useState(false);
  const tourHeading = useRef<HTMLHeadingElement>(null);
  const tourLauncher = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    try { setOfferTour(window.localStorage.getItem(TUTORIAL_KEY) !== "done"); }
    catch { setOfferTour(true); setPreferenceError(true); }
  }, []);
  useEffect(() => {
    if (tourStep !== null) tourHeading.current?.focus({ preventScroll: true });
  }, [tourStep]);
  const bank = guidance.method === "Bank Transfer";
  const atm = guidance.method === "Cardless ATM Withdrawal";
  const seller = guidance.actor === "seller";
  const blockingNotice = tradeGuideBlockMessage(guidance.block, locale);
  const workflowPaused = guidance.block !== null && ["checking", "offline", "dispute", "unknown"].includes(guidance.block);
  const recordedPaymentNotice = guidance.hasRecordedPayment ? tradeRecordedPaymentNotice(locale) : null;
  const paymentInstructions = workflowPaused && blockingNotice ? blockingNotice
    : guidance.actor === "observer"
    ? t("Inspect the recorded trade without acting as either participant. Financial overrides remain in the authorized, reasoned management tools.", "راجع سجل الصفقة دون التصرف كأحد طرفيها. تبقى التجاوزات المالية ضمن أدوات الإدارة المخولة والموثقة بسبب.")
    : guidance.terminal
    ? t("This trade is closed. Do not pay the counterparty again. Existing seller commission obligations remain in the separate commission flow.", "هذه الصفقة مغلقة. لا تدفع للطرف الآخر مجددًا. تبقى عمولات البائع المستحقة ضمن مسار العمولة المنفصل.")
    : recordedPaymentNotice && guidance.block === null ? recordedPaymentNotice
    : guidance.phase === "agreement" || guidance.block === "proposal"
      ? t("Wait for the agreed terms before paying or sharing withdrawal details.", "انتظر الموافقة على الشروط قبل الدفع أو مشاركة بيانات السحب.")
      : guidance.phase === "completion"
        ? seller
          ? t("USDT is marked sent, not independently verified. Check the actual transfer before completing the trade. Do not send a duplicate transfer.", "USDT مسجل كمرسل، وليس متحققًا منه آليًا. راجع التحويل الفعلي قبل إكمال الصفقة. لا ترسل تحويلًا مكررًا.")
          : t("The seller marked USDT sent. Do not pay again. Check your wallet on the agreed network; the seller completes the trade. Use help if funds are missing.", "سجل البائع إرسال USDT. لا تدفع مجددًا. تحقق من محفظتك على الشبكة المتفق عليها؛ البائع يُكمل الصفقة. استخدم المساعدة إذا لم تصل الأموال.")
        : guidance.phase === "delivery"
          ? !seller
            ? t("A payment confirmation is recorded. Do not pay again or send another code. Wait for the seller's USDT delivery, check your wallet, and use help if there is a problem.", "تم تسجيل تأكيد الدفع. لا تدفع مجددًا ولا ترسل رمزًا آخر. انتظر إرسال USDT من البائع وتحقق من محفظتك؛ استخدم المساعدة عند وجود مشكلة.")
            : bank && guidance.status === "funds_received"
              ? t("Independently verify the full bank credit, then start the USDT delivery step. Starting the step opens the existing 45-minute window; it does not transfer funds.", "تحقق بنفسك من كامل المبلغ المقيد في البنك، ثم ابدأ مرحلة إرسال USDT. بدء المرحلة يفتح مهلة 45 دقيقة الحالية ولا يحوّل أموالًا.")
              : t("Do not collect or send a duplicate payment. Independently verify full actual receipt, even if the buyer recorded cash handover. Check the displayed wallet and network; send USDT once if not already sent, then record delivery.", "لا تجمع أو ترسل دفعة مكررة. تحقق بنفسك من كامل الاستلام الفعلي، حتى لو سجل المشتري تسليم النقد. راجع المحفظة والشبكة؛ أرسل USDT مرة واحدة إن لم ترسله بعد، ثم سجل الإرسال.")
          : guidance.phase === "receipt" && !seller
            ? !bank && !atm
              ? t("Cash handover is already reported. Do not hand over cash again. Confirm only if the seller actually received the full total; otherwise use chat or help.", "تم الإبلاغ عن تسليم النقد. لا تسلم النقد مجددًا. أكد فقط إذا استلم البائع كامل الإجمالي فعليًا؛ وإلا استخدم المحادثة أو المساعدة.")
              : t("Your payment or withdrawal details have been submitted. Do not pay again or replace the code. Wait for the seller to verify the bank credit or collect the ATM cash; use help if something is wrong.", "تم إرسال الدفع أو بيانات السحب. لا تدفع مجددًا ولا تستبدل الرمز. انتظر تحقق البائع من المبلغ البنكي أو تحصيل النقد من الصراف؛ استخدم المساعدة إذا وجدت مشكلة.")
            : guidance.phase === "payment" && seller && atm
              ? t("Wait for the buyer's explicit code submission. Do not collect cash or send USDT yet. Protected details become available only after the buyer confirms sending them.", "انتظر إرسال المشتري للرمز صراحةً. لا تجمع نقدًا ولا ترسل USDT بعد. تظهر البيانات المحمية فقط بعد تأكيد المشتري إرسالها.")
              : guidance.phase === "payment" && seller && bank
                ? t("Wait for the buyer's payment submission. Do not ask for a second payment or send USDT. Once payment is reported, independently check the full bank credit.", "انتظر إرسال المشتري للدفع. لا تطلب دفعة ثانية ولا ترسل USDT. بعد الإبلاغ عن الدفع، تحقق بنفسك من كامل المبلغ المقيد في البنك.")
      : bank
        ? seller
          ? t("Check the actual credited amount and sender in your bank account. A screenshot or buyer message is not settlement. Do not confirm a short or pending payment.", "تحقق من المبلغ المقيد فعليًا واسم المرسل في حسابك البنكي. الصورة أو رسالة المشتري ليست تسوية. لا تؤكد دفعة ناقصة أو معلقة.")
          : t("Reveal the saved recipient details deliberately, copy each field if needed, and pay the displayed total once. Only after paying, upload your receipt. It informs the seller; it does not prove receipt.", "أظهر بيانات المستلم المحفوظة بعد قراءتها، وانسخ الحقول عند الحاجة، وادفع الإجمالي مرة واحدة. بعد الدفع فقط ارفع الإيصال لإبلاغ البائع؛ فهو لا يثبت الاستلام.")
        : atm
          ? seller
            ? t("Wait for protected withdrawal details, then collect the full cash amount from the selected bank's ATM. Confirm only after the cash is in your hands. Codes are hidden after collection.", "انتظر بيانات السحب المحمية ثم اسحب كامل النقد من صراف البنك المحدد. أكد فقط بعد استلام النقد بيدك. تُخفى البيانات بعد التحصيل.")
            : t("Use the selected bank and the agreed ILS total: 100–10,000 in steps of 100. Send codes only through the protected fields, never chat. If an approved adjustment changes the total, create a matching new code.", "استخدم البنك المحدد والإجمالي المتفق عليه: 100–10,000 شيكل بمضاعفات 100. أرسل البيانات عبر الحقول المحمية فقط، وليس المحادثة. إذا غيّر تعديل مقبول الإجمالي، أنشئ رمزًا جديدًا مطابقًا.")
          : t("Arrange a safe public meeting in trade chat. Share a meeting point only after acceptance; preview before sending. Waze opens only when selected. Count the full cash before confirming, then the seller sends USDT.", "نسّق لقاءً عامًا وآمنًا في المحادثة. شارك نقطة اللقاء بعد القبول فقط وراجع المعاينة قبل الإرسال. لا يفتح Waze إلا باختيارك. تحقّق من كامل النقد قبل التأكيد، ثم يرسل البائع USDT.");
  const why = guidance.phase === "agreement"
    ? t("Both participants need the same accepted amount, rate, fee policy and payment method.", "يجب أن يتفق الطرفان على الكمية والسعر وسياسة العمولة وطريقة الدفع نفسها.")
    : guidance.phase === "delivery" || guidance.phase === "completion"
      ? t("A recorded confirmation is not automatic bank or blockchain verification. The seller must independently verify full receipt, even if the buyer confirmed cash handover.", "التأكيد المسجل ليس تحققًا آليًا من البنك أو البلوكشين. يجب على البائع التحقق بنفسه من كامل الاستلام، حتى لو أكد المشتري تسليم النقد.")
      : t("Payment initiation, submitted evidence and actual receipt are different. Never send USDT based only on a claim or screenshot.", "بدء الدفع وتقديم الإثبات والاستلام الفعلي أمور مختلفة. لا ترسل USDT اعتمادًا على ادعاء أو صورة فقط.");
  const after = workflowPaused
    ? t("Wait for a fresh authorized room update or a support decision. Do not repeat any payment or transfer.", "انتظر تحديثًا مخولًا وحديثًا للغرفة أو قرار الدعم. لا تكرر أي دفع أو تحويل.")
    : guidance.actor === "observer"
      ? t("Follow the recorded participant state. Only authorized management actions with a reason are available to staff; this view does not authorize participant payments.", "تابع حالة الطرفين المسجلة. تتاح للإدارة فقط الإجراءات المخولة والموثقة بسبب؛ هذا العرض لا يمنح صلاحية دفع نيابة عن طرفي الصفقة.")
    : guidance.block === "proposal"
    ? t("The server will show the resolved terms and next step. Do not pay while agreement is pending.", "سيعرض الخادم الشروط المحسومة والخطوة التالية. لا تدفع ما دامت الموافقة معلقة.")
    : recordedPaymentNotice && guidance.block === null ? recordedPaymentNotice
    : bank && guidance.phase === "payment" && !seller
      ? t("Choosing a receipt does not submit it. After paying, confirm the upload; the seller must then verify actual receipt.", "اختيار الإيصال لا يرسله. بعد الدفع، أكد رفعه؛ ثم يتحقق البائع من الاستلام الفعلي.")
    : bank && guidance.status === "funds_received"
      ? t("The delivery step starts the release window. USDT still needs to be sent separately on the agreed network.", "تبدأ مرحلة الإرسال مهلة التسليم. يجب إرسال USDT بشكل منفصل على الشبكة المتفق عليها.")
    : guidance.phase === "agreement"
    ? t("After acceptance, follow this trade's selected payment instructions.", "بعد القبول، اتبع تعليمات طريقة الدفع المختارة لهذه الصفقة.")
    : guidance.phase === "payment" || guidance.phase === "receipt"
      ? t("After full payment is checked, the seller sends the exact USDT amount to the server-disclosed wallet on the selected network.", "بعد التحقق من كامل الدفع، يرسل البائع كمية USDT المحددة إلى المحفظة التي يعرضها الخادم وعلى الشبكة المختارة.")
      : guidance.terminal
        ? t("The saved receipt, reviews and history remain available under the existing rules.", "يبقى الإيصال والتقييم والسجل متاحًا وفق القواعد الحالية.")
        : t("Only the seller completes the trade after sending all USDT. Completion records fees and opens the existing review/history flow.", "البائع وحده يُكمل الصفقة بعد إرسال كامل USDT. يسجل الإكمال الرسوم ويفتح مسار التقييم والسجل الحالي.");
  const tutorials = [
    { title: t("1. Check the agreed total", "١. راجع الإجمالي المتفق عليه"), detail: t("Compare the amount, rate, included fees and network. Proposed amounts are not agreed amounts until accepted.", "قارن الكمية والسعر والرسوم المشمولة والشبكة. المبالغ المقترحة ليست متفقًا عليها قبل القبول."), target: "summary" as const },
    { title: t("2. Follow the protected payment step", "٢. اتبع خطوة الدفع المحمية"), detail: paymentInstructions, target: "action" as const },
    { title: t("3. Keep help and updates in the room", "٣. تابع المساعدة والتحديثات داخل الغرفة"), detail: t("Use chat for questions. Cancellation and dispute availability follow the server rules. Refreshing never repeats a payment action.", "استخدم المحادثة للأسئلة. يخضع الإلغاء والنزاع لقواعد الخادم. التحديث لا يكرر إجراء الدفع."), target: "chat" as const },
  ];
  const finishTour = () => {
    setTourStep(null); setOfferTour(false);
    tourLauncher.current?.focus({ preventScroll: true });
    try { window.localStorage.setItem(TUTORIAL_KEY, "done"); }
    catch { setPreferenceError(true); }
  };
  return <div className="grid gap-2 sm:grid-cols-2" data-testid="smart-trade-guide">
    <details data-testid="smart-payment-instructions" className="rounded-xl border border-[#C9A227]/30 bg-[#C9A227]/5 px-3"
      onToggle={event => { if (event.currentTarget.open) onInstructions?.(); }}>
      <summary className="flex min-h-11 cursor-pointer items-center gap-2 font-semibold text-[#F5D77B]">
        <ShieldCheck className="h-4 w-4 shrink-0" aria-hidden="true" />{t("Payment instructions and safety", "تعليمات الدفع والأمان")}
      </summary>
      <p className="pb-3 text-base leading-6 text-[#E5E7EB]">{paymentInstructions}</p>
      {!bank && !atm && guidance.phase === "payment" && guidance.actor !== "observer" && guidance.block === null ? <Button type="button" variant="exchange-secondary" className="mt-3 min-h-11" onClick={() => onNavigate("chat")}>{t("Arrange the meeting in chat", "نسّق اللقاء في المحادثة")}</Button> : null}
    </details>
    <details data-testid="smart-trade-help" className="rounded-xl border border-white/15 px-3"
      onToggle={event => { if (event.currentTarget.open) onHelp?.(); }}>
      <summary className="flex min-h-11 cursor-pointer items-center gap-2 font-semibold">
        <HelpCircle className="h-4 w-4 shrink-0" aria-hidden="true" />{t("Why this step? What happens next?", "لماذا هذه الخطوة؟ وماذا بعدها؟")}
      </summary>
      <dl className="space-y-3 pb-2 text-base leading-6">
        <div><dt className="font-semibold text-[#F5D77B]">{t("Why", "السبب")}</dt><dd>{why}</dd></div>
        <div><dt className="font-semibold text-[#F5D77B]">{t("After this step", "بعد هذه الخطوة")}</dt><dd>{after}</dd></div>
      </dl>
      <div className="flex flex-wrap gap-2 pb-3">
        <Button type="button" variant="exchange-secondary" className="min-h-11" onClick={() => onNavigate("chat")}>{t("Go to trade chat", "الانتقال لمحادثة الصفقة")}</Button>
        <Button type="button" variant="exchange-secondary" className="min-h-11" onClick={() => onNavigate("support")}>{t("Show safety and support controls", "عرض أدوات الأمان والدعم")}</Button>
      </div>
    </details>
    <Button ref={tourLauncher} type="button" variant="ghost" className="min-h-11 w-fit max-w-full whitespace-normal px-1 text-start sm:col-span-2" onClick={() => { setTourStep(0); onHelp?.(); }}>
      <BookOpen className="h-4 w-4 shrink-0" aria-hidden="true" />
      {offerTour ? t("First trade here? Start the quick guide", "أول صفقة هنا؟ ابدأ الدليل السريع") : t("Replay the quick guide", "إعادة الدليل السريع")}
    </Button>
    {tourStep !== null ? <section aria-label={t("Quick trade guide", "دليل الصفقة السريع")} className="space-y-3 rounded-xl border border-sky-300/30 bg-sky-400/5 p-3 sm:col-span-2">
      <h3 ref={tourHeading} tabIndex={-1} className="font-semibold outline-none">{tutorials[tourStep].title}</h3>
      <p className="text-base leading-7">{tutorials[tourStep].detail}</p>
      <Button type="button" variant="exchange-secondary" className="min-h-11" onClick={() => onNavigate(tutorials[tourStep].target)}>{t("Show this area", "عرض هذا القسم")}</Button>
      <div className="flex flex-wrap gap-2">
        <Button type="button" variant="exchange-secondary" className="min-h-11" disabled={tourStep === 0} onClick={() => setTourStep(tourStep - 1)}>{t("Previous", "السابق")}</Button>
        {tourStep < tutorials.length - 1 ? <Button type="button" variant="exchange-secondary" className="min-h-11" onClick={() => setTourStep(tourStep + 1)}>{t("Next", "التالي")}</Button> : null}
        <Button type="button" variant="exchange-secondary" className="min-h-11" onClick={finishTour}>{t("Done", "تم")}</Button>
      </div>
    </section> : null}
    {preferenceError ? <p role="status" className="text-xs text-amber-200">{t("Your browser could not save the tutorial preference. Trading is unaffected.", "تعذر حفظ تفضيل الدليل في المتصفح. التداول غير متأثر.")}</p> : null}
  </div>;
}

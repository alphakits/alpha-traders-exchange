"use client";

import { useEffect, useId, useState } from "react";
import { estimateQuote, formatUsdt, parseQuoteNumber } from "./quote-math";

type Props = { locale: "he" | "ar" | "en"; side: "buy" | "sell" };

const copy = {
  en: {
    buy: "Compare the cost of buying USDT",
    sell: "Compare what you keep when selling USDT",
    sample: "These prices are examples only. Enter a rate that includes percentage fees and add only separate fixed costs. Calculations stay in your browser.",
    input: "Compare by",
    budget: "Budget in ILS",
    target: "Net target in ILS",
    receive: "Estimated USDT received",
    send: "Estimated USDT to sell",
    affordable: "gives you",
    required: "requires",
    extra: "more",
    fewer: "less",
    notEnough: "At least one quote leaves too little to buy any USDT. Check the budget and fixed costs.",
    same: "Both quotes give the same USDT estimate.",
    invalidIls: "Use a positive shekel amount and rates. Enter up to two decimals for shekels and costs, six for rates. Costs can be zero. Omit thousands separators.",
    mathBuy: "Subtract fixed costs from the budget and divide by the rate. Round down to six decimal places.",
    mathSell: "Add fixed costs to the net target and divide by the rate. Round up to six decimal places.",
    questionBuy: "How much USDT can I buy with ₪1,000?",
    questionSell: "How much USDT would I sell to receive ₪1,000 after costs?",
    answerBuy: "Using an example rate of ₪3.60 per USDT and ₪12 in separate costs, ₪988 is left to convert. Divide by 3.60 to get an estimate of",
    answerSell: "With ₪12 in separate costs, the sale needs to bring in ₪1,012. Divide by a sample rate of ₪3.62 per USDT to get an estimate of",
    preview: "This example uses fixed numbers. To enter your own quotes and update the totals, the calculator needs JavaScript.",
    reset: "Reset example",
    quantity: "Amount in USDT",
    quotes: ["Quote A", "Quote B"],
    rate: "ILS per USDT",
    cost: "Fixed costs (ILS)",
    pay: "Total cost",
    keep: "Net proceeds",
    plus: "Amount × rate + fixed costs.",
    minus: "Amount × rate − fixed costs.",
    fees: "Only the costs you enter are included. Check the actual quote and",
    terms: "platform fees",
    invalid: "Use positive amounts and rates with up to 6 decimals. Costs can be zero and have up to 2 decimals. Use a decimal point without thousands separators.",
    loss: "At least one quote leaves no proceeds after costs. Check the amount and fees.",
    tie: "Both totals are equal to the nearest agora.",
    less: "costs",
    more: "leaves you with",
  },
  he: {
    buy: "השוואת עלויות לקניית USDT",
    sell: "כמה יישאר אחרי מכירת USDT?",
    sample: "השערים להמחשה בלבד ואינם מחירי שוק בזמן אמת. הזינו שער שכולל עמלות באחוזים והוסיפו רק עלויות קבועות נפרדות. החישוב מתבצע בדפדפן בלבד.",
    input: "לפי מה משווים?",
    budget: "תקציב בשקלים",
    target: "יעד נטו בשקלים",
    receive: "כמות משוערת לקבלה",
    send: "כמות משוערת למכירה",
    affordable: "מאפשרת לקבל",
    required: "דורשת למכור",
    extra: "יותר",
    fewer: "פחות",
    notEnough: "לפחות באחת ההצעות אין די כסף לקניית USDT. בדקו את התקציב ואת העלויות הקבועות.",
    same: "כמות ה־USDT המשוערת זהה בשתי ההצעות.",
    invalidIls: "הזינו סכום ושער חיוביים. עד שתי ספרות אחרי הנקודה לסכומים בשקלים ולעלויות, ועד שש לשער. העלויות יכולות להיות אפס. אין להוסיף מפרידי אלפים.",
    mathBuy: "מפחיתים מהתקציב עלויות קבועות, מחלקים בשער ומעגלים כלפי מטה לשש ספרות אחרי הנקודה.",
    mathSell: "מוסיפים ליעד הנטו עלויות קבועות, מחלקים בשער ומעגלים כלפי מעלה לשש ספרות אחרי הנקודה.",
    questionBuy: "כמה USDT אפשר לקנות ב־1,000 ש״ח?",
    questionSell: "כמה USDT צריך למכור כדי לקבל 1,000 ש״ח נטו?",
    answerBuy: "לדוגמה, בשער של 3.60 שקלים ליחידת USDT ובעלות נפרדת של 12 שקלים, נשארים 988 שקלים להמרה. מחלקים ב־3.60 ומקבלים כמות משוערת של",
    answerSell: "אם העלות הנפרדת היא 12 שקלים, צריך לקבל 1,012 שקלים לפני ניכוי העלות. מחלקים בשער לדוגמה של 3.62 שקלים ליחידת USDT ומקבלים כמות משוערת של",
    preview: "הדוגמה מוצגת עם מספרים קבועים. כדי להזין הצעות משלכם ולעדכן את הסכומים יש להפעיל JavaScript בדפדפן.",
    reset: "חזרה לדוגמה",
    quantity: "כמות ב־USDT",
    quotes: ["הצעה א׳", "הצעה ב׳"],
    rate: "שקלים לכל USDT",
    cost: "עלויות קבועות (₪)",
    pay: "עלות כוללת",
    keep: "תמורה נטו",
    plus: "כמות × שער בתוספת העלויות הקבועות.",
    minus: "כמות × שער בניכוי העלויות הקבועות.",
    fees: "החישוב כולל רק את העלויות שהוזנו. יש לבדוק את ההצעה בפועל ואת",
    terms: "עמלות הפלטפורמה (באנגלית)",
    invalid: "יש להזין כמות ושער גדולים מאפס עם עד 6 ספרות אחרי הנקודה. העלויות יכולות להיות אפס, עם עד 2 ספרות אחרי הנקודה. אין להוסיף מפרידי אלפים.",
    loss: "לפחות באחת ההצעות לא נשארת תמורה אחרי ניכוי העלויות. כדאי לבדוק את הכמות והעמלות.",
    tie: "הסכומים שווים לאחר עיגול לאגורה הקרובה.",
    less: "זולה יותר בהפרש של",
    more: "משאירה סכום גבוה יותר בהפרש של",
  },
  ar: {
    buy: "قارن تكلفة شراء USDT",
    sell: "كم يتبقى لك بعد بيع USDT؟",
    sample: "الأسعار افتراضية وليست أسعارًا مباشرة. أدخل سعرًا يشمل العمولات النسبية وأضف التكاليف الثابتة المنفصلة فقط. تُجرى الحسابات في متصفحك فقط.",
    input: "أساس المقارنة",
    budget: "الميزانية بالشيكل",
    target: "الصافي المطلوب بالشيكل",
    receive: "الكمية المتوقّع استلامها",
    send: "الكمية المقدّرة للبيع",
    affordable: "يمنحك زيادة قدرها",
    required: "يتطلّب بيع كمية أقل بفارق",
    extra: "",
    fewer: "",
    notEnough: "في أحد العرضين على الأقل لا تكفي الميزانية لشراء USDT. راجع الميزانية والتكاليف الثابتة.",
    same: "الكمية المقدّرة من USDT متساوية في العرضين.",
    invalidIls: "أدخل مبلغًا وسعرًا أكبر من صفر. استخدم حتى منزلتين عشريتين للمبالغ والتكاليف وست منازل للسعر. يمكن أن تكون التكاليف صفرًا. لا تستخدم فواصل الآلاف.",
    mathBuy: "نطرح التكاليف الثابتة من الميزانية ونقسم الباقي على السعر، ثم نقرّب إلى الأسفل حتى ست منازل عشرية.",
    mathSell: "نضيف التكاليف الثابتة إلى المبلغ الصافي المطلوب ونقسم على السعر، ثم نقرّب إلى الأعلى حتى ست منازل عشرية.",
    questionBuy: "كم USDT يمكنني شراؤه بألف شيكل؟",
    questionSell: "كم USDT أحتاج إلى بيعه لأحصل على ألف شيكل بعد التكاليف؟",
    answerBuy: "مثال افتراضي لميزانية 1,000 شيكل. بعد طرح 12 شيكلًا من التكاليف المنفصلة يتبقّى 988 شيكلًا. نقسم على سعر 3.60 شيكل للوحدة فنحصل على كمية تقديرية قدرها",
    answerSell: "للحصول على 1,000 شيكل بعد طرح 12 شيكلًا من التكاليف نحتاج إلى 1,012 شيكلًا قبل الخصم. نقسم على سعر افتراضي قدره 3.62 شيكل للوحدة فنحصل على كمية تقديرية قدرها",
    preview: "يعرض هذا المثال أرقامًا ثابتة. لإدخال عروضك وتحديث النتائج يجب تشغيل JavaScript في المتصفح.",
    reset: "استعادة المثال",
    quantity: "الكمية بعملة USDT",
    quotes: ["العرض الأول", "العرض الثاني"],
    rate: "شيكل لكل USDT",
    cost: "تكاليف ثابتة (₪)",
    pay: "التكلفة الإجمالية",
    keep: "صافي المبلغ",
    plus: "الكمية × السعر ثم نضيف التكاليف الثابتة.",
    minus: "الكمية × السعر ثم نطرح التكاليف الثابتة.",
    fees: "يشمل الحساب التكاليف التي تدخلها فقط. راجع العرض الفعلي و",
    terms: "عمولات المنصة",
    invalid: "أدخل كمية وسعرًا أكبر من صفر مع 6 خانات عشرية كحد أقصى. يمكن أن تكون التكاليف صفرًا وبخانتين عشريتين كحد أقصى. استخدم النقطة العشرية دون فواصل الآلاف.",
    loss: "في أحد العرضين على الأقل لا يتبقى مبلغ بعد خصم التكاليف. راجع الكمية والرسوم.",
    tie: "المبلغان متساويان بعد التقريب لأقرب أغورة.",
    less: "أقل تكلفة بفارق",
    more: "يترك لك مبلغًا أكبر بفارق",
  },
};

function shekels(agorot: bigint) {
  const value = agorot < 0 ? -agorot : agorot;
  const whole = (value / BigInt(100)).toLocaleString("en-US");
  return <bdi dir="ltr">{agorot < 0 ? "−" : ""}₪{whole}.{String(value % BigInt(100)).padStart(2, "0")}</bdi>;
}

export function QuoteComparison({ locale, side }: Props) {
  const t = copy[locale];
  const buying = side === "buy";
  const example = { quantity: "500", shekels: "1000", rateA: buying ? "3.60" : "3.62", costA: "12", rateB: buying ? "3.62" : "3.60", costB: "0" };
  const [unit, setUnit] = useState<"usdt" | "ils">("usdt");
  const fromShekels = unit === "ils";
  const ilsLabel = buying ? t.budget : t.target;
  const [values, setValues] = useState(example);
  // Keep the example readable, but never let edited quotes appear alongside
  // stale totals if hydration is delayed or scripts are blocked.
  const [ready, setReady] = useState(false);
  useEffect(() => { setReady(true); }, []);
  const id = useId();
  const amount = parseQuoteNumber(fromShekels ? values.shekels : values.quantity, unit);
  const quotes = (["A", "B"] as const).map(letter => {
    const rate = parseQuoteNumber(values[`rate${letter}`], "rate");
    const cost = parseQuoteNumber(values[`cost${letter}`], "cost");
    const total = amount === null || rate === null || cost === null ? null
      : estimateQuote(side, unit, amount, rate, cost);
    return { letter, rate, cost, total };
  });
  const [a, b] = quotes.map(q => q.total);
  const worked = estimateQuote(side, "ils", BigInt(100_000), BigInt(buying ? 3_600_000 : 3_620_000), BigInt(1200));

  function compare() {
    if (a === null || b === null) return fromShekels ? t.invalidIls : t.invalid;
    const delta = a < b ? b - a : a - b;
    if (fromShekels) {
      if (buying && (a === BigInt(0) || b === BigInt(0))) return t.notEnough;
      if (a === b) return t.same;
      const suffix = buying ? t.extra : t.fewer;
      return <>{t.quotes[(a > b) === buying ? 0 : 1]} {buying ? t.affordable : t.required}{" "}
        <bdi dir="ltr">{formatUsdt(delta)}</bdi>{suffix && ` ${suffix}`}.</>;
    }
    if (!buying && (a <= 0 || b <= 0)) return t.loss;
    if (a === b) return t.tie;
    return <>{t.quotes[(a < b) === buying ? 0 : 1]} {buying ? t.less : t.more} {shekels(delta)}
      {locale === "en" && (buying ? " less" : " more")}.</>;
  }

  function field(key: keyof typeof values, label: string, invalid: boolean) {
    return <label className="block min-w-0 text-sm text-[#D7DCE3]">
      {label}
      <input type="text" inputMode="decimal" dir="ltr" autoComplete="off" spellCheck={false} disabled={!ready}
        className="mt-1 block min-h-11 w-full rounded-xl border border-white/20 bg-black/50 px-3 text-base text-white tabular-nums focus:border-[#E5CA77] aria-invalid:border-rose-400"
        value={values[key]} onChange={event => setValues({ ...values, [key]: event.target.value })}
        aria-invalid={invalid} aria-describedby={invalid ? `${id}-result` : undefined} />
    </label>;
  }

  return <section id="usdt-calculator" lang={locale} dir={locale === "en" ? "ltr" : "rtl"} aria-labelledby={id}
    className="scroll-mt-24 space-y-4 rounded-3xl border border-[#C9A227]/30 bg-[#101010] p-4 text-white sm:p-6">
    <h2 id={id} className="text-xl font-semibold">{t[side]}</h2>
    {/* Reserve wrapped instructions without enabling inputs before hydration. */}
    <p className="grid text-sm leading-6 text-[#D7DCE3]">
      <span className="col-start-1 row-start-1 aria-hidden:invisible" aria-hidden={!ready}>{t.sample}</span>
      {!ready && <span className="col-start-1 row-start-1">{t.preview}</span>}
    </p>
    <div role="group" aria-label={t.input} className="grid grid-cols-2 gap-1 rounded-2xl border border-white/15 bg-black/50 p-1">
      {(["usdt", "ils"] as const).map(key => (
        <button type="button" key={key} disabled={!ready} aria-pressed={unit === key}
          onClick={() => setUnit(key)}
          className="min-h-11 rounded-xl px-2 py-2 text-sm font-medium leading-5 text-gray-200 hover:bg-white/10 focus-visible:outline-2 focus-visible:outline-[#FFE091] aria-pressed:bg-[#E9CC79] aria-pressed:text-black">
          {key === "usdt" ? t.quantity : ilsLabel}
        </button>
      ))}
    </div>
    <div className="flex flex-wrap items-end justify-between gap-2">
      {fromShekels ? field("shekels", ilsLabel, amount === null) : field("quantity", t.quantity, amount === null)}
      <button type="button" disabled={!ready} className="min-h-11 px-1 text-sm font-medium text-[#E5CA77] underline underline-offset-4 disabled:invisible"
        onClick={() => setValues(example)}>{t.reset}</button>
    </div>
    <div className="grid gap-3 md:grid-cols-2">
      {quotes.map(({ letter, rate, cost, total }, i) => <fieldset key={letter}
        className="min-w-0 rounded-2xl border border-white/10 bg-white/[0.02] px-3 pb-3 sm:px-4">
        <legend className="px-1 font-semibold text-[#E5CA77]">{t.quotes[i]}</legend>
        <div className="mt-2 grid grid-cols-2 items-end gap-3">
          {field(`rate${letter}`, t.rate, rate === null)}
          {field(`cost${letter}`, t.cost, cost === null)}
        </div>
        <div className="mt-4 flex flex-wrap items-baseline justify-between gap-x-3 border-t border-white/10 pt-3">
          <span className="text-sm text-[#D7DCE3]">{fromShekels ? (buying ? t.receive : t.send) : (buying ? t.pay : t.keep)}</span>
          <strong className="min-w-0 text-xl text-[#71E8B6] tabular-nums [overflow-wrap:anywhere]">{total === null ? "—" : fromShekels ? <bdi dir="ltr">{formatUsdt(total)}</bdi> : shekels(total)}</strong>
        </div>
      </fieldset>)}
    </div>
    <p id={`${id}-result`} role="status" aria-atomic="true"
      className="rounded-xl bg-[#C9A227]/10 px-4 py-3 font-medium text-[#F4DF9B] [overflow-wrap:anywhere]">{compare()}</p>
    <p className="text-sm leading-6 text-[#B4BDC9]">
      {fromShekels ? (buying ? t.mathBuy : t.mathSell) : (buying ? t.plus : t.minus)} {t.fees}{locale === "ar" ? "" : " "}
      <a href={locale === "ar" ? "/ar/terms#fees" : "/en/terms#fees"}
        className="text-[#E5CA77] underline underline-offset-4">{t.terms}</a>.
    </p>
    <div className="space-y-2 border-t border-white/15 pt-4">
      <h3 className="text-lg font-semibold">{buying ? t.questionBuy : t.questionSell}</h3>
      <p className="text-sm leading-6 text-gray-200">{buying ? t.answerBuy : t.answerSell}{" "}
        <bdi dir="ltr" className="font-semibold text-[#F4DF9B]">{formatUsdt(worked)}</bdi>.
      </p>
    </div>
  </section>;
}

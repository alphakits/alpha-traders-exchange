"use client";

import { useEffect, useId, useState } from "react";

type Props = { locale: "he" | "ar" | "en"; side: "buy" | "sell" };

const copy = {
  en: {
    buy: "Compare the cost of buying USDT",
    sell: "Compare what you keep when selling USDT",
    sample: "These are examples. Replace the numbers with two quotes for the same amount. Calculations stay in your browser.",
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
    sample: "המספרים להמחשה בלבד. אפשר להזין שתי הצעות לאותה כמות ולהשוות ביניהן. החישוב מתבצע בדפדפן בלבד.",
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
    sample: "الأرقام أمثلة فقط. أدخل عرضين للكمية نفسها للمقارنة بينهما. تُجرى الحسابات في متصفحك فقط.",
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

// Keep rates and quantities in millionths and costs in agorot. Reject ambiguous
// grouping separators so a pasted “1,000” can never silently become 1 USDT.
function parseValue(value: string, cost: boolean) {
  const normalized = value.trim().replace(/[٠-٩۰-۹]/g, digit => String(digit.charCodeAt(0) & 15)).replace("٫", ".");
  if (!/^\d{1,12}(?:\.\d{0,6})?$/.test(normalized)) return null;
  const [whole, fraction = ""] = normalized.split(".");
  const places = cost ? 2 : 6;
  if (fraction.length > places) return null;
  const units = BigInt(whole + fraction.padEnd(places, "0"));
  return cost || units > 0 ? units : null;
}

function shekels(agorot: bigint) {
  const value = agorot < 0 ? -agorot : agorot;
  const whole = (value / BigInt(100)).toLocaleString("en-US");
  return <bdi dir="ltr">{agorot < 0 ? "−" : ""}₪{whole}.{String(value % BigInt(100)).padStart(2, "0")}</bdi>;
}

export function QuoteComparison({ locale, side }: Props) {
  const t = copy[locale];
  const buying = side === "buy";
  const example = { quantity: "500", rateA: buying ? "3.60" : "3.62", costA: "12", rateB: buying ? "3.62" : "3.60", costB: "0" };
  const [values, setValues] = useState(example);
  // Keep the example readable, but never let edited quotes appear alongside
  // stale totals if hydration is delayed or scripts are blocked.
  const [ready, setReady] = useState(false);
  useEffect(() => { setReady(true); }, []);
  const id = useId();
  const quantity = parseValue(values.quantity, false);
  const quotes = (["A", "B"] as const).map(letter => {
    const rate = parseValue(values[`rate${letter}`], false);
    const cost = parseValue(values[`cost${letter}`], true);
    // Two factors at 6 decimal places give 12. Round once to 2 places.
    const total = quantity === null || rate === null || cost === null ? null
      : (quantity * rate + BigInt(5_000_000_000)) / BigInt(10_000_000_000) + (buying ? cost : -cost);
    return { letter, rate, cost, total };
  });
  const [a, b] = quotes.map(q => q.total);
  const comparison = a === null || b === null ? t.invalid
    : !buying && (a <= 0 || b <= 0) ? t.loss
    : a === b ? t.tie
    : <>{t.quotes[(a < b) === buying ? 0 : 1]} {buying ? t.less : t.more} {shekels(a < b ? b - a : a - b)}
        {locale === "en" && (buying ? " less" : " more")}.</>;

  function field(key: keyof typeof values, label: string, invalid: boolean) {
    return <label className="block min-w-0 text-sm text-[#D7DCE3]">
      {label}
      <input type="text" inputMode="decimal" dir="ltr" autoComplete="off" spellCheck={false} disabled={!ready}
        className="mt-1 block min-h-11 w-full rounded-xl border border-white/20 bg-black/50 px-3 text-base text-white tabular-nums focus:border-[#E5CA77] aria-invalid:border-rose-400"
        value={values[key]} onChange={event => setValues({ ...values, [key]: event.target.value })}
        aria-invalid={invalid} aria-describedby={invalid ? `${id}-result` : undefined} />
    </label>;
  }

  return <section lang={locale} dir={locale === "en" ? "ltr" : "rtl"} aria-labelledby={id}
    className="space-y-4 rounded-3xl border border-[#C9A227]/30 bg-[#101010] p-4 text-white sm:p-6">
    <h2 id={id} className="text-xl font-semibold">{t[side]}</h2>
    <p className="text-sm leading-6 text-[#D7DCE3]">{ready ? t.sample : t.preview}</p>
    <div className="flex flex-wrap items-end justify-between gap-2">
      {field("quantity", t.quantity, quantity === null)}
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
          <span className="text-sm text-[#D7DCE3]">{buying ? t.pay : t.keep}</span>
          <strong className="min-w-0 text-xl text-[#71E8B6] tabular-nums [overflow-wrap:anywhere]">{total === null ? "—" : shekels(total)}</strong>
        </div>
      </fieldset>)}
    </div>
    <p id={`${id}-result`} role="status" aria-atomic="true"
      className="rounded-xl bg-[#C9A227]/10 px-4 py-3 font-medium text-[#F4DF9B] [overflow-wrap:anywhere]">{comparison}</p>
    <p className="text-sm leading-6 text-[#B4BDC9]">
      {buying ? t.plus : t.minus} {t.fees}{locale === "ar" ? "" : " "}
      <a href={locale === "ar" ? "/ar/terms#fees" : "/en/terms#fees"}
        className="text-[#E5CA77] underline underline-offset-4">{t.terms}</a>.
    </p>
  </section>;
}

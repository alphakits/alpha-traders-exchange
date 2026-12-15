const copy = {
  en: { high: "High", close: "Close", open: "Open", low: "Low", caption: "One hour · Sample prices in shekels" },
  ar: { high: "الأعلى", close: "الإغلاق", open: "الافتتاح", low: "الأدنى", caption: "ساعة واحدة · أسعار افتراضية بالشيكل" },
  he: { high: "שיא", close: "סגירה", open: "פתיחה", low: "שפל", caption: "שעה אחת · מחירים לדוגמה בשקלים" },
};

export function CandleExample({ locale }: { locale: keyof typeof copy }) {
  const labels = copy[locale];
  return (
    <figure className="mx-auto w-full max-w-xs">
      <div className="grid grid-cols-[72px_1fr] gap-3" dir="ltr">
        <svg aria-hidden="true" viewBox="0 0 72 200" preserveAspectRatio="none" className="h-full w-full">
          <path d="M36 20V180" stroke="#F3D889" strokeWidth="3" />
          <rect x="14" y="60" width="44" height="80" rx="3" fill="#F3D889" />
        </svg>
        <dl dir={locale === "en" ? "ltr" : "rtl"} className="grid grid-rows-5 text-gray-200">
          {[
            [labels.high, "106", "row-start-1"],
            [labels.close, "104", "row-start-2"],
            [labels.open, "100", "row-start-4"],
            [labels.low, "98", "row-start-5"],
          ].map(([label, price, row]) => (
            <div key={label} className={`flex min-h-10 items-center gap-2 ${row}`}>
              <dt className="flex flex-1 items-center gap-2 after:flex-1 after:border-b after:border-dashed after:border-white/30">
                {label}
              </dt>
              <dd className="w-9 text-end font-semibold tabular-nums text-[#F3D889]">{price}</dd>
            </div>
          ))}
        </dl>
      </div>
      <figcaption className="mt-2 text-center text-sm text-gray-300">{labels.caption}</figcaption>
    </figure>
  );
}

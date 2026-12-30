export const serviceUpdate = {
  en: {
    language: "English",
    title: "Service temporarily unavailable",
    checking: "We’re checking the connection automatically. This page will reopen when the service is available.",
    trade: "If you have an open trade, do not create a replacement trade or resend payment. Check your trade history before taking any further action.",
    retry: "Reload this page",
  },
  ar: {
    language: "العربية",
    title: "الخدمة غير متاحة مؤقتًا",
    checking: "نتحقق من الاتصال تلقائيًا. ستُفتح هذه الصفحة من جديد عند عودة الخدمة.",
    trade: "إذا كانت لديك صفقة مفتوحة، لا تُنشئ صفقة بديلة ولا تعِد إرسال الدفعة. راجع سجل صفقاتك قبل اتخاذ أي إجراء آخر.",
    retry: "إعادة تحميل الصفحة",
  },
  he: {
    language: "עברית",
    title: "השירות אינו זמין באופן זמני",
    checking: "החיבור נבדק באופן אוטומטי. הדף ייפתח מחדש כשהשירות יחזור.",
    trade: "אם יש לכם עסקה פתוחה, אל תפתחו עסקה חלופית ואל תשלחו את התשלום שוב. בדקו את היסטוריית העסקאות לפני כל פעולה נוספת.",
    retry: "טעינה מחדש של הדף",
  },
} as const;

export type ServiceLocale = keyof typeof serviceUpdate;
export const serviceLanguages = ["en", "ar", "he"] as const;

// Only static copy is rendered here, never a request path, account or provider error.
export function maintenanceDocument(locale: ServiceLocale) {
  const copy = serviceUpdate[locale];
  const translations = serviceLanguages.filter(lang => lang !== locale).map(lang => {
    const other = serviceUpdate[lang];
    return `<details lang="${lang}" dir="${lang === "en" ? "ltr" : "rtl"}">
      <summary>${other.language}</summary><h2>${other.title}</h2><p>${other.checking}</p><p>${other.trade}</p>
      <a href="">${other.retry}</a></details>`;
  });
  return `<!doctype html><html lang="${locale}" dir="${locale === "en" ? "ltr" : "rtl"}">
    <head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
    <title>${copy.title} | Alpha Traders</title>
    <style>
      *{box-sizing:border-box}body{margin:0;min-height:100svh;padding:20px;display:grid;place-items:center;
        color:#fafafa;background:radial-gradient(ellipse at top,#282313,#08090b 65%);font:16px/1.65 system-ui,sans-serif}
      main{width:min(100%,34rem);padding:clamp(20px,6vw,40px);border:1px solid #564725;border-radius:24px;background:#101113}
      strong,summary{color:#f1d584}strong{letter-spacing:.15em;font-size:.86rem}h1,h2{line-height:1.3;font-size:clamp(1.5rem,5vw,2rem)}
      p{color:#d1d3d7}.notice{padding-inline-start:16px;border-inline-start:3px solid #c9a227;color:white}
      a{display:inline-block;border-radius:12px;background:#f1d584;padding:11px 20px;font-weight:700;text-decoration:none;color:#141108}
      details{margin-top:18px;padding-top:10px;border-top:1px solid #323234}summary{cursor:pointer;padding-block:8px}
      :focus-visible{outline:3px solid white;outline-offset:4px}
    </style><script defer src="/service-recovery.js"></script></head>
    <body><main><strong dir="ltr">ALPHA TRADERS</strong><h1>${copy.title}</h1>
    <p role="status">${copy.checking}</p><p class="notice">${copy.trade}</p>
    <a href="">${copy.retry}</a>${translations.join("")}</main></body></html>`;
}

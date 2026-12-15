import Link from "next/link";
import { GuideShare } from "@/components/seo/guide-share";
import { BRAND_OFFICIAL_SOCIALS } from "@/lib/brand";
import type { PublicGuideSlug } from "@/lib/israel-guides";

export const hebrewStartMeta = {
  title: "מדריכי מסחר וקריפטו בישראל למתחילים",
  description: "בחרו תרגיל במסחר, הורידו תבנית ליומן מסחר או השוו הצעות לקנייה ולמכירה של USDT בשקלים. המדריכים בעברית פתוחים בחינם וללא הרשמה.",
};

const topics = [
  ["learn-trading-free", "קורס מסחר חינם למתחילים", "תרגיל פתוח בעברית בקריאת נר יפני. הקורס המלא של Alpha Traders Academy זמין באנגלית ובערבית."],
  ["trading-journal", "איך מנהלים יומן מסחר?", "הורידו תבנית ריקה ובדקו בשתי עסקאות לדוגמה איך עמלות משפיעות על התוצאה."],
  ["crypto-for-beginners", "מה ההבדל בין ארנק לרשת?", "הכירו את USDT ולמדו מה לבדוק לפני שמעבירים מטבעות."],
  ["buy-usdt-israel", "קניית USDT בשקלים", "חשבו כמה USDT אפשר לקנות בתקציב שלכם או השוו מחיר כולל לאותה כמות."],
  ["sell-usdt-israel", "מכירת USDT בשקלים", "השוו תמורה נטו, חשבו כמה USDT צריך למכור ובדקו מה נדרש לקבלת אישור מוכר."],
] satisfies [Exclude<PublicGuideSlug, "start">, string, string][];

const resources = [
  ["community", "קהילת הלימוד", "קישורים לערוצים הרשמיים של הקהילה."],
  ["safety-trust", "בטיחות בעסקאות", "איך בודקים פרטי תשלום ומדווחים על פנייה חשודה."],
  ["news", "לוח אירועים כלכליים", "אירועים נבחרים שעשויים להשפיע על הדולר. נדרשת כניסה לחשבון."],
  ["prop-firms", "חברות מסחר ממומן", "השוואת כללי הערכה ותנאי תשלום. נדרשת כניסה לחשבון."],
  ["learn-with-mark", "לימודים עם מארק", "פרטים על מסלול הליווי הנפרד בתשלום. נדרשת כניסה לחשבון. פנייה אינה מבטיחה מקום."],
];

export function HebrewStart() {
  return <article className="space-y-9 pt-6 sm:pt-10">
    <header className="space-y-4">
      <p className="font-semibold text-[#E6C672]">Alpha Traders · ישראל</p>
      <h1 className="text-balance text-4xl font-bold leading-tight sm:text-5xl">{hebrewStartMeta.title}</h1>
      <p className="text-lg leading-8 text-gray-200">בחרו שאלה והתחילו לתרגל. אין צורך בחשבון, בארנק או בהפקדה.</p>
    </header>
    <section>
      <h2 className="mb-4 text-2xl font-semibold">מה תרצו ללמוד?</h2>
      <div className="grid gap-3 sm:grid-cols-2">
        {topics.map(([slug, name, summary]) => <Link key={slug} href={`/he/${slug}`} prefetch={false}
          className="rounded-2xl border border-[#E6C672]/30 bg-[#17150F] p-5 hover:border-[#E6C672] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#E6C672]">
          <h3 className="text-lg font-semibold text-[#F3D889]">{name} <span aria-hidden>←</span></h3>
          <p className="mt-2 leading-7 text-gray-200">{summary}</p>
        </Link>)}
      </div>
    </section>
    <aside className="space-y-3 rounded-2xl border border-white/15 p-5 leading-7 text-gray-200">
      <h2 className="text-xl font-semibold text-white">לפני שפותחים עסקה</h2>
      <p>השימוש בחשבון מיועד לבני 18 ומעלה. לצפייה בשיעורי האקדמיה נדרש חשבון עם כתובת דוא״ל מאומתת. הגישה לשוק כפופה לבדיקות נוספות, ורק מוכרים שאושרו יכולים לפרסם הצעות.</p>
      <p>התשלום והעברת המטבעות נעשים ישירות בין הצדדים. הפלטפורמה אינה מחזיקה את כספי העסקה בנאמנות. תעדו את העסקה בחדר העסקה הרשמי בלבד ואל תמסרו סיסמאות או מילות שחזור.</p>
    </aside>
    <section>
      <h2 className="text-2xl font-semibold">כלים וקהילה באנגלית ובערבית</h2>
      <ul className="mt-3 divide-y divide-white/15">
        {resources.map(([path, name, summary]) => <li key={path} className="flex flex-wrap items-center justify-between gap-x-4 py-4">
          <div className="max-w-xl"><h3 className="font-semibold">{name}</h3>
            <p className="mt-1 leading-7 text-gray-300">{summary}</p></div>
          <div className="flex gap-5 text-[#F3D889] underline underline-offset-4">
            <Link href={`/en/${path}`} prefetch={false} hrefLang="en" aria-label={`${name} באנגלית`} className="py-3">אנגלית</Link>
            <Link href={`/ar/${path}`} prefetch={false} hrefLang="ar" aria-label={`${name} בערבית`} className="py-3">ערבית</Link>
          </div>
        </li>)}
      </ul>
    </section>
    <section className="space-y-4">
      <h2 className="text-xl font-semibold">עקבו אחרי מארק ושתפו את המדריכים</h2>
      <div className="flex flex-wrap gap-x-6 text-[#F3D889] underline underline-offset-4">
        {BRAND_OFFICIAL_SOCIALS.map((href, i) => <a key={href} href={href} rel="noopener noreferrer" target="_blank" dir="ltr" className="py-3">{i ? "TikTok" : "Instagram"} · @mark_jozen</a>)}
      </div>
      <GuideShare locale="he" slug="start" title={hebrewStartMeta.title} />
    </section>
  </article>;
}

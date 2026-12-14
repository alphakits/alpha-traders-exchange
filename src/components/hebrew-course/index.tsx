import NextLink from "next/link";
import { GuideShare } from "@/components/seo/guide-share";
import { buttonVariants } from "@/components/ui/button";

export const hebrewCourseMeta = {
  title: "קורס מסחר חינם למתחילים – מבוא בעברית",
  description: "למדו לקרוא נר יפני בגרף ולחשב את השינוי במחיר בתרגיל פתוח בעברית. הקורס המלא של Alpha Traders זמין באנגלית ובערבית לבעלי חשבון עם כתובת דוא״ל מאומתת.",
};

function CandleExample() {
  return (
    <figure className="mx-auto w-full max-w-xs">
      <div className="grid grid-cols-[72px_1fr] gap-3" dir="ltr">
        <svg aria-hidden="true" viewBox="0 0 72 200" preserveAspectRatio="none" className="h-full w-full">
          <path d="M36 20V180" stroke="#F3D889" strokeWidth="3" />
          <rect x="14" y="60" width="44" height="80" rx="3" fill="#F3D889" />
        </svg>
        <dl dir="rtl" className="grid grid-rows-5 text-gray-200">
          {[
            ["שיא", "106", "row-start-1"],
            ["סגירה", "104", "row-start-2"],
            ["פתיחה", "100", "row-start-4"],
            ["שפל", "98", "row-start-5"],
          ].map(([label, price, row]) => (
            <div key={label} className={`flex min-h-10 items-center gap-2 ${row}`}>
              <dt className="flex flex-1 items-center gap-2 after:flex-1 after:border-b after:border-dashed after:border-white/30">
                {label}
              </dt>
              <dd className="w-9 text-left font-semibold tabular-nums text-[#F3D889]">{price}</dd>
            </div>
          ))}
        </dl>
      </div>
      <figcaption className="mt-2 text-center text-sm text-gray-300">שעה אחת · מחירים לדוגמה בשקלים</figcaption>
    </figure>
  );
}

export function HebrewCourse() {
  return (
    <article className="space-y-8">
      <div className="space-y-4 pt-6 sm:pt-10">
        <p className="text-sm font-bold text-[#E6C672]">Alpha Traders Academy · תרגיל פתוח</p>
        <h1 className="text-balance text-4xl font-bold leading-tight sm:text-5xl">{hebrewCourseMeta.title}</h1>
        <p className="max-w-3xl text-lg leading-8 text-gray-200">
          המחיר נע בין 98 ל־106 שקלים בשעה אחת. האם הוא עלה בשמונה שקלים?
          נסו את התרגיל כאן בלי להירשם ובלי לסכן כסף. הקורס המלא זמין באנגלית ובערבית.
        </p>
        <a href="#academy" className="inline-flex min-h-11 items-center text-[#E6C672] underline underline-offset-4">
          איך נכנסים לקורס החינמי?
        </a>
      </div>

      <section className="space-y-5 rounded-2xl border border-[#D6B453]/35 bg-[#17150F] p-5 sm:p-7">
        <h2 className="text-2xl font-semibold">איך קוראים נר יפני בגרף?</h2>
        <div className="grid items-center gap-5 md:grid-cols-2">
          <CandleExample />
          <div className="space-y-3 leading-8 text-gray-200">
            <p>
              כל נר מסכם פרק זמן אחד בגרף. כאן הנר מייצג שעה. גוף הנר הוא המלבן שבין מחיר הפתיחה למחיר הסגירה.
              בדוגמה הזו המחיר בסוף השעה גבוה מהמחיר בתחילתה.
            </p>
            <p>
              הקווים הדקים נקראים פתילים. הקצה העליון מסמן את המחיר הגבוה ביותר בשעה הזו, והקצה התחתון את הנמוך ביותר.
              האם אפשר לדעת איזה מהם נרשם קודם?
            </p>
          </div>
        </div>
        <details className="border-t border-white/15 pt-2">
          <summary className="cursor-pointer py-3 font-semibold text-[#F3D889] underline underline-offset-4">
            בדקו את התשובה ואת החישוב
          </summary>
          <div className="space-y-2 leading-8 text-gray-200">
            <p>טווח המחירים היה שמונה שקלים <bdi dir="ltr" className="whitespace-nowrap">(106 − 98 = 8)</bdi>. מהפתיחה לסגירה המחיר עלה בארבעה שקלים <bdi dir="ltr" className="whitespace-nowrap">(104 − 100 = 4)</bdi>, שהם <bdi dir="ltr">4%</bdi> ממחיר הפתיחה.</p>
            <p>הנר לבדו לא מראה אם השיא קדם לשפל. כדי לבדוק את סדר האירועים צריך נתונים מפורטים יותר מאותה שעה. הנר גם לא מנבא את כיוון המחיר בשעה הבאה.</p>
          </div>
        </details>
      </section>

      <section className="space-y-3">
        <h2 className="text-2xl font-semibold">מה לומדים בקורס המסחר?</h2>
        <ol className="list-decimal space-y-3 ps-6 leading-7 text-gray-200 marker:font-bold marker:text-[#E6C672]">
          <li><strong>נרות יפניים.</strong> משווים את גוף הנר ואת הפתילים לנרות סמוכים כדי להבין מה השתנה.</li>
          <li><strong>קווי מגמה.</strong> מחברים נקודות שיא או שפל ובודקים אם הקו מתאר את תנועת המחיר לאורך זמן.</li>
          <li><strong>תמיכה והתנגדות.</strong> מזהים אזורי מחיר שבהם השוק שינה כיוון בעבר ובוחנים מה קורה כשהמחיר חוצה אותם.</li>
          <li><strong>תבניות ומדד החוזק היחסי (RSI).</strong> בודקים אם מדד התנופה תומך בפרשנות של תבנית בגרף.</li>
          <li><strong>טווחי זמן וניהול סיכונים.</strong> משווים בין גרפים של אותו נכס בטווחי זמן שונים ומגדירים מראש מה יגרום לנו לפסול רעיון לעסקה.</li>
        </ol>
      </section>

      <section id="academy" className="scroll-mt-24 space-y-4">
        <h2 className="text-2xl font-semibold">כניסה לאקדמיה</h2>
        <p className="leading-8 text-gray-200">
          בחרו את שפת הממשק והיכנסו לחשבון או הירשמו. הצפייה בשיעורים בחינם ומיועדת לבני 18 ומעלה עם כתובת דוא״ל מאומתת.
          ההתקדמות בלימודים נשמרת בדפדפן שבו למדתם.
        </p>
        <div className="flex flex-wrap gap-3">
          <NextLink prefetch={false} href="/en/academy" hrefLang="en" className={buttonVariants()}>לאקדמיה באנגלית</NextLink>
          <NextLink prefetch={false} href="/ar/academy" hrefLang="ar" className={buttonVariants({ variant: "secondary" })}>לאקדמיה בערבית</NextLink>
        </div>
      </section>

      <section className="space-y-3 border-t border-white/15 pt-6">
        <h2 className="text-xl font-semibold">איך מתרגלים בלי לפתוח עסקה?</h2>
        <p className="leading-8 text-gray-200">
          רשמו ביומן את מה שראיתם בנר, מה שיערתם ומה חסר לכם כדי לבדוק את ההשערה.
          לדוגמה, כתבו שהמחיר עלה ב־<bdi dir="ltr">4%</bdi> בשעה ובדקו אם גם הנרות הקודמים נסגרו מעל מחיר הפתיחה שלהם.
        </p>
        <div className="flex flex-wrap gap-x-6 text-[#E6C672] underline underline-offset-4">
          <NextLink prefetch={false} href="/he/trading-journal" className="py-3">תרגול ביומן מסחר</NextLink>
          <NextLink prefetch={false} href="/he/crypto-for-beginners" className="py-3">קריפטו למתחילים</NextLink>
          <NextLink prefetch={false} href="/he/start" className="py-3">כל המדריכים בעברית</NextLink>
        </div>
      </section>
      <GuideShare locale="he" slug="learn-trading-free" title={hebrewCourseMeta.title} />
    </article>
  );
}

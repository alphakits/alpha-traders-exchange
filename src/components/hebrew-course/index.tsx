import { CandleExample } from "@/components/academy/candle-example";
import NextLink from "next/link";
import { GuideShare } from "@/components/seo/guide-share";
import { buttonVariants } from "@/components/ui/button";

export const hebrewCourseMeta = {
  title: "קורס מסחר חינם למתחילים – מבוא בעברית",
  description: "למדו לקרוא נר יפני בגרף ולחשב את השינוי במחיר בתרגיל פתוח בעברית. הקורס המלא של Alpha Traders זמין באנגלית ובערבית לבעלי חשבון עם כתובת דוא״ל מאומתת.",
};

export function HebrewCourse() {
  return (
    <article className="space-y-8">
      <div className="space-y-4 pt-6 sm:pt-10">
        <p className="text-sm font-bold text-[#E6C672]"><bdi dir="ltr">Alpha Traders Academy</bdi> · תרגיל פתוח</p>
        <h1 className="text-balance text-4xl font-bold leading-tight sm:text-5xl">{hebrewCourseMeta.title}</h1>
        <p className="max-w-3xl text-lg leading-8 text-gray-200">
          המחיר נע בין 98 ל־106 שקלים בשעה אחת. האם הוא עלה בשמונה שקלים?
          נסו את התרגיל כאן בלי להירשם ובלי לסכן כסף. הקורס המלא זמין באנגלית ובערבית.
        </p>
        <nav aria-label="ניווט בקורס" className="flex flex-wrap gap-x-5 font-semibold text-[#F3D889]">
          <a href="#practice" className="inline-flex min-h-11 items-center underline underline-offset-4">לתרגיל בעברית</a>
          <a href="#curriculum" className="inline-flex min-h-11 items-center underline underline-offset-4">לתוכנית הקורס</a>
          <a href="#academy" className="inline-flex min-h-11 items-center underline underline-offset-4">כניסה לקורס</a>
        </nav>
      </div>

      <section id="practice" className="scroll-mt-32 space-y-5 rounded-2xl border border-[#D6B453]/35 bg-[#17150F] p-5 sm:p-7">
        <h2 className="text-2xl font-semibold">איך קוראים נר יפני בגרף?</h2>
        <div className="grid items-center gap-5 md:grid-cols-2">
          <CandleExample locale="he" />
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

      <section id="curriculum" className="scroll-mt-32 space-y-3">
        <h2 className="text-2xl font-semibold">מה לומדים בקורס המסחר?</h2>
        <p className="text-lg font-semibold text-[#F3D889]"><bdi dir="ltr" lang="en">Alpha Traders Complete Strategy</bdi></p>
        <p className="leading-7 text-gray-200">
          חמישה שיעורים, כ־4 שעות ו־5 דקות לימוד בסך הכול. בכל שיעור יש סרטון, קובץ PDF באנגלית, סיכום ובוחן קצר. הסיכומים והבחנים זמינים באנגלית ובערבית.
        </p>
        <ol className="list-decimal space-y-3 ps-6 leading-7 text-gray-200 marker:font-bold marker:text-[#E6C672]">
          <li><strong>נרות יפניים.</strong> משווים את גוף הנר ואת הפתילים לנרות סמוכים כדי להבין מה השתנה.</li>
          <li><strong>קווי מגמה.</strong> מחברים נקודות שיא או שפל ובודקים אם הקו מתאר את תנועת המחיר לאורך זמן.</li>
          <li><strong>תמיכה והתנגדות.</strong> מזהים אזורי מחיר שבהם השוק שינה כיוון בעבר ובוחנים מה קורה כשהמחיר חוצה אותם.</li>
          <li><strong>תבניות ומדד החוזק היחסי <bdi dir="ltr">(RSI)</bdi>.</strong> בודקים אם מדד התנופה תומך בפרשנות של תבנית בגרף.</li>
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

import { HtmlAttributesSetter } from "@/components/layout/html-attributes-setter";
import NextLink from "next/link";
import Image from "next/image";
import { notFound } from "next/navigation";
import { TrafficAnalyticsTracker } from "@/components/analytics/traffic-analytics-tracker";
import { GuideShare } from "@/components/seo/guide-share";
import { QuoteComparison } from "@/components/seo/quote-comparison";
import { buttonVariants } from "@/components/ui/button";
import { HebrewCourse, hebrewCourseMeta } from "@/components/hebrew-course";
import { TradingJournalGuide, journalMeta } from "@/components/trading-journal-guide";
import { HebrewStart, hebrewStartMeta } from "@/components/seo/hebrew-start";
import { PUBLIC_GUIDE_SLUGS, type GuideSlug } from "@/lib/israel-guides";
import { buildPageMetadata, serializeJsonLd } from "@/lib/seo";
import { getSiteUrl } from "@/lib/site-url";

type Props = { params: Promise<{ guide: string }> };
type Guide = {
  label: string;
  title: string;
  description: string;
  intro: string;
  sections: [string, string][];
  exercise: [string, string];
  next: string;
  destination: string;
};

const guides: Record<GuideSlug, Guide> = {
  "buy-usdt-israel": {
    label: "קנייה",
    title: "איך קונים USDT בשקלים בישראל?",
    description: "כמה USDT אפשר לקנות ב־1,000 ש״ח? השוו שתי הצעות במחשבון חינמי לפי תקציב בשקלים או כמות USDT. בדקו עמלות, אמצעי תשלום ורשת העברה בישראל.",
    intro: "אפשר להתחיל מתקציב בשקלים ולחשב כמה USDT תקבלו, או לבחור כמות USDT ולהשוות את המחיר הכולל של שתי הצעות. המחשבון פתוח ללא הרשמה.",
    sections: [
      ["מה כולל המחיר?", "השער מציין כמה שקלים תשלמו עבור יחידה אחת של USDT. בעסקאות חדשות ב־Alpha Exchange עמלת הקונה כבר כלולה בסכום התשלום המוצג. אל תוסיפו אותה שוב. בדקו בנפרד אם אמצעי התשלום כרוך בעלות נוספת."],
      ["איך בוחרים הצעה?", "לאחר כניסה לחשבון והשלמת הבדיקות הנדרשות, אפשר לעיין בהצעות זמינות של מוכרים שאושרו לפרסום. השוו את טווח הסכומים, אמצעי התשלום, תנאי ההצעה והביקורות. העברה בנקאית, משיכה ללא כרטיס או מפגש פנים אל פנים תלויים בהצעה עצמה."],
      ["קנייה במחיר המוצג או הצעת מחיר?", "אם מופיע Set Up Buyer Access, השלימו את הגדרת חשבון הקונה. בחרו Buy Now כדי לבקש לקנות במחיר המוצג, בכמות שעומדת במגבלות המוכר וביתרה הזמינה. אם מופיע Make an Offer, אפשר להציע מחיר ליחידה בטווח המותר. המוכר יכול לקבל, לדחות או להציע מחיר אחר. בדקו את המחיר החדש ואת הסכום הכולל לפני אישור הצעה נגדית. המתינו להוראות התשלום בחדר העסקה."],
      ["למי מעבירים את התשלום?", "בעסקת עמית לעמית (P2P) משלמים ישירות למוכר, והוא מעביר את ה־USDT לארנק שלכם. הפלטפורמה אינה מחזיקה את כספי העסקה בנאמנות. תעדו את התשלום רק בחדר העסקה הרשמי ובדקו שקיבלתם את הכמות המוסכמת בארנק עצמו."],
      ["מה בודקים בארנק?", "פתחו את מסך הקבלה של USDT בארנק ובדקו שהרשת והכתובת תואמות לפרטי העסקה. שם המטבע לבדו לא מספיק. אם הרשת שונה או שהמוכר מבקש לשנות את הפרטים בהודעה פרטית, עצרו ופנו לתמיכה לפני התשלום."],
    ],
    exercise: ["מתי ההצעה עם השער הגבוה זולה יותר?", "בדוגמה למעלה, 500 יחידות במחיר 3.60 ₪ ועוד 12 ₪ עולות 1,812 ₪. במחיר 3.62 ₪ ללא עלות נוספת הסכום הוא 1,810 ₪. נסו לשנות את הכמות ל־600. הפעם שתי ההצעות עולות בדיוק אותו סכום."],
    next: "כניסה לשוק בכפוף לתנאי החשבון",
    destination: "usdt-exchange",
  },
  "sell-usdt-israel": {
    label: "מכירה",
    title: "איך מוכרים USDT ומקבלים שקלים בישראל?",
    description: "כמה USDT צריך למכור כדי לקבל 1,000 ש״ח נטו? חשבו לפי יעד בשקלים, השוו תמורה אחרי עלויות ובדקו איך מקבלים אישור מוכר בישראל.",
    intro: "לפני פרסום הצעה כדאי לחשב כמה יישאר לכם אחרי העלויות. ב־Alpha Exchange רק מוכרים שקיבלו אישור מהפלטפורמה יכולים לפרסם הצעות.",
    sections: [
      ["איך מקבלים אישור מוכר?", "לאחר כניסה לחשבון והשלמת דרישות הקונה, פתחו את בקשת המוכר בלוח הבקרה. מלאו את הפרטים לפי ההנחיות באתר והשלימו את בדיקות הזהות והווידאו הנדרשות. הבקשה נבדקת ידנית. פתיחת חשבון אינה מבטיחה אישור."],
      ["כמה יישאר מהמכירה?", "בדקו את השער, הכמות, אמצעי התשלום ועלויות הרשת. בעסקאות חדשות המוכר מעביר לפלטפורמה ב־USDT את העמלות של שני הצדדים לאחר השלמת העסקה. חלק הקונה כבר כלול בסכום המוצג לתשלום. בחישוב בשקלים חשוב להביא בחשבון גם עלויות במטבע אחר לפי שווי מתאים."],
      ["האם צילום מסך מספיק?", "לא. פתחו בעצמכם את החשבון שבו אמור להתקבל הכסף ובדקו את הזיכוי, הסכום ופרטי המשלם. גם תשלום שמופיע בחשבון עלול להיות כפוף לביטול. במקרה של אי־התאמה עצרו ופנו לתמיכה דרך חדר העסקה."],
      ["מה בודקים לפני העברת USDT?", "השוו את הכמות, הכתובת והרשת לפרטי הארנק שאושרו בחדר העסקה. העברה ברשת הלא נכונה עלולה לגרום לאובדן הכספים. התשלום והעברת המטבעות נעשים ישירות בין הצדדים, ללא החזקת כספי העסקה בנאמנות על ידי הפלטפורמה."],
    ],
    exercise: ["תרגיל קצר למוכרים", "נניח שמציעים לכם עוד שתי אגורות ליחידה עבור 500 יחידות. התוספת היא 10 ₪. אם העלות הנוספת היא 12 ₪, יישארו לכם דווקא 2 ₪ פחות. זו דוגמה לחישוב בלבד. את העמלות בפועל יש לבדוק בתנאי העסקה."],
    next: "כניסה ללוח הבקרה לבדיקת זכאות",
    destination: "dashboard#seller-application",
  },
  "crypto-for-beginners": {
    label: "יסודות הקריפטו",
    title: "קריפטו למתחילים בישראל – מה זה USDT ואיך עובד ארנק?",
    description: "מדריך חינמי בעברית למתחילים בקריפטו. למדו מה ההבדל בין מטבע, ארנק ורשת, איך קוראים שער בשקלים ואיך מזהים בקשה חשודה בלי לסכן כסף.",
    intro: "אפשר להתחיל ללמוד קריפטו גם בלי לקנות דבר. נניח שחבר רוצה לקבל USDT. האם מספיק לדעת את שם המטבע? כדי להבין מה חסר, נפריד בין המטבע, הארנק והרשת.",
    sections: [
      ["מה זה USDT?", "USDT הוא מטבע דיגיטלי של Tether שנועד לשמור על שווי קרוב לדולר אמריקאי אחד. השווי בפועל עשוי לסטות מהיעד. קיימים סיכונים הקשורים למנפיק, לנזילות ולשינויים בשער הדולר מול השקל. החזקת USDT אינה שקולה לפיקדון דולרי בבנק."],
      ["מה נשמר בארנק?", "היתרות וההעברות נרשמות ברשת הבלוקצ׳יין. ארנק בניהול עצמי מאפשר לשלוט בנכסים באמצעות מפתחות פרטיים. כתובת קבלה משמשת לקבלת מטבעות. מי שמחזיק במילות השחזור עלול לקבל שליטה בארנק כולו. לעולם אל תמסרו אותן, גם למי שמציג את עצמו כנציג תמיכה."],
      ["למה חשוב לבחור רשת?", "אותו מטבע יכול להתקיים בכמה רשתות. גם אם שני המסכים מציגים USDT, צריך לוודא ששני הצדדים תומכים באותה רשת ושכתובת הקבלה מתאימה לה. העברה שגויה עלולה להיות בלתי הפיכה."],
      ["איך קוראים שער USDT/ILS?", "המספר מראה כמה שקלים שווה יחידת USDT בהצעה מסוימת. לדוגמה, בשער דמיוני של 3.70 ₪ ליחידה, 100 יחידות שוות 370 ₪ לפני עמלות. אפשר להשוות בין הצעות במחשבון שבמדריך הקנייה."],
    ],
    exercise: ["בדיקה עצמית בלי כסף אמיתי", "קיבלתם הודעה מאדם שמציע לפתור תקלה אם תשלחו לו את מילות השחזור. מה עושים? עוצרים, לא פותחים את הקישור שבהודעה ונכנסים לאתר הרשמי באופן עצמאי כדי לדווח. כדי לקבל מטבעות אין צורך לחשוף מפתח פרטי."],
    next: "תוכנית הלימודים החינמית במסחר",
    destination: "learn-trading-free",
  },
};

const resources = {
  start: { ...hebrewStartMeta, label: "התחלה" },
  "learn-trading-free": { ...hebrewCourseMeta, label: "לימודי מסחר" },
  "trading-journal": { ...journalMeta.he, label: "יומן מסחר" },
  ...guides,
};

async function readGuide({params}: Props) {
  const {guide} = await params;
  const slug = PUBLIC_GUIDE_SLUGS.find(key => key === guide);
  if (!slug) notFound();
  return { slug, ...resources[slug] };
}

export async function generateMetadata(props: Props) {
  const {slug, title, description} = await readGuide(props);
  const meta = buildPageMetadata({locale: "he", path: `/${slug}`, title, description});
  return { ...meta, title: { absolute: `${title} | Alpha Traders` } };
}

export default async function HebrewGuide(props: Props) {
  const {slug, title, description} = await readGuide(props);
  const site = getSiteUrl();
  const url = `${site}/he/${slug}`;
  const schema = {
    "@context": "https://schema.org", "@type": "WebPage", "@id": `${url}#webpage`,
    name: title, description, url, inLanguage: "he", spatialCoverage: { "@type": "Country", name: "Israel" },
    isPartOf: { "@id": `${site}/#website` }, publisher: { "@id": `${site}/#organization` },
  };

  return <div dir="rtl" lang="he" className="mx-auto max-w-4xl px-4 pb-14 text-white sm:px-8">
    <HtmlAttributesSetter lang="he" dir="rtl" />
    <TrafficAnalyticsTracker />
    <script type="application/ld+json" dangerouslySetInnerHTML={{__html: serializeJsonLd(schema)}} />
    <header className="flex flex-wrap items-center justify-between gap-3 border-b border-white/15 py-5">
      <NextLink prefetch={false} href="/he/start" dir="ltr" className="flex items-center gap-2 font-semibold">
        <Image src="/images/brand/alpha-traders-logo.webp" width={40} height={40} alt="" unoptimized className="rounded-xl" />
        Alpha Traders
      </NextLink>
      <div className="flex gap-5 text-sm text-gray-200">
        <NextLink prefetch={false} href={`/en/${slug}`} lang="en" hrefLang="en">English</NextLink>
        <NextLink prefetch={false} href={`/ar/${slug}`} lang="ar" hrefLang="ar">العربية</NextLink>
      </div>
    </header>
    <nav aria-label="מדריכים בעברית" className="flex flex-wrap gap-x-5 text-sm">
      {PUBLIC_GUIDE_SLUGS.map(key => <NextLink prefetch={false} key={key} href={`/he/${key}`} aria-current={key === slug ? "page" : undefined}
        className="border-b-2 border-transparent py-3 text-gray-200 hover:text-white aria-[current=page]:border-[#D6B453] aria-[current=page]:text-[#F3D889]">
        {resources[key].label}
      </NextLink>)}
    </nav>
    <main className="space-y-8">
      {slug === "start" ? <HebrewStart />
        : slug === "learn-trading-free" ? <HebrewCourse />
        : slug === "trading-journal" ? <TradingJournalGuide locale="he" />
        : <CryptoGuide slug={slug} />}
    </main>
    <footer className="mt-8 border-t border-white/15 pt-5 text-sm leading-7 text-gray-300">
      <p>התוכן מיועד ללימוד בלבד ואינו ייעוץ השקעות. מסחר בקריפטו כרוך בסיכון להפסד. אין הבטחה לרווח.</p>
      <div className="mt-3 flex flex-wrap gap-x-5 text-[#E6C672] underline underline-offset-4">
        <NextLink prefetch={false} href="/en/safety-trust">בטיחות באנגלית</NextLink>
        <NextLink prefetch={false} href="/en/terms#fees">תנאים ועמלות באנגלית</NextLink>
        <NextLink prefetch={false} href="/en/privacy-policy">פרטיות באנגלית</NextLink>
        <NextLink prefetch={false} href="/en/report-abuse">דיווח באנגלית</NextLink>
      </div>
    </footer>
  </div>;
}

function CryptoGuide({ slug }: { slug: GuideSlug }) {
  const { title, intro, sections, exercise, next, destination } = guides[slug];
  return <>
    <div className="space-y-4 pt-6 sm:pt-10">
      <p className="text-sm font-bold text-[#E6C672]">מדריכי Alpha Traders · ישראל</p>
      <h1 className="text-balance text-4xl font-bold leading-tight sm:text-5xl">{title}</h1>
      <p className="max-w-3xl text-lg leading-8 text-gray-200">{intro}</p>
    </div>
    {slug !== "crypto-for-beginners" && <QuoteComparison key={slug} locale="he" side={slug === "buy-usdt-israel" ? "buy" : "sell"} />}
    <div className="space-y-7">
      {sections.map(([heading, body]) => <section key={heading}>
        <h2 className="text-xl font-semibold">{heading}</h2>
        <p className="mt-2 leading-8 text-gray-300">{body}</p>
      </section>)}
    </div>
    <aside className="rounded-2xl border border-[#D6B453]/35 bg-[#17150F] p-5 sm:p-7">
      <h2 className="text-xl font-semibold text-[#F3D889]">{exercise[0]}</h2>
      <p className="mt-3 leading-8 text-gray-200">{exercise[1]}</p>
    </aside>
    <section className="space-y-4">
      <h2 className="text-xl font-semibold">{next}</h2>
      <p className="leading-7 text-gray-300">הממשק זמין באנגלית ובערבית. השימוש בחשבון מיועד לבני 18 ומעלה.
        {slug === "crypto-for-beginners" ? " לעיון בתוכנית אין צורך בהרשמה. לצפייה בשיעורים נדרש חשבון עם כתובת דוא״ל מאומתת." : " הכניסה לשוק דורשת התחברות ועמידה בדרישות החשבון. אישור מוכר אינו מבטיח עסקה בטוחה."}</p>
      <div className="flex flex-wrap gap-3">
        <NextLink prefetch={false} href={`/en/${destination}`} hrefLang="en" className={buttonVariants()}>המשך באנגלית</NextLink>
        <NextLink prefetch={false} href={`/ar/${destination}`} hrefLang="ar" className={buttonVariants({variant: "secondary"})}>המשך בערבית</NextLink>
      </div>
    </section>
    <GuideShare key={slug} locale="he" slug={slug} title={title} />
  </>;
}

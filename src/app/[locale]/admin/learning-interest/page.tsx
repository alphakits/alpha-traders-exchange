import { redirect } from "next/navigation";
import { Link } from "@/i18n/navigation";
import { getCurrentSessionUserForAuthorization } from "@/lib/auth";
import { hasRole } from "@/lib/roles";
import { buildPageMetadata } from "@/lib/seo";
import { readLearningInterests, type LearningInterest } from "@/lib/learning-interest-store";
import { LEARNING_CAMPAIGN_LINKS, learningCampaignLink, learningCampaignUrl } from "@/lib/learning-campaign";
import { PUBLIC_GUIDE_SLUGS, type PublicGuideSlug } from "@/lib/israel-guides";
import { LearningInformationReply } from "@/components/academy/learning-information-reply";

export const dynamic = "force-dynamic";

export async function generateMetadata({ params }: { params: Promise<{ locale: string }> }) {
  const { locale } = await params;
  return buildPageMetadata({ locale: locale === "ar" ? "ar" : "en", path: "/admin/learning-interest",
    title: locale === "ar" ? "استفسارات ICT Mentorship" : "ICT Mentorship Enquiries",
    description: locale === "ar" ? "طلبات اهتمام خاصة بالمالك." : "Private owner learning enquiries." });
}

const guideNames: Record<PublicGuideSlug, { en: string; ar: string }> = {
  start: { en: "All guides", ar: "جميع الأدلة" },
  "learn-trading-free": { en: "Free Academy introduction", ar: "مقدمة الأكاديمية المجانية" },
  "trading-journal": { en: "Trading journal", ar: "سجلّ التداول" },
  "buy-usdt-israel": { en: "Buying USDT", ar: "شراء USDT" },
  "sell-usdt-israel": { en: "Selling USDT", ar: "بيع USDT" },
  "crypto-for-beginners": { en: "Crypto basics", ar: "أساسيات العملات الرقمية" },
};

function SharingLinks({ language }: { language: "en" | "ar" }) {
  const isAr = language === "ar";
  const languages: ("ar" | "en")[] = isAr ? ["ar", "en"] : ["en", "ar"];
  const guideLanguages = [...languages, "he"] as const;
  const destinations = {
    "/start": guideNames.start[language],
    "/buy-usdt-israel": guideNames["buy-usdt-israel"][language],
    "/learn-trading-free": guideNames["learn-trading-free"][language],
    "/learn-with-mark": isAr ? "المنتورشيب · يتطلب تسجيل الدخول" : "Mentorship · sign-in required",
  };
  const labels = { en: "English", ar: "العربية", he: "עברית" };
  return <>
    <details className="rounded-2xl border border-white/10 p-5">
      <summary className="cursor-pointer font-semibold">{isAr ? "أدلة للمشاركة دون تسجيل الدخول" : "Public guide links · no sign-in required"}</summary>
      <p className="mt-3 text-sm leading-7 text-[#D1D5DB]">{isAr
        ? "افتح الدليل باللغة المطلوبة واستخدم زر المشاركة فيه، أو انسخ عنوان الرابط مباشرةً. المقدمة متاحة باللغات الثلاث والدروس بالعربية والإنجليزية."
        : "Open a guide to use its share button, or copy the link address directly. The introduction is available in all three languages. Lessons are in English and Arabic."}</p>
      <ul className="mt-3 divide-y divide-white/10 text-sm">
        {PUBLIC_GUIDE_SLUGS.map(slug => <li key={slug} className="flex flex-wrap items-center justify-between gap-x-4 py-2">
          <span className="font-semibold">{guideNames[slug][language]}</span>
          <div className="flex flex-wrap gap-2">
            {guideLanguages.map(lang => <a key={lang} lang={lang} hrefLang={lang}
              href={`https://www.alphatraders.co.il/${lang}/${slug}`} target="_blank" rel="noopener noreferrer"
              aria-label={`${guideNames[slug][language]} · ${labels[lang]}`}
              className="inline-flex min-h-11 items-center px-2 text-[#E6C672] underline underline-offset-4">
              {labels[lang]}
            </a>)}
          </div>
        </li>)}
      </ul>
    </details>
    <details className="rounded-2xl border border-white/10 p-5">
      <summary className="cursor-pointer font-semibold">{isAr ? "روابط الحملة الجاهزة" : "Ready Campaign Links"}</summary>
      <p className="mt-3 text-sm leading-7 text-[#D1D5DB]">{isAr
        ? "اختر لغة المستلم وانسخ الرابط. قد يظهر مع الاستفسار آخر رمز حملة معروف في علامة التبويب نفسها خلال 30 دقيقة. قد ينقطع التتبع عند إنشاء حساب أو فتح علامة تبويب جديدة. لا يثبت الرمز هوية الزائر أو عدد المشاركات. لا يُنشر أي شيء تلقائيًا."
        : "Choose the recipient’s language and copy the link. An enquiry may show the last recognized campaign code from this tab within 30 minutes. Creating an account or opening a new tab can break that connection. A code cannot identify a visitor or count shares. Nothing is posted automatically."}</p>
      {languages.map(lang => <details key={lang} className="mt-3">
        <summary className="min-h-11 cursor-pointer py-3 font-semibold" lang={lang}>{labels[lang]}</summary>
        <ul className="space-y-4 text-sm">{LEARNING_CAMPAIGN_LINKS.map(link => <li key={link.id}>
          <bdi dir="ltr" className="font-semibold">{link.source} · {link.medium} · {link.content}</bdi>
          <span className="block text-[#D1D5DB]">{destinations[link.path]}</span>
          <p dir="ltr" className="mt-1 break-all select-all text-[#E6C672]">{learningCampaignUrl(link, lang)}</p>
        </li>)}</ul>
      </details>)}
    </details>
  </>;
}

export default async function LearningInterestInbox({ params }: { params: Promise<{ locale: string }> }) {
  const { locale } = await params;
  const language = locale === "ar" ? "ar" : "en";
  const isAr = language === "ar";
  const user = await getCurrentSessionUserForAuthorization();
  if (!user) redirect(`/${language}/login?redirectTo=${encodeURIComponent(`/${language}/admin/learning-interest`)}`);
  if (user.disabled || !hasRole(user, "owner")) redirect(`/${language}/usdt-exchange`);

  let rows: LearningInterest[] = [];
  let unavailable = false;
  try { rows = await readLearningInterests(); } catch { unavailable = true; }

  return <section className="section-container page-shell">
    <div className="mx-auto max-w-4xl space-y-6">
      <p className="section-label">{isAr ? "خاص بالمالك" : "Owner only"}</p>
      <h1 className="page-title">{isAr ? "استفسارات ICT Mentorship" : "ICT Mentorship Enquiries"}</h1>
      <p className="page-subtitle">{isAr ? "هذه طلبات اهتمام، وليست حجوزات أو طلابًا مؤكّدين. البريد مُدخل من صاحب الطلب ولم يُتحقق منه. يُعرض أحدث طلب لكل بريد، مع استبعاد الرسائل المصنفة مزعجة." : "These are interest enquiries, not confirmed bookings or students. Email addresses are self-reported and unverified. The latest enquiry per email is shown, excluding messages marked as spam."}</p>
      <div className="flex flex-wrap gap-4 text-sm text-[#C9A227]">
        <Link href="/admin/alpha-exchange" className="underline underline-offset-4">{isAr ? "لوحة المالك" : "Owner Dashboard"}</Link>
        <Link href="/learn-with-mark" className="underline underline-offset-4">{isAr ? "صفحة الاستفسار · تتطلب تسجيل الدخول" : "Enquiry page · sign-in required"}</Link>
        <a href={`/${language}/admin/learning-interest`} className="underline underline-offset-4">{isAr ? "تحديث القائمة" : "Refresh List"}</a>
      </div>
      <LearningInformationReply locale={language} />
      <SharingLinks language={language} />
      {unavailable ? <p role="alert" className="rounded-2xl border border-red-500/30 p-5">{isAr ? "تعذّر تحميل الطلبات الآن. أعد تحميل الصفحة؛ هذا لا يعني أن القائمة فارغة." : "Enquiries could not be loaded. Reload this page; this does not mean the list is empty."}</p> : <>
        <p className="text-sm text-[#D1D5DB]">{isAr ? `عدد عناوين البريد المختلفة: ${rows[0]?.total ?? 0}. تظهر أحدث 100 نتيجة كحد أقصى.` : `Distinct email addresses: ${rows[0]?.total ?? 0}. Up to the latest 100 entries are shown.`}</p>
        {rows.length === 0 ? <p>{isAr ? "لا توجد طلبات اهتمام محفوظة بعد." : "No saved learning enquiries yet."}</p> : rows.map(row => {
          const campaign = learningCampaignLink(row.campaign_link_id);
          return <article key={row.id} className="space-y-3 rounded-2xl border border-white/10 bg-[#0B0B0B]/90 p-5">
          <h2 className="break-words text-lg font-semibold">{row.name}</h2>
          <p className="break-all text-sm"><span dir="ltr">{row.email}</span></p>
          <p className="text-xs text-[#D1D5DB]">{new Date(row.created_at).toLocaleString(isAr ? "ar-IL" : "en-GB", { timeZone: "Asia/Jerusalem" })} · {isAr ? "بتوقيت إسرائيل" : "Israel time"}</p>
          <p className="text-xs text-[#C9A227]">{isAr ? "رابط الحملة: " : "Campaign link: "}{campaign ? <span dir="ltr">{campaign.source} · {campaign.medium} · {campaign.content}</span> : (isAr ? "غير معروف" : "Unknown")}</p>
          <p className="whitespace-pre-wrap break-words text-sm leading-7 text-[#D1D5DB]">{row.message}</p>
        </article>; })}
      </>}
    </div>
  </section>;
}

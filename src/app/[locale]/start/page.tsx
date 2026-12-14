import { GuideShare } from "@/components/seo/guide-share";
import { BRAND_OFFICIAL_SOCIALS } from "@/lib/brand";
import NextLink from "next/link";
import { currencyText } from "@/components/ui/currency-text";
import { Link } from "@/i18n/navigation";
import { buildFaqSchema, buildPageMetadata, serializeJsonLd } from "@/lib/seo";
import { buttonVariants } from "@/components/ui/button";
import { buildBreadcrumbSchema } from "@/lib/seo-breadcrumb";
import { PublicDiscoveryBreadcrumbs } from "@/components/seo/public-discovery-breadcrumbs";
import { LearningNextStep } from "@/components/academy/learning-next-step";

export async function generateMetadata({ params }: { params: Promise<{ locale: string }> }) {
  const { locale } = await params;
  const isAr = locale === "ar";
  return buildPageMetadata({
    locale: isAr ? "ar" : "en",
    title: isAr ? "دليل تعلم التداول وUSDT" : "Trading Education & USDT Guide",
    description: isAr
      ? "تعلّم أساسيات التداول مجانًا بالعربية أو الإنجليزية، وتعرّف على سوق USDT مقابل الشيكل وخطوات التعامل عبر Alpha Traders."
      : "Learn trading foundations for free in Arabic or English, and discover the USDT/ILS marketplace and how to get started with Alpha Traders.",
    path: "/start",
  });
}

export default async function StartPage({ params }: { params: Promise<{ locale: string }> }) {
  const { locale } = await params;
  const isAr = locale === "ar";
  const faqs = isAr ? [
    { question: "ما هو Alpha Traders Academy & Exchange؟", answer: "منصة تجمع بين تعليم التداول المنظم ومسار عام لاكتشاف سوق P2P لصفقات USDT مقابل ILS." },
    { question: "من أين أبدأ إذا أردت تعلم التداول؟", answer: "ابدأ من دليل تعلم التداول المجاني. للدخول إلى الدروس وحفظ التقدم يلزم حساب وبريد إلكتروني مؤكد." },
    { question: "تعلّمت سابقًا وبدي أشتغل على التطبيق، من وين أبدأ؟", answer: "سجّل الدخول لاستكشاف ICT Mentorship مع مارك. الصفحة بتوضح المنهج والرسوم وحالة استقبال الاستفسارات، وفيها شرحه الأصلي. ما لازم تكمّل الدورة المجانية حتى تتعرّف على البرنامج أو تستفسر." },
    { question: "من أين أبدأ إذا أردت USDT مقابل ILS؟", answer: "ابدأ من دليل USDT/ILS العام، ثم سجّل الدخول لاستخدام وظائف السوق وفق صلاحيات حسابك ومتطلبات المنصة." },
  ] : [
    { question: "What is Alpha Traders Academy & Exchange?", answer: "It combines structured trading education with public discovery information for a P2P USDT/ILS marketplace workflow." },
    { question: "Where should I start if I want to learn trading?", answer: "Start with the free trading education guide. Lesson access and saved progress require an account with a verified email." },
    { question: "I have studied before and want help applying it. Where should I start?", answer: "Sign in to explore ICT Mentorship with Mark. The page explains the curriculum, tuition and enquiry availability, with his original recording. Completing the free course is not required to explore the programme or enquire." },
    { question: "Where should I start if I want USDT for ILS?", answer: "Start with the public USDT/ILS guide, then sign in to use marketplace functions according to your account permissions and platform requirements." },
  ];
  const faqSchema = buildFaqSchema({ locale: isAr ? "ar" : "en", path: "/start", faqs });
  const breadcrumbSchema = buildBreadcrumbSchema({
    locale: isAr ? "ar" : "en",
    items: [
      { name: isAr ? "الرئيسية" : "Home", path: "" },
      { name: isAr ? "ابدأ" : "Start", path: "/start" },
    ],
  });

  return <section className="section-container page-shell">
    <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: serializeJsonLd(faqSchema) }} />
    <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: serializeJsonLd(breadcrumbSchema) }} />
    <div className="mx-auto max-w-5xl space-y-8">
      <PublicDiscoveryBreadcrumbs locale={isAr ? "ar" : "en"} items={breadcrumbSchema.itemListElement} />
      <div className="space-y-4">
        <p className="section-label">Alpha Traders Academy & Exchange</p>
        <h1 className="page-title">{isAr ? "من أين تريد أن تبدأ؟" : "What would you like to learn?"}</h1>
        <p className="page-subtitle">{isAr ? "استكشف الأدلة المجانية قبل تسجيل الدخول. لا تحتاج إلى إيداع أو محفظة." : "Read the free guides before signing in. No deposit or wallet required."}</p>
        <div className="grid grid-cols-2 gap-3 text-center text-sm font-semibold sm:grid-cols-4">
          {[
            ["/crypto-for-beginners", isAr ? "أساسيات العملات" : "Crypto basics"],
            ["/learn-trading-free", isAr ? "دورة التداول" : "Free course"],
            ["/buy-usdt-israel", isAr ? "شراء USDT" : "Buy USDT guide"],
            ["/sell-usdt-israel", isAr ? "بيع USDT" : "Sell USDT guide"],
          ].map(([href, label]) => <Link key={href} href={href} className="flex min-h-14 items-center justify-center rounded-xl border border-[#E6C672]/40 bg-[#E6C672]/5 p-2 text-[#F4DF9B] hover:bg-[#E6C672]/15">{label}</Link>)}
        </div>
        <div dir="rtl" lang="he" className="flex flex-wrap gap-x-5 text-sm text-[#E6C672] underline underline-offset-4">
          <NextLink prefetch={false} href="/he/crypto-for-beginners" className="py-3">קריפטו למתחילים</NextLink>
          <NextLink prefetch={false} href="/he/buy-usdt-israel" className="py-3">קניית USDT</NextLink>
          <NextLink prefetch={false} href="/he/sell-usdt-israel" className="py-3">מכירת USDT</NextLink>
        </div>
      </div>
      <div className="grid gap-4 md:grid-cols-2">
        <div className="rounded-3xl border border-[#C9A227]/30 bg-[#0B0B0B]/90 p-6">
          <p className="text-sm font-semibold text-[#C9A227]">Alpha Traders Academy</p>
          <h2 className="mt-2 text-2xl font-semibold">{isAr ? "تعلم التداول مجانًا" : "Learn Trading for Free"}</h2>
          <p className="mt-3 text-sm leading-7 text-[#D1D5DB]">{isAr ? "استكشف أساسيات الشموع والنماذج والدعم والمقاومة وبنية السوق وإدارة المخاطر وعلم النفس." : "Explore candlesticks, chart patterns, support and resistance, market structure, risk management and trading psychology."}</p>
          <Link href="/learn-trading-free" className={buttonVariants({ className: "mt-5" })}>{isAr ? "استكشف المسار المجاني" : "Explore the Free Path"}</Link>
        </div>
        <div className="rounded-3xl border border-[#6CAEFF]/30 bg-[#0B0B0B]/90 p-6">
          <p className="text-sm font-semibold text-[#93C5FD]">{currencyText("Alpha Exchange · USDT / ILS")}</p>
          <h2 className="mt-2 text-2xl font-semibold">{currencyText(isAr ? "استكشف سوق USDT / ILS" : "Explore the USDT / ILS Marketplace")}</h2>
          <p className="mt-3 text-sm leading-7 text-[#D1D5DB]">{isAr ? "تعرف على مسار P2P والبائعين المعتمدين وطرق الدفع وإشارات الثقة قبل تسجيل الدخول." : "Understand the P2P workflow, approved sellers, payment methods and trust signals before signing in."}</p>
          <Link href="/buy-usdt-israel" className={buttonVariants({ variant: "secondary", className: "mt-5" })}>{currencyText(isAr ? "دليل USDT / ILS" : "USDT / ILS Guide")}</Link>
        </div>
      </div>
      <section className="space-y-3 rounded-3xl border border-white/10 bg-[#0B0B0B]/90 p-5 sm:p-6">
        <h2 className="text-xl font-semibold">{isAr ? "تابع مارك وشارك الأدلة" : "Follow Mark and share the guides"}</h2>
        <div className="flex flex-wrap gap-x-5 text-[#E6C672] underline underline-offset-4">
          <a href={BRAND_OFFICIAL_SOCIALS[0]} rel="noopener noreferrer" target="_blank" dir="ltr" className="py-2">Instagram · @mark_jozen</a>
          <a href={BRAND_OFFICIAL_SOCIALS[1]} rel="noopener noreferrer" target="_blank" dir="ltr" className="py-2">TikTok · @mark_jozen</a>
          <Link className="py-2" href="/community">{isAr ? "المجتمع" : "Community"}</Link>
        </div>
        <p className="text-sm leading-6 text-gray-300">{isAr ? "استخدم الحسابات للتعلّم فقط. لا ترسل أموالًا أو بيانات محفظتك عبر الرسائل الخاصة. أبقِ الصفقة وأدلتها داخل غرفة التداول الرسمية." : "Use social channels for learning. Never send money or wallet secrets by private message. Keep trade communication and evidence in the official Trade Room."}</p>
        <GuideShare locale={isAr ? "ar" : "en"} slug="start" title={isAr ? "أدلة Alpha Traders المجانية" : "Free guides from Alpha Traders"} />
      </section>
      <LearningNextStep locale={locale} />
      <div className="grid gap-4 md:grid-cols-3">
        {[
          {
            title: isAr ? "تعليم واضح قبل التطبيق" : "Education before execution",
            text: isAr ? "ابدأ بالمفاهيم وإدارة المخاطر والانضباط قبل الانتقال إلى أي تطبيق عملي." : "Start with concepts, risk management and discipline before moving into practical execution.",
          },
          {
            title: isAr ? "سوق P2P بمراحل واضحة" : "Structured P2P workflow",
            text: isAr ? "استكشف كيف تعمل العروض والبائعون المعتمدون وغرفة التداول قبل فتح أي طلب." : "Understand listings, approved sellers and the Trade Room flow before opening a request.",
          },
          {
            title: isAr ? "بداية بخطوات واضحة" : "A clear way to get started",
            text: isAr ? "استكشف أولًا، ثم أنشئ حسابًا وأكّد بريدك للدروس وحفظ تقدّمك. استخدام السوق يخضع لمتطلبات التحقق والأهلية الموضحة في المنصة." : "Explore first, then create an account and verify your email for lessons and saved progress. Marketplace access follows the verification and eligibility requirements shown on the platform.",
          },
        ].map((item) => (
          <div key={item.title} className="rounded-2xl border border-white/10 bg-[#0B0B0B]/90 p-5">
            <h2 className="font-semibold text-white">{currencyText(item.title)}</h2>
            <p className="mt-2 text-sm leading-7 text-[#D1D5DB]">{currencyText(item.text)}</p>
          </div>
        ))}
      </div>
      <div id="faq" className="rounded-3xl border border-white/10 bg-[#0B0B0B]/90 p-6">
        <h2 className="text-xl font-semibold">{isAr ? "أسئلة البداية" : "Getting started FAQ"}</h2>
        <div className="mt-4 space-y-4">{faqs.map((faq) => <div key={faq.question}><h3 className="font-semibold">{currencyText(faq.question)}</h3><p className="mt-1 text-sm leading-7 text-[#D1D5DB]">{currencyText(faq.answer)}</p></div>)}</div>
      </div>
    </div>
  </section>;
}

import NextLink from "next/link";
import { brandText, currencyText } from "@/components/ui/currency-text";
import Image from "next/image";
import { ArrowDown, ArrowLeft, ArrowRight, Brain, CheckCircle2, Coins, Play, PlayCircle, ShieldCheck, Target } from "lucide-react";
import { getTranslations } from "next-intl/server";
import { Link } from "@/i18n/navigation";
import { cn } from "@/lib/utils";
import { courseSource } from "@/data/course-source";
import { courses, lessons } from "@/lib/content";
import { buttonVariants } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { TrustBar } from "@/components/sections/home/trust-bar";
import { HomepageStats } from "@/components/sections/home/homepage-stats";
import { FounderPreview } from "@/components/sections/home/founder-preview";
import { AlphaMarketCenter } from "@/components/market/alpha-market-center";
import { formatAcademyLevel } from "@/lib/academy-localization";
import { PropGuidePromo } from "@/components/prop-firms/firm-directory";

export async function HomePage({
  isAuthenticated,
  locale,
}: {
  isAuthenticated: boolean;
  locale: "ar" | "en";
}) {
  const t = await getTranslations({ locale, namespace: "home" });
  const isRtl = locale === "ar";
  const academyHref = isAuthenticated ? "/academy" : `/login?redirectTo=${encodeURIComponent(`/${locale}/academy`)}`;
  const exchangeHref = isAuthenticated ? "/usdt-exchange" : `/login?redirectTo=${encodeURIComponent(`/${locale}/usdt-exchange`)}`;
  const latestLessons = lessons.slice(0, 2);
  const primaryCourse = courses[0];
  const primaryCourseValue = primaryCourse ? courseSource.courseBySlug[primaryCourse.slug as keyof typeof courseSource.courseBySlug] : null;
  const learningCards = courseSource.homepage.learnCards;
  const visualShowcase = courseSource.homepage.visualShowcase;
  const getLessonIcon = (slug: string) => {
    if (slug.includes("support")) return <ShieldCheck className="h-4 w-4 text-[#C9A227]" />;
    if (slug.includes("chart-patterns")) return <Brain className="h-4 w-4 text-[#C9A227]" />;
    if (slug.includes("full-strategy")) return <Target className="h-4 w-4 text-[#C9A227]" />;
    if (slug.includes("trendline")) return <ArrowRight className="h-4 w-4 text-[#C9A227]" />;
    return <PlayCircle className="h-4 w-4 text-[#C9A227]" />;
  };

  return (
    <div className="alpha-home space-y-16 py-10 md:space-y-20 md:py-14">
      <section className="section-container">
        <div className="alpha-home-hero relative min-h-[430px] overflow-hidden rounded-3xl border border-white/10 bg-[#0a0a0a] md:min-h-[520px]">
          <div className="alpha-reveal-fade absolute inset-0">
            <Image
              src="/images/hero/hero-trading-office.webp"
              alt={isRtl ? "مساحة عمل التداول في Alpha Traders" : "Alpha Traders cinematic workspace"}
              fill
              priority
              // Already a 107 KiB WebP. Serve it directly so viewport changes
              // cannot block navigation on an unnecessary runtime conversion.
              unoptimized
              sizes="(min-width: 1280px) 1280px, 100vw"
              className="object-cover object-[30%_center] md:object-center"
            />
          </div>
          <div className="pointer-events-none absolute inset-0 bg-[rgba(0,0,0,0.5)]" />
          <div className="pointer-events-none absolute inset-0 [background:radial-gradient(circle_at_left_center,rgba(0,0,0,0.12),rgba(0,0,0,0.48),rgba(0,0,0,0.72))]" />
          <div className="pointer-events-none absolute inset-0 shadow-[inset_0_0_120px_rgba(0,0,0,0.38)]" />
          <div className="pointer-events-none absolute inset-0 hidden md:block">
            {[12, 30, 48, 64, 80].map((left, index) => (
              <span
                key={left}
                className="alpha-home-particle absolute h-1 w-1 rounded-full bg-[#C9A227]/40"
                style={{ left: `${left}%`, top: `${26 + index * 10}%`, animationDuration: `${4 + index * 0.45}s`, animationDelay: `${index * 0.3}s` }}
              />
            ))}
          </div>
          <div className="relative z-10 grid min-h-[430px] content-start gap-8 p-7 md:min-h-[520px] md:grid-cols-2 md:p-12">
            <div className="hidden md:block" />
            <div className={`alpha-reveal-rise max-w-3xl self-start pt-4 md:pt-8 ${isRtl ? "md:ms-auto md:text-right" : "md:me-auto md:text-left"}`}>
              <div className="mb-5 inline-flex items-center gap-2 rounded-full border border-white/20 bg-black/25 px-3 py-1.5 text-[11px] uppercase tracking-[0.2em] text-[#C9A227]">
                <Image
                  src="/images/brand/alpha-traders-logo.webp"
                  alt={isRtl ? "شعار Alpha Traders للأكاديمية والسوق" : "Alpha Traders Academy & Exchange logo"}
                  width={40}
                  height={40}
                  style={{ width: 40, height: 40 }}
                  className="rounded-xl object-cover shadow-[0_4px_12px_rgba(0,0,0,0.35)]"
                />
                <span>{currencyText(t("badge"))}</span>
              </div>
              <h1 className="text-4xl font-semibold leading-tight md:text-6xl md:leading-[1.08]">
                {currencyText(t("headlineLine1"))}
                <br />
                {currencyText(t("headlineLine2"))}
              </h1>
              <p className={`mt-4 max-w-xl text-base leading-relaxed text-white/85 md:text-lg ${isRtl ? "md:ms-auto" : ""}`}>{currencyText(t("subheadline"))}</p>
              <div className={`alpha-reveal-fade alpha-delay-2 mt-8 flex flex-wrap gap-3 ${isRtl ? "md:justify-end" : "md:justify-start"}`}>
                <Link href={academyHref} className={cn(buttonVariants(), "gap-2")}>
                    {currencyText(t("startLearning"))}
                    {isRtl ? <ArrowLeft className="h-4 w-4" /> : <ArrowRight className="h-4 w-4" />}
                  </Link>
                <Link
                  href="/founder#founder-video"
                  aria-label={isRtl ? "شاهد فيديو مؤسس Alpha Traders" : "Watch the Alpha Traders founder video"}
                  className="group inline-flex min-h-12 items-center gap-3 rounded-full bg-gradient-to-b from-[#FF3B30] via-[#E53935] to-[#C62828] px-5 py-2.5 text-sm font-semibold text-white shadow-[0_12px_28px_rgba(198,40,40,0.34)] transition-all duration-300 hover:-translate-y-0.5 hover:from-[#FF5247] hover:via-[#F0443E] hover:to-[#D32F2F] hover:shadow-[0_18px_34px_rgba(229,57,53,0.42)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/85 focus-visible:ring-offset-2 focus-visible:ring-offset-black md:min-h-[48px] md:px-6 md:text-base"
                >
                  <span className="flex h-9 w-9 items-center justify-center rounded-full bg-[#D32F2F] shadow-[inset_0_1px_0_rgba(255,255,255,0.18),0_6px_14px_rgba(0,0,0,0.26)]">
                    <Play className="ms-0.5 h-4.5 w-4.5 fill-white text-white" aria-hidden="true" />
                  </span>
                  <span>{currencyText(t("watchIntro"))}</span>
                </Link>
                <Link
                  href={exchangeHref}
                  className="group relative inline-flex h-11 items-center justify-center overflow-hidden rounded-full border border-[#6CAEFF]/45 bg-gradient-to-r from-[#1B60ED]/85 via-[#2A7BFF]/80 to-[#3A9DFF]/75 px-6 text-sm font-semibold text-white shadow-[0_10px_26px_rgba(36,121,255,0.34)] backdrop-blur-xl transition-all duration-300 hover:-translate-y-0.5 hover:shadow-[0_16px_36px_rgba(36,121,255,0.5)]"
                >
                  <span className="relative z-10">{currencyText(t("exploreExchange"))}</span>
                  <span className="pointer-events-none absolute inset-y-0 -left-1/3 w-1/3 -skew-x-12 bg-gradient-to-r from-transparent via-white/30 to-transparent opacity-0 transition duration-700 group-hover:left-[120%] group-hover:opacity-100" />
                </Link>
              </div>
              <p className="mt-4 text-sm leading-7 text-white/85">{isRtl ? "تعلّمت سابقًا وبدك تشتغل على التطبيق؟ " : "Studied before and want to work on applying it? "}<Link href="/learn-with-mark" className="inline-flex min-h-11 items-center text-[#E5CA77] underline underline-offset-4">{isRtl ? "تعرّف على ICT Mentorship مع مارك" : "Explore ICT Mentorship with Mark"}</Link></p>
            </div>
          </div>
        </div>
      </section>

      {!isAuthenticated ? <section className="section-container">
        <div className="flex flex-col gap-3 rounded-2xl border border-white/10 bg-[#0B0B0B]/80 p-5 md:flex-row md:items-center md:justify-between">
          <div>
            <p className="text-sm font-semibold text-white">{isRtl ? "جديد في Alpha Traders؟" : "New to Alpha Traders?"}</p>
            <div className="mt-1 flex flex-wrap gap-x-5 text-sm text-[#E5CA77] underline underline-offset-4">
              <Link className="inline-flex min-h-11 items-center" href="/buy-usdt-israel">{isRtl ? "قارن تكلفة شراء USDT" : "Compare USDT costs"}</Link>
              <Link className="inline-flex min-h-11 items-center" href="/sell-usdt-israel">{isRtl ? "دليل البيع" : "Seller guide"}</Link>
              <Link className="inline-flex min-h-11 items-center" href="/learn-trading-free">{isRtl ? "دورة مجانية" : "Free trading course"}</Link>
            </div>
          </div>
          <NextLink prefetch={false} href="/he/crypto-for-beginners" lang="he" dir="rtl" className="text-sm text-[#E5CA77] underline underline-offset-4">קריפטו למתחילים בעברית</NextLink>
          <Link href="/start" className={cn(buttonVariants({ variant: "secondary" }), "shrink-0")}>
            {isRtl ? "ابدأ من هنا" : "Start Here"}
          </Link>
        </div>
      </section> : null}

      <TrustBar />

      <PropGuidePromo locale={locale} />

      <HomepageStats />

      <section className="section-container">
        <AlphaMarketCenter locale={isRtl ? "ar" : "en"} showCta />
      </section>

      <FounderPreview />

      <section className="section-container">
        <Card className="surface-panel overflow-hidden bg-[#0A0A0A]/92">
          <CardContent className="p-6 md:p-8">
            <div className={`max-w-3xl ${isRtl ? "md:ms-auto md:text-right" : "md:text-left"}`}>
              <p className="section-label">{isRtl ? "اختر المسار" : "Choose your path"}</p>
              <h2 className="section-heading mt-2 md:text-4xl">
                {isRtl ? "ما الذي تبحث عنه اليوم؟" : "What are you here for today?"}
              </h2>
              <p className="mt-3 text-sm leading-7 text-[#9CA3AF] md:text-base">
                {currencyText(isRtl
                  ? "تعلّم التداول مجانًا. اشترِ وبِع USDT مع بائعين معتمدين."
                  : "Learn trading for free. Buy and sell USDT with approved sellers.")}
              </p>
            </div>

            <div className="mt-6 grid gap-4 lg:grid-cols-2">
              <div>
                <Card className="h-full border-white/10 bg-[#0B0B0B]/95 transition duration-300 hover:-translate-y-1 hover:border-[#C9A227]/30 hover:shadow-[0_22px_60px_rgba(0,0,0,0.35)]">
                  <CardHeader>
                    <CardDescription className="text-[#C9A227]">🎓 Alpha Academy</CardDescription>
                    <CardTitle>{isRtl ? "تعلّم قبل أن تتداول" : "Learn before you trade."}</CardTitle>
                  </CardHeader>
                  <CardContent className="space-y-4">
                    <p className="text-sm leading-7 text-[#9CA3AF]">
                      {isRtl
                        ? "دروس مجانية في هيكل السوق وعلم النفس وإدارة المخاطر."
                        : "Free lessons in market structure, psychology, and risk management."}
                    </p>
                    <div className="flex flex-wrap gap-2 text-xs text-[#D1D5DB]">
                      {(isRtl
                        ? ["مناسب للمبتدئين", "دروس متقدمة", "مجتمع", "تعليم احترافي"]
                        : ["Beginner Friendly", "Advanced Lessons", "Community", "Professional Education"]
                      ).map((item) => (
                        <span key={item} className="rounded-full border border-white/10 bg-white/[0.03] px-3 py-1">
                          {currencyText(item)}
                        </span>
                      ))}
                    </div>
                    <Link href={academyHref} className={cn(buttonVariants(), "gap-2")}>
                        {isRtl ? "ابدأ التعلم" : "Start Learning"}
                        {isRtl ? <ArrowLeft className="h-4 w-4" /> : <ArrowRight className="h-4 w-4" />}
                      </Link>
                  </CardContent>
                </Card>
              </div>

              <div>
                <Card className="h-full border-[#6CAEFF]/30 bg-[#0B0B0B]/95 transition duration-300 hover:-translate-y-1 hover:border-[#6CAEFF]/50 hover:shadow-[0_22px_60px_rgba(17,87,188,0.25)]">
                  <CardHeader>
                    <CardDescription className="text-[#93C5FD]">💵 Alpha Exchange</CardDescription>
                    <CardTitle>{currencyText(isRtl ? "شراء وبيع USDT مع بائعين معتمدين" : "Buy and Sell USDT with Approved Sellers.")}</CardTitle>
                  </CardHeader>
                  <CardContent className="space-y-4">
                    <p className="text-sm leading-7 text-[#9CA3AF]">
                      {currencyText(isRtl
                        ? "قارن البائعين المعتمدين وأدِر صفقتك في مكان واحد."
                        : "Compare approved sellers and manage your trade in one place.")}
                    </p>
                    <div className="flex flex-wrap gap-2 text-xs text-[#D1D5DB]">
                      {(isRtl
                        ? ["بائعون معتمدون", "نقاط ثقة", "تقييمات", "مسار صفقات مسجل", "موافقة المالك"]
                        : ["Approved Sellers", "Trust Score", "Reviews", "Recorded Trade Flow", "Owner Approval"]
                      ).map((item) => (
                        <span key={item} className="rounded-full border border-white/10 bg-white/[0.03] px-3 py-1">
                          {currencyText(item)}
                        </span>
                      ))}
                    </div>
                    <Link
                        href={exchangeHref}
                        className={cn(buttonVariants(), "group relative overflow-hidden border border-[#6CAEFF]/45 bg-gradient-to-r from-[#1B60ED]/85 via-[#2A7BFF]/80 to-[#3A9DFF]/75 font-semibold text-white shadow-[0_10px_26px_rgba(36,121,255,0.34)] backdrop-blur-xl transition-all duration-300 hover:-translate-y-0.5 hover:shadow-[0_16px_36px_rgba(36,121,255,0.5)]")}
                      >
                        <span className="relative z-10">{isRtl ? "ادخل البورصة" : "Enter Exchange"}</span>
                        <span className="pointer-events-none absolute inset-y-0 -left-1/3 w-1/3 -skew-x-12 bg-gradient-to-r from-transparent via-white/30 to-transparent opacity-0 transition duration-700 group-hover:left-[120%] group-hover:opacity-100" />
                      </Link>
                  </CardContent>
                </Card>
              </div>
            </div>

            <div className="mt-6 grid gap-3 md:grid-cols-3">
              <div className="rounded-2xl border border-white/10 bg-black/20 p-4">
                <p className="text-xs uppercase tracking-[0.14em] text-[#9CA3AF]">{isRtl ? "مسار المشتري" : "Buyer Journey"}</p>
                <p className="mt-2 text-xs leading-6 text-[#D1D5DB]">
                  {isRtl
                    ? "قارن البائعين، أرسل طلبًا، ثم اتبع خطوات الصفقة."
                    : "Compare sellers, send a request, then follow the trade steps."}
                </p>
              </div>
              <div className="rounded-2xl border border-white/10 bg-black/20 p-4">
                <p className="text-xs uppercase tracking-[0.14em] text-[#9CA3AF]">{isRtl ? "مسار البائع" : "Seller Journey"}</p>
                <p className="mt-2 text-xs leading-6 text-[#D1D5DB]">
                  {isRtl
                    ? "احصل على الموافقة، أنشئ عرضًا، ثم ردّ على المشترين."
                    : "Get approved, create a listing, then respond to buyers."}
                </p>
              </div>
              <div className="rounded-2xl border border-white/10 bg-black/20 p-4">
                <p className="text-xs uppercase tracking-[0.14em] text-[#9CA3AF]">{isRtl ? "عمولات التداول" : "Trading fees"}</p>
                <p className="commission-notice mt-2 text-xs leading-6 text-[#D1D5DB]">
                  {isRtl
                    ? "تستحق العمولة بعد إكمال الصفقة."
                    : "Commission is due after a completed trade."}
                </p>
                <p className="commission-notice mt-2 inline-flex items-center gap-1.5 text-xs text-[#C9A227]">
                  <Coins className="h-3.5 w-3.5" />
                  {currencyText(isRtl ? "الصفقات الجديدة: 1% على المشتري + 1% على البائع = 2% إجمالاً، تُدفع لألفا بعملة USDT." : "New trades: 1% buyer + 1% seller = 2% total, paid to Alpha in USDT.")}
                </p>
              </div>
            </div>
            <div className="mt-4 inline-flex items-center gap-2 rounded-full border border-[#C9A227]/30 bg-[#C9A227]/10 px-3 py-1 text-xs text-[#C9A227]">
              <CheckCircle2 className="h-3.5 w-3.5" />
              {brandText(isRtl
                ? "اختر التعلّم أو منصة التداول."
                : "Choose learning or the exchange.")}
            </div>
          </CardContent>
        </Card>
      </section>

      <section className="section-container">
        <div className={`mb-6 max-w-3xl ${isRtl ? "md:ms-auto md:text-right" : "md:text-left"}`}>
          <h2 className="section-heading">
            {brandText(locale === "ar" ? courseSource.homepage.learnTitleAr : courseSource.homepage.learnTitle)}
          </h2>
          <p className="mt-3 text-sm leading-7 text-[#9CA3AF] md:text-base">
            {brandText(locale === "ar" ? courseSource.homepage.learnSubtitleAr : courseSource.homepage.learnSubtitle)}
          </p>
        </div>
        <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-4">
          {learningCards.map((card, index) => {
            const stageLabel = locale === "ar" ? `المرحلة ${["الأولى", "الثانية", "الثالثة", "الرابعة"][index]}` : `Stage ${index + 1}`;
            const icon =
              index === 1 ? (
                <ShieldCheck className="h-5 w-5" />
              ) : index === 2 ? (
                <Brain className="h-5 w-5" />
              ) : (
                <Target className="h-5 w-5" />
              );

            return (
              <div key={card.title} className="flex flex-col">
                <Link href={card.href} className="group h-full">
                  <Card className="h-full overflow-hidden border-white/10 bg-[#0B0B0B]/90 transition duration-300 group-hover:-translate-y-1 group-hover:border-[#C9A227]/30 group-hover:shadow-[0_22px_60px_rgba(0,0,0,0.35)]">
                    {card.visualSrc ? (
                      <div className="relative aspect-[16/10] overflow-hidden border-b border-white/10 bg-black/30">
                        <Image
                          src={card.visualSrc}
                          alt={locale === "ar" ? card.visualTitleAr : card.visualTitle}
                          fill
                          sizes="(max-width: 768px) 100vw, (max-width: 1280px) 50vw, 25vw"
                          className="object-cover transition duration-500 group-hover:scale-[1.03]"
                        />
                        <div className="absolute inset-0 bg-gradient-to-t from-[#050505] via-[#050505]/35 to-transparent" />
                      </div>
                    ) : (
                      <div className={`flex items-center justify-between border-b border-white/10 px-6 py-5 ${isRtl ? "flex-row-reverse" : ""}`}>
                        <span className="text-xs uppercase tracking-[0.24em] text-[#C9A227]">{brandText("Alpha Traders")}</span>
                        <span className="rounded-full border border-[#C9A227]/20 bg-[#C9A227]/10 p-2 text-[#C9A227]">{icon}</span>
                      </div>
                    )}
                    <CardHeader className="space-y-3">
                      <CardDescription className="text-[#C9A227]">{currencyText(stageLabel)}</CardDescription>
                      <CardTitle className="text-xl">{locale === "ar" ? card.titleAr : card.title}</CardTitle>
                    </CardHeader>
                    <CardContent className="space-y-4">
                      <p className="text-sm leading-7 text-[#9CA3AF]">{locale === "ar" ? card.bodyAr : card.body}</p>
                      <div className="flex flex-wrap gap-2">
                        {(locale === "ar" ? card.topicsAr : card.topics).map((topic) => (
                          <span key={topic} className="rounded-full border border-white/10 bg-white/[0.03] px-3 py-1 text-xs text-[#D1D5DB]">
                            {topic}
                          </span>
                        ))}
                      </div>
                      <span className="inline-flex text-sm text-[#C9A227] transition group-hover:translate-x-0.5 group-hover:underline">
                        {locale === "ar" ? "استكشف هذا المسار" : "Explore this path"}
                      </span>
                    </CardContent>
                  </Card>
                </Link>
                {index < learningCards.length - 1 ? (
                  <div className="flex justify-center py-3 text-[#C9A227]/70 xl:hidden">
                    <ArrowDown className="h-5 w-5" />
                  </div>
                ) : null}
              </div>
            );
          })}
        </div>
        <div className={`mt-8 flex flex-col items-start gap-4 rounded-3xl border border-white/10 bg-[#090909]/80 p-6 ${isRtl ? "md:items-end md:text-right" : "md:text-left"}`}>
          <p className="text-sm leading-7 text-[#D1D5DB]">
            {brandText(locale === "ar"
              ? "ابدأ رحلتك التعليمية خطوة بخطوة داخل Alpha Traders Academy"
              : "Start your learning journey step by step inside Alpha Traders Academy.")}
          </p>
          <Link href="/academy" className={buttonVariants()}>
            {locale === "ar" ? "ابدأ التعلم" : "Start Learning"}
          </Link>
        </div>
      </section>

      <section className="section-container">
        <div className={`mb-6 max-w-3xl ${isRtl ? "md:ms-auto md:text-right" : "md:text-left"}`}>
          <h2 className="section-heading">
            {brandText(locale === "ar" ? courseSource.homepage.visualCurriculumTitleAr : courseSource.homepage.visualCurriculumTitle)}
          </h2>
          <p className="mt-3 text-sm leading-7 text-[#9CA3AF] md:text-base">
            {brandText(locale === "ar" ? courseSource.homepage.visualCurriculumBodyAr : courseSource.homepage.visualCurriculumBody)}
          </p>
        </div>
        <div className="grid gap-4 md:grid-cols-2">
          {visualShowcase.map((item) => (
            <div key={item.src}>
              <Link href={item.href} className="group block h-full">
                <Card className="h-full overflow-hidden border-white/10 bg-[#0B0B0B]/90 transition duration-300 group-hover:-translate-y-1 group-hover:border-[#C9A227]/30 group-hover:shadow-[0_22px_60px_rgba(0,0,0,0.35)]">
                  <div className="relative aspect-[16/10] overflow-hidden border-b border-white/10 bg-black/30">
                    <Image
                      src={item.src}
                      alt={locale === "ar" ? item.titleAr : item.title}
                      fill
                      sizes="(max-width: 768px) 100vw, 50vw"
                      className="object-cover transition duration-500 group-hover:scale-[1.03]"
                    />
                    <div className="absolute inset-0 bg-gradient-to-t from-[#050505] via-[#050505]/30 to-transparent" />
                  </div>
                  <CardHeader>
                    <CardTitle>{locale === "ar" ? item.titleAr : item.title}</CardTitle>
                  </CardHeader>
                  <CardContent>
                    <p className="text-sm leading-7 text-[#9CA3AF]">{locale === "ar" ? item.captionAr : item.caption}</p>
                  </CardContent>
                </Card>
              </Link>
            </div>
          ))}
        </div>
      </section>

      <section className="section-container">
        <div className="mb-6">
          <h2 className="section-heading">{locale === "ar" ? "دروس مميزة" : "Featured Lessons"}</h2>
        </div>
        <div className="grid gap-4 md:grid-cols-2">
          {latestLessons.length === 0 ? (
            <Card className="col-span-full">
              <CardContent className="py-6 text-sm text-[#9CA3AF]">
                {locale === "ar" ? "لا توجد دروس متاحة حاليًا." : "No lessons available right now."}
              </CardContent>
            </Card>
          ) : latestLessons.map((lesson) => (
            <Card key={lesson.id} className="h-full">
              <CardHeader>
                <CardDescription>{lesson.durationMinutes} {locale === "ar" ? "دقيقة" : "min"}</CardDescription>
                <CardTitle>
                  <span className={`inline-flex items-center gap-2 ${isRtl ? "flex-row-reverse" : ""}`}>
                    {getLessonIcon(lesson.slug)}
                    <span>{currencyText(locale === "ar" ? lesson.titleAr : lesson.title)}</span>
                  </span>
                </CardTitle>
              </CardHeader>
              <CardContent>
                <p className="text-sm text-[#9CA3AF]">{currencyText(locale === "ar" ? lesson.descriptionAr : lesson.description)}</p>
                <Link href={`/lessons/${lesson.slug}`} className="mt-4 inline-flex min-h-11 items-center rounded-lg px-1 text-sm text-[#C9A227] hover:underline">
                  {locale === "ar" ? "ابدأ الدرس" : "Start lesson"}
                </Link>
              </CardContent>
            </Card>
          ))}
        </div>
        <div className="mt-6 flex justify-center">
          <Link href="/academy" className={buttonVariants({ variant: "secondary" })}>
            {locale === "ar" ? "استكشف جميع الدروس" : "Explore All Lessons"}
          </Link>
        </div>
      </section>

      <section className="section-container">
        <Card className="surface-panel overflow-hidden bg-[#090909] p-2">
          <CardContent className="relative grid gap-6 p-6 md:grid-cols-2 md:items-center">
            <div className="pointer-events-none absolute inset-0 opacity-25 [background:radial-gradient(circle_at_15%_25%,#C9A227_0,transparent_45%)]" />
            <div className="relative">
              <p className="section-label">{locale === "ar" ? "الخطوة التالية" : "Next Step"}</p>
              <h3 className="section-heading mt-2">{brandText(locale === "ar" ? "اختر مسارك داخل Alpha Traders" : "Choose Your Path Inside Alpha Traders")}</h3>
              <p className="mt-3 text-sm text-[#9CA3AF]">
                {primaryCourseValue
                  ? locale === "ar"
                    ? primaryCourseValue.startWhyAr
                    : primaryCourseValue.startWhy
                  : locale === "ar"
                    ? "المسار التعليمي مبني على التسلسل الحقيقي للدورة."
                    : "The learning path follows the real order of the course."}
              </p>
            </div>
            <div className={`relative flex flex-wrap gap-3 ${isRtl ? "md:justify-start" : "md:justify-end"}`}>
              <Link href={primaryCourse ? `/academy/${primaryCourse.slug}` : "/academy"} className={buttonVariants()}>
                {locale === "ar" ? "ابدأ التعلم" : "Start Learning"}
              </Link>
              <Link
                href={exchangeHref}
                className={cn(
                  buttonVariants(),
                  "group relative overflow-hidden border border-[#6CAEFF]/45 bg-gradient-to-r from-[#1B60ED]/85 via-[#2A7BFF]/80 to-[#3A9DFF]/75 font-semibold text-white shadow-[0_10px_26px_rgba(36,121,255,0.34)] backdrop-blur-xl transition-all duration-300 hover:-translate-y-0.5 hover:shadow-[0_16px_36px_rgba(36,121,255,0.5)]"
                )}
              >
                <span className="relative z-10">{locale === "ar" ? "ادخل إلى Alpha Exchange" : "Enter Alpha Exchange"}</span>
                <span className="pointer-events-none absolute inset-y-0 -left-1/3 w-1/3 -skew-x-12 bg-gradient-to-r from-transparent via-white/30 to-transparent opacity-0 transition duration-700 group-hover:left-[120%] group-hover:opacity-100" />
              </Link>
              <Link href="/contact" className={buttonVariants({ variant: "secondary" })}>
                {locale === "ar" ? "تواصل معنا" : "Contact Us"}
              </Link>
            </div>
          </CardContent>
        </Card>
      </section>

      <section className="section-container grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        {courses.length === 0 ? (
          <Card className="col-span-full">
            <CardContent className="py-6 text-sm text-[#9CA3AF]">
              {locale === "ar" ? "لا توجد مسارات متاحة حاليًا. تحقق مرة أخرى قريبًا." : "No learning tracks available right now. Please check back soon."}
            </CardContent>
          </Card>
        ) : courses.map((course) => (
          <Card key={course.id} className="h-full">
            <CardHeader>
              <CardDescription>{currencyText(formatAcademyLevel(course.level, locale === "ar" ? "ar" : "en"))}</CardDescription>
              <CardTitle>{currencyText(locale === "ar" ? course.titleAr : course.title)}</CardTitle>
            </CardHeader>
            <CardContent className="space-y-3">
              <p className="text-sm text-[#9CA3AF]">{currencyText(locale === "ar" ? course.summaryAr : course.summary)}</p>
              {courseSource.courseBySlug[course.slug as keyof typeof courseSource.courseBySlug] ? (
                <div className="space-y-1 text-xs text-[#D1D5DB]">
                  {(locale === "ar"
                    ? courseSource.courseBySlug[course.slug as keyof typeof courseSource.courseBySlug].valueAr
                    : courseSource.courseBySlug[course.slug as keyof typeof courseSource.courseBySlug].value
                  ).slice(0, 3).map((item) => (
                    <p key={item}>• {currencyText(item)}</p>
                  ))}
                </div>
              ) : null}
            </CardContent>
          </Card>
        ))}
      </section>
    </div>
  );
}

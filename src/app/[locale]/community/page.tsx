import { brandText, currencyText } from "@/components/ui/currency-text";
import { Link } from "@/i18n/navigation";
import { BRAND_OFFICIAL_SOCIALS } from "@/lib/brand";
import { getLocale } from "next-intl/server";
import Image from "next/image";
import { ArrowUpRight, MessageCircle, Music2, Users } from "lucide-react";
import { buildPageMetadata } from "@/lib/seo";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";

const WHATSAPP_COMMUNITY_URL = "https://chat.whatsapp.com/DoxDO1RHVkm87l1yj8YO4d?s=cl&p=i&ilr=4";
const [INSTAGRAM_PROFILE_URL, TIKTOK_PROFILE_URL] = BRAND_OFFICIAL_SOCIALS;

export async function generateMetadata({ params }: { params: Promise<{ locale: string }> }) {
  const { locale } = await params;
  return buildPageMetadata({
    locale: locale as "ar" | "en",
    title: locale === "ar" ? "مجتمع تعلم التداول في إسرائيل" : "Trading education community in Israel",
    description: locale === "ar"
      ? "جرّب قراءة شمعة أو مراجعة صفقة افتراضية، واعثر على قنوات Alpha Traders الرسمية على واتساب وإنستغرام وتيك توك. تعرّف على ما يجب إبقاؤه داخل غرفة التداول."
      : "Try a chart exercise or review a fictional trade with a friend. Find the official Alpha Traders WhatsApp, Instagram and TikTok links and learn what to keep private.",
    path: "/community",
  });
}

export default async function CommunityPage() {
  const locale = await getLocale();
  const isAr = locale === "ar";
  const items = [
    ["/learn-trading-free", isAr ? "اقرأ شمعة" : "Read a candle",
      isAr ? "أي سعرين تحتاج لحساب نسبة التغيّر؟ قارن إجابتك مع صديق." : "Which two prices give you the percentage change? Compare your answer with a friend."],
    ["/trading-journal", isAr ? "راجع صفقتين" : "Review two trades",
      isAr ? "هل التزم المتداول بالخطة؟ استعمل المثال الافتراضي واحتفظ ببياناتك لنفسك." : "Did the trader follow the plan? Use the fictional journal entries and keep your own records private."],
    ["/safety-trust", isAr ? "اختبر معلوماتك عن الأمان" : "Check a payment claim",
      isAr ? "لماذا لا تكفي لقطة شاشة لإثبات الدفع؟ راجع خطوات التحقق قبل تحويل USDT." : "Why is a screenshot insufficient proof of payment? Read the verification steps before sending USDT."],
  ];

  return (
    <section className="section-container page-shell">
      <h1 className="page-title">{isAr ? "المجتمع" : "Community"}</h1>
      <p className="page-subtitle">
        {isAr ? "اختر تمرينًا مجانيًا لمناقشته مع صديق أو مع مجتمع التعلّم." : "Choose a free exercise to discuss with a friend or the community."}
      </p>
      <div className="mt-6 grid gap-4 md:grid-cols-3">
        {items.map(([href, title, prompt]) => (
          <Card key={href} className="h-full hover:-translate-y-0.5">
            <CardHeader>
              <CardTitle className="text-lg"><Link href={href} className="text-[#E6C672] underline underline-offset-4">{title}</Link></CardTitle>
            </CardHeader>
            <CardContent className="text-sm text-[#9CA3AF]">
              {prompt}
            </CardContent>
          </Card>
        ))}
      </div>

      <div id="market-news" className="surface-panel mt-10 scroll-mt-28 p-5 md:p-8">
        <div className="grid gap-8 lg:grid-cols-[1.05fr_1fr]">
          <div className={`${isAr ? "lg:text-right" : "lg:text-left"}`}>
            <p className="mb-3 inline-flex items-center gap-2 rounded-full border border-[#25D366]/35 bg-[#25D366]/10 px-3 py-1 text-xs uppercase tracking-[0.2em] text-[#25D366]">
              <MessageCircle className="h-3.5 w-3.5" />
              WhatsApp
            </p>
            <h2 className="text-2xl font-semibold leading-tight md:text-3xl">
              {brandText(isAr ? "انضم إلى مجتمع Alpha Traders" : "Join the Alpha Traders Community")}
            </h2>
            <p className="mt-4 text-sm leading-7 text-[#9CA3AF] md:text-base">
              {currencyText(isAr
                ? "استخدم واتساب للأسئلة التعليمية. أبقِ تفاصيل الصفقة وإثباتات الدفع داخل غرفة التداول الرسمية. لا ترسل أموالًا أو كلمات استرداد بناءً على رسالة خاصة."
                : "Use WhatsApp for learning. Keep transaction details and payment evidence inside the official Trade Room. Never send money or recovery words in response to a private message.")}
            </p>

            <a
              href={WHATSAPP_COMMUNITY_URL}
              target="_blank"
              rel="noreferrer"
              className="mt-7 inline-flex min-h-11 max-w-full text-center items-center justify-center gap-2 rounded-full bg-[#25D366] px-6 text-sm font-medium text-black transition hover:-translate-y-0.5 hover:opacity-90"
            >
              {isAr ? "انضم إلى مجتمع الواتساب" : "Join the WhatsApp Community"}
              <ArrowUpRight className="h-4 w-4" />
            </a>
          </div>

          <div className="grid gap-3 sm:grid-cols-2">
            {[
              { src: "/images/hero/hero-trading-office.webp", altAr: "بيئة تداول احترافية", alt: "Professional trading environment" },
              { src: "/images/course-materials/webp/image32.webp", altAr: "نقاشات النماذج السعرية", alt: "Pattern discussion visual" },
              { src: "/images/course-materials/webp/image48.webp", altAr: "تحليل مستويات السوق", alt: "Market level analysis visual" },
              { src: "/images/course-materials/webp/image53.webp", altAr: "تأكيد الترندلاين", alt: "Trendline confirmation visual" },
            ].map((item) => (
              <div key={item.src} className="group relative overflow-hidden rounded-2xl border border-white/10 bg-black/30">
                <div className="relative aspect-[4/3]">
                  <Image
                    src={item.src}
                    alt={isAr ? item.altAr : item.alt}
                    fill
                    sizes="(max-width: 768px) 100vw, 40vw"
                    quality={75}
                    className="object-cover transition duration-500 group-hover:scale-[1.04]"
                  />
                  <div className="absolute inset-0 bg-gradient-to-t from-[#050505] via-[#050505]/20 to-transparent" />
                </div>
              </div>
            ))}
          </div>
        </div>

        <div className={`mt-6 rounded-2xl border border-[#C9A227]/20 bg-[#C9A227]/[0.06] p-4 text-sm leading-7 text-[#D1D5DB] ${isAr ? "md:text-right" : ""}`}>
          <div className={`inline-flex items-center gap-2 font-medium text-[#E5E7EB] ${isAr ? "flex-row-reverse" : ""}`}>
            <Users className="h-4 w-4 text-[#C9A227]" />
            {isAr ? "بيان ثقة المجتمع" : "Community Trust Note"}
          </div>
          <p className="mt-2">
            {currencyText(isAr
              ? "تم إنشاء المجتمع للأشخاص الراغبين بالتواصل مع متداولين آخرين والمشاركة في نقاشات تبادل USDT وحوارات السوق. المشاركة تهدف لتبادل الخبرة والمعلومات التعليمية فقط، بدون أي وعود بالأرباح أو ضمانات للمعاملات."
              : "This community is intended for people who want to connect with other traders and participate in USDT exchange discussions. It is built for educational sharing and peer conversations, without guarantees of profits, transactions, or outcomes.")}
          </p>
        </div>
      </div>

      <div className="surface-panel mt-8 p-5 md:p-8">
        <div className="grid gap-8 lg:grid-cols-[1fr_1.05fr]">
          <div className={`${isAr ? "lg:text-right" : "lg:text-left"}`}>
            <p className="mb-3 inline-flex items-center gap-2 rounded-full border border-white/20 bg-white/[0.03] px-3 py-1 text-xs uppercase tracking-[0.2em] text-white">
              <Music2 className="h-3.5 w-3.5 text-[#C9A227]" />
              TikTok
            </p>
            <h2 className="text-2xl font-semibold leading-tight md:text-3xl">
              {isAr ? "تابع رحلتنا على تيك توك" : "Follow Our Journey on TikTok"}
            </h2>
            <p className="mt-4 text-sm leading-7 text-[#9CA3AF] md:text-base">
              {brandText(isAr
                ? "تابع @mark_jozen للحصول على محتوى تداول، رؤى السوق، فيديوهات تعليمية، تحديثات المجتمع، ولمحات من كواليس Alpha Traders."
                : "Follow @mark_jozen for trading content, market insights, educational videos, community updates, and behind-the-scenes content from Alpha Traders.")}
            </p>

            <a href={INSTAGRAM_PROFILE_URL} target="_blank" rel="noopener noreferrer" dir="ltr"
              className="mt-2 inline-flex min-h-11 items-center gap-2 text-[#E6C672] underline underline-offset-4">
              Instagram · @mark_jozen <ArrowUpRight aria-hidden="true" size={16} />
            </a>
            <div className={`surface-panel-subtle mt-6 p-5 ${isAr ? "md:text-right" : ""}`}>
              <div className={`flex items-center justify-between flex-wrap gap-4 ${isAr ? "flex-row-reverse" : ""}`}>
                <div className={`inline-flex items-center gap-3 ${isAr ? "flex-row-reverse" : ""}`}>
                  <span className="inline-flex h-10 w-10 items-center justify-center rounded-full border border-white/20 bg-white/[0.04]">
                    <Music2 className="h-5 w-5 text-[#C9A227]" />
                  </span>
                  <div>
                    <p className="text-xs uppercase tracking-[0.2em] text-[#9CA3AF]">{isAr ? "صانع المحتوى الرسمي" : "Official Creator"}</p>
                    <p className="text-base font-medium text-white">@mark_jozen</p>
                  </div>
                </div>
                <a
                  href={TIKTOK_PROFILE_URL}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex h-10 items-center justify-center gap-2 rounded-full border border-white/20 bg-transparent px-4 text-sm font-medium text-white transition hover:-translate-y-0.5 hover:border-[#C9A227] hover:text-[#C9A227]"
                >
                  {isAr ? "تابع على تيك توك" : "Follow on TikTok"}
                  <ArrowUpRight className="h-4 w-4" />
                </a>
              </div>

              <div className="mt-4 rounded-xl border border-white/10 bg-[#0F0F0F] p-3">
                <p className="text-xs text-[#9CA3AF]">{isAr ? "معاينة الملف الشخصي" : "Profile preview"}</p>
                <div className="mt-2 grid grid-cols-3 gap-2">
                  {["/images/community/tiktok-preview-1.png", "/images/community/tiktok-preview-2.png", "/images/community/tiktok-preview-3.png"].map((src, index) => (
                    <div key={src} className="relative aspect-[9/16] overflow-hidden rounded-lg border border-white/10 bg-black/40">
                      <Image
                        src={src}
                        alt=""
                        aria-hidden={true}
                        fill
                        sizes="(max-width: 768px) 30vw, 220px"
                        quality={75}
                        className="object-cover blur-[1.6px] brightness-75 scale-110"
                      />
                      <Image
                        src={src}
                        alt={isAr ? `معاينة فيديو Alpha Traders على TikTok ${index + 1}` : `Alpha Traders TikTok video preview ${index + 1}`}
                        fill
                        sizes="(max-width: 768px) 30vw, 220px"
                        quality={75}
                        className="object-contain p-1.5"
                      />
                    </div>
                  ))}
                </div>
              </div>
            </div>
          </div>

          <div className="grid gap-3 sm:grid-cols-2">
            {[
              { src: "/images/hero/hero-trading-office.webp", altAr: "بيئة تداول احترافية", alt: "Professional trading workspace" },
              { src: "/images/course-materials/webp/image50.webp", altAr: "محتوى USDT", alt: "USDT themed market visual" },
              { src: "/images/course-materials/webp/image32.webp", altAr: "تفاعل المجتمع", alt: "Community interaction visual" },
              { src: "/images/course-materials/webp/image48.webp", altAr: "لوحة تحليل السوق", alt: "Trading dashboard visual" },
            ].map((item) => (
              <div key={item.src} className="group relative overflow-hidden rounded-2xl border border-white/10 bg-black/30">
                <div className="relative aspect-[4/3]">
                  <Image
                    src={item.src}
                    alt={isAr ? item.altAr : item.alt}
                    fill
                    sizes="(max-width: 768px) 100vw, 40vw"
                    quality={75}
                    className="object-cover transition duration-500 group-hover:scale-[1.04]"
                  />
                  <div className="absolute inset-0 bg-gradient-to-t from-[#050505] via-[#050505]/20 to-transparent" />
                </div>
              </div>
            ))}
          </div>
        </div>
      </div>
    </section>
  );
}

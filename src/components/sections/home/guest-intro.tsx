import styles from "./guest-intro.module.css";
import NextLink from "next/link";
import { ArrowDownLeft, ArrowLeft, ArrowRight, ArrowUpRight, BookOpen, GraduationCap, Languages, NotebookPen, PlayCircle } from "lucide-react";
import { Link } from "@/i18n/navigation";
import { currencyText } from "@/components/ui/currency-text";
import type { PublicGuideSlug } from "@/lib/israel-guides";

type GuestIntroProps = {
  locale: "ar" | "en";
  academy: { href: string; label: string };
  exchange: { href: string; label: string };
  founderLabel: string;
};

const guideLinks = [
  ["trading-journal", NotebookPen, "Trading journal", "سجل التداول"],
  ["crypto-for-beginners", BookOpen, "Crypto basics", "أساسيات الكريبتو"],
  ["buy-usdt-israel", ArrowDownLeft, "Buying USDT", "شراء USDT"],
  ["sell-usdt-israel", ArrowUpRight, "Selling USDT", "بيع USDT"],
] as const satisfies readonly [PublicGuideSlug, typeof BookOpen, string, string][];

const focus = "rounded-xl focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#FFE091]";

// Keep the free examples in the initial document. Account links retain the
// existing login and return destinations, even when JavaScript is unavailable.
export function GuestIntro({ locale, academy, exchange, founderLabel }: GuestIntroProps) {
  const ar = locale === "ar";
  const Arrow = ar ? ArrowLeft : ArrowRight;
  return (
    <div className={`${styles.intro} relative z-10 grid items-center bg-black/25 gap-5 p-4 sm:p-7 lg:min-h-[500px] lg:grid-cols-[1fr_0.95fr] lg:gap-x-12 lg:gap-y-5 lg:p-12`}>
      <div className="lg:self-end">
        <div className="mb-2 flex flex-wrap items-center justify-between gap-x-3 lg:mb-5">
          <Link href="/start" prefetch={false}
            className={`${focus} inline-flex min-h-11 items-center gap-2 text-sm font-semibold text-[#F4D783] hover:underline`}>
            {ar ? "كل الأدلة" : "All guides"} <Arrow size={16} aria-hidden />
          </Link>
          <NextLink href="/he/start" hrefLang="he" lang="he" dir="rtl" prefetch={false}
            className={`${focus} inline-flex min-h-11 items-center gap-2 border border-white/25 bg-black/50 px-3 text-sm font-medium text-white hover:border-[#F4D783]`}>
            <Languages size={17} aria-hidden /> מדריכים בעברית
          </NextLink>
        </div>
        <h1 className="text-balance text-3xl font-semibold leading-[1.14] sm:text-5xl lg:text-6xl">
          {ar ? "التداول والكريبتو" : "Trading & crypto"}{" "}
          <span className="block text-[#F3D889]">{ar ? "في إسرائيل" : "in Israel"}</span>
        </h1>
        <p className={`${styles.summary} mt-3 max-w-lg text-base leading-relaxed text-gray-100 sm:text-lg`}>
          {ar
            ? "اقرأ الرسم البياني وقارن أسعارًا افتراضية لشراء وبيع USDT بالشيكل."
            : "Read a chart and compare sample USDT prices in shekels."}
        </p>
      </div>
      <nav aria-label={ar ? "أدلة مجانية" : "Free guides"}
        className="min-w-0 lg:col-start-2 lg:row-span-2 lg:row-start-1 lg:rounded-3xl lg:border lg:border-[#F4D783]/25 lg:bg-[#080806]/90 lg:p-7">
        <p className="mb-3 text-sm font-medium text-[#EDE4CD]">
          {ar ? "معاينة بدون تسجيل" : "Preview · No sign-in needed"}
        </p>
        <Link href="/learn-trading-free" prefetch={false}
          className={`${styles.lesson} ${focus} gold-gradient flex min-h-14 items-center gap-3 px-4 py-3 text-sm font-semibold text-black hover:brightness-110 sm:text-base`}>
          <GraduationCap size={21} className="shrink-0" aria-hidden />
          <span className="leading-tight">
            <bdi dir="ltr" className="block">Alpha Traders Academy</bdi>{" "}
            <span className="mt-0.5 block text-xs font-medium sm:text-sm">{ar ? "دورة تداول مجانية" : "Free trading course"}</span>
          </span>
          <Arrow size={19} className="ms-auto shrink-0" aria-hidden />
        </Link>
        <div className="mt-2 grid grid-cols-2 gap-2 lg:mt-3 lg:gap-3">
          {guideLinks.map(([slug, Icon, en, arabic]) => (
            <Link key={slug} href={`/${slug}`} prefetch={false}
              className={`${styles.topic} ${focus} flex min-h-20 min-w-0 flex-col items-start justify-center gap-2 border border-white/20 bg-[#101010]/95 px-3 py-3 text-sm font-medium text-white hover:border-[#F4D783] hover:bg-[#211D12] sm:px-4 sm:text-base lg:min-h-24`}>
              <Icon size={20} className="text-[#F3D889]" aria-hidden />
              <span>{currencyText(ar ? arabic : en)}</span>
            </Link>
          ))}
        </div>
      </nav>
      <div className="border-t border-white/20 pt-4 lg:self-start">
        <p className="text-sm text-gray-300">{ar ? "سجّل الدخول للوصول إلى الأكاديمية والسوق" : "Sign in for Academy and Exchange access"}</p>
        <div className="mt-2 flex flex-wrap gap-2 text-sm font-semibold">
          {[academy, exchange].map(({ href, label }) => (
            <Link key={href} href={href} prefetch={false}
              className={`${focus} inline-flex min-h-11 items-center border border-white/25 bg-black/60 px-3 py-2 text-white hover:border-[#F4D783]`}>
              {currencyText(label)}
            </Link>
          ))}
        </div>
        <div className="mt-2 flex flex-wrap gap-x-5 text-sm text-[#F4D783]">
          <Link href="/founder#founder-video" prefetch={false}
            className={`${focus} inline-flex min-h-11 items-center gap-2 hover:underline`}>
            <PlayCircle size={17} aria-hidden /> {founderLabel}
          </Link>
          <Link href="/learn-with-mark" prefetch={false} className={`${focus} inline-flex min-h-11 items-center hover:underline`}>
            {ar ? "ICT Mentorship مع مارك · مدفوع" : "ICT Mentorship with Mark · Paid"}
          </Link>
        </div>
      </div>
    </div>
  );
}

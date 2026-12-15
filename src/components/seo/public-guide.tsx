import NextLink from "next/link";
import type { ReactNode } from "react";
import type { AppLocale } from "@/i18n/routing";
import { Link } from "@/i18n/navigation";
import { GuideShare } from "@/components/seo/guide-share";
import { PublicDiscoveryBreadcrumbs } from "@/components/seo/public-discovery-breadcrumbs";
import { currencyText } from "@/components/ui/currency-text";
import type { GuideSlug } from "@/lib/israel-guides";
import { buildFaqSchema, serializeJsonLd } from "@/lib/seo";
import { buildBreadcrumbSchema } from "@/lib/seo-breadcrumb";

type GuideProps = {
  locale: AppLocale;
  slug: GuideSlug;
  title: string;
  intro: string;
  faqs: Array<{ question: string; answer: string }>;
  children: ReactNode;
};

export function PublicGuide({ locale, slug, title, intro, faqs, children }: GuideProps) {
  const isAr = locale === "ar";
  const path = `/${slug}`;
  const breadcrumb = buildBreadcrumbSchema({
    locale,
    items: [
      { name: isAr ? "الرئيسية" : "Home", path: "" },
      { name: isAr ? "ابدأ" : "Start", path: "/start" },
      { name: title, path },
    ],
  });
  const faq = buildFaqSchema({ locale, path, faqs });
  const related = [
    { href: "/buy-usdt-israel", label: isAr ? "شراء USDT بالشيكل" : "Buy USDT with shekels" },
    { href: "/sell-usdt-israel", label: isAr ? "بيع USDT بالشيكل" : "Sell USDT for shekels" },
    { href: "/crypto-for-beginners", label: isAr ? "العملات الرقمية للمبتدئين" : "Crypto for beginners" },
    { href: "/learn-trading-free", label: isAr ? "تعلّم قراءة الرسم البياني" : "Learn to read a chart" },
    { href: "/trading-journal", label: isAr ? "نموذج سجل التداول" : "Trading journal template" },
    { href: "/safety-trust", label: isAr ? "الأمان والثقة" : "Safety and trust" },
  ].filter((link) => link.href !== path);

  return (
    <article className="section-container page-shell">
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: serializeJsonLd(breadcrumb) }} />
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: serializeJsonLd(faq) }} />
      <div className="mx-auto max-w-4xl space-y-8">
        <div className="flex flex-wrap items-center justify-between gap-x-4">
          <PublicDiscoveryBreadcrumbs locale={locale} items={breadcrumb.itemListElement} />
          <NextLink prefetch={false} lang="he" dir="rtl" hrefLang="he" href={`/he/${slug}`} className="inline-flex min-h-11 items-center text-sm text-[#E5CA77] underline underline-offset-4">
            המדריך בעברית
          </NextLink>
        </div>
        <header className="space-y-4">
          <h1 className="page-title">{currencyText(title)}</h1>
          <p className="page-subtitle">{currencyText(intro)}</p>
        </header>
        {children}
        <section id="faq" className="rounded-3xl border border-white/10 bg-[#0B0B0B]/90 p-5 sm:p-7">
          <h2 className="text-xl font-semibold">{isAr ? "أسئلة شائعة" : "Frequently asked questions"}</h2>
          <div className="mt-4 space-y-5">
            {faqs.map(({ question, answer }) => (
              <div key={question}>
                <h3 className="font-semibold">{currencyText(question)}</h3>
                <p className="mt-1 text-sm leading-7 text-[#D1D5DB]">{currencyText(answer)}</p>
              </div>
            ))}
          </div>
        </section>
        <aside>
          <h2 className="text-lg font-semibold">{isAr ? "أدلة أخرى" : "Related guides"}</h2>
          <div className="mt-1 flex flex-wrap gap-x-6">
            {related.map(({ href, label }) => (
              <Link key={href} href={href} className="inline-flex min-h-11 items-center text-[#E5CA77] underline underline-offset-4">
                {currencyText(label)}
              </Link>
            ))}
          </div>
        </aside>
        <GuideShare locale={locale} slug={slug} title={title} />
      </div>
    </article>
  );
}

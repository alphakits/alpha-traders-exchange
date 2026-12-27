import { cache } from "react";
import Link from "next/link";
import { notFound, unstable_rethrow } from "next/navigation";
import { ArrowLeft, ArrowRight, ArrowUpRight } from "lucide-react";
import { buildPageMetadata } from "@/lib/seo";
import { validSlug, type Bulletin } from "@/lib/intelligence/bulletin";
import { readBulletins } from "@/lib/intelligence/bulletin-store";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

type Locale = "en" | "ar";
type Props = { params: Promise<{ locale: string; story?: string[] }> };

const copy = {
  en: {
    heading: "Market bulletins", back: "All bulletins", switch: "العربية",
    description: "High-impact market news, possible effects and observed outcomes from Alpha Intelligence.",
    high: "High impact", critical: "Critical", zone: "Bucharest time", updated: "Updated",
    facts: "What happened", impact: "Possible market impact", result: "Observed outcome",
    sources: "Sources", members: "Member news and calendar", more: "Read bulletin",
    empty: "No high-impact bulletins have been published yet.",
    unavailable: "We couldn’t load the bulletins. Please try again shortly.", retry: "Try again",
  },
  ar: {
    heading: "نشرات الأسواق", back: "كل النشرات", switch: "English",
    description: "أخبار الأسواق عالية التأثير وتداعياتها المحتملة والنتائج المرصودة من ألفا إنتليجنس.",
    high: "تأثير مرتفع", critical: "تأثير حرج", zone: "بتوقيت بوخارست", updated: "آخر تحديث",
    facts: "ماذا حدث؟", impact: "التأثير المحتمل على الأسواق", result: "النتيجة المرصودة",
    sources: "المصادر", members: "الأخبار والتقويم للأعضاء", more: "اقرأ النشرة",
    empty: "لم تُنشر أي نشرة عالية التأثير بعد.",
    unavailable: "تعذّر تحميل النشرات. يرجى المحاولة بعد قليل.", retry: "إعادة المحاولة",
  },
};

// Share the database read with metadata within one request only.
const load = cache(async (slug?: string) => {
  try {
    return await readBulletins(slug);
  } catch (error) {
    unstable_rethrow(error);
    return null;
  }
});

async function resolvePage(params: Props["params"]) {
  const { locale, story } = await params;
  if (locale !== "en" && locale !== "ar") notFound();
  if (story && (story.length !== 1 || !validSlug(story[0]))) notFound();
  const slug = story?.[0];
  const rows = await load(slug);
  const item = slug ? rows?.find(row => row.slug === slug) : undefined;
  if (slug && rows && !item) notFound();
  const path = slug ? `/intelligence/${slug}` : "/intelligence";
  return { locale, path, rows, item } as const;
}

export async function generateMetadata({ params }: Props) {
  const { locale, path, item, rows } = await resolvePage(params);
  const text = copy[locale];
  const metadata = buildPageMetadata({
    locale, path,
    title: item?.[locale].title ?? `Alpha Intelligence | ${text.heading}`,
    description: item?.[locale].summary ?? text.description,
  });
  return rows ? metadata : { ...metadata, robots: { index: false, follow: true } };
}

function Byline({ item, locale }: {item: Bulletin; locale: Locale}) {
  const text = copy[locale];
  const fmt = new Intl.DateTimeFormat(locale === "ar" ? "ar-EG" : "en-GB", {
    timeZone: "Europe/Bucharest", day: "numeric", month: "short", year: "numeric",
    hour: "2-digit", minute: "2-digit", hourCycle: "h23",
  });
  return <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm text-zinc-300">
    <strong className={item.severity === "critical" ? "text-rose-300" : "text-[#efd388]"}>{text[item.severity]}</strong>
    <time dateTime={item.publishedAt}>{fmt.format(new Date(item.publishedAt))}</time>
    {Date.parse(item.updatedAt) > Date.parse(item.publishedAt) &&
      <span>{text.updated} <time dateTime={item.updatedAt}>{fmt.format(new Date(item.updatedAt))}</time></span>}
    <span className="text-zinc-400">{text.zone}</span>
  </div>;
}

const action = "inline-flex min-h-11 items-center gap-2 text-sm font-semibold text-[#efd388] hover:underline underline-offset-4 focus-visible:outline-2";
const title = "text-balance text-3xl font-bold leading-snug sm:text-4xl";

function Detail({ item, locale }: {item: Bulletin; locale: Locale}) {
  const text = copy[locale];
  const content = item[locale];
  return <article className="mt-4">
    <Byline item={item} locale={locale} />
    <h1 className={`mt-4 ${title}`}>{content.title}</h1>
    <div className="my-7 divide-y divide-white/10 border-y border-white/10">
      {(["summary", "impact", "result"] as const).map(field => (
        <section key={field} className="py-5">
          <h2 className="mb-2 font-semibold text-[#efd388]">{field === "summary" ? text.facts : text[field]}</h2>
          <p className="whitespace-pre-line text-lg leading-relaxed text-zinc-100">{content[field]}</p>
        </section>
      ))}
    </div>
    <h2 className="font-semibold">{text.sources}</h2>
    <ol className="mt-2 flex flex-wrap gap-2">
      {item.sources.map((href, i) => <li key={href}>
        <a href={href} target="_blank" rel="noopener noreferrer" dir="ltr"
          className={`${action} rounded-lg border border-white/15 bg-white/5 px-3`}>
          <span className="text-zinc-400">{i + 1}.</span>
          <bdi>{new URL(href).hostname.replace(/^www\./, "")}</bdi>
          <ArrowUpRight size={16} aria-hidden />
        </a>
      </li>)}
    </ol>
  </article>;
}

export default async function IntelligencePage({ params }: Props) {
  const { locale, path, rows, item } = await resolvePage(params);
  const ar = locale === "ar";
  const other = ar ? "en" : "ar";
  const text = copy[locale];
  const home = `/${locale}/intelligence`;
  return <div lang={locale} dir={ar ? "rtl" : "ltr"}
    className="mx-auto max-w-3xl px-5 pt-6 pb-24 text-start text-white [overflow-wrap:anywhere] sm:px-8 sm:pt-10">
    <div className="mb-4 flex items-center justify-between gap-2 border-b border-[#c9a227]/40 pb-2">
      <span dir="ltr" className="text-xs font-bold tracking-[0.15em] text-[#efd388]">ALPHA INTELLIGENCE</span>
      <Link href={`/${other}${path}`} hrefLang={other} lang={other} prefetch={false} className={action}>{text.switch}</Link>
    </div>
    {path !== "/intelligence" && <Link href={home} prefetch={false} className={action}>
      <ArrowLeft size={17} className="rtl:rotate-180" aria-hidden />{text.back}
    </Link>}
    {item ? <Detail item={item} locale={locale} /> : <>
      <h1 className={`my-5 ${title}`}>{text.heading}</h1>
      {!rows ? <div role="alert">
        <p>{text.unavailable}</p>
        <a href={`/${locale}${path}`} className={action}>{text.retry}</a>
      </div> : !rows.length ? <p className="text-zinc-300">{text.empty}</p> :
        <ol className="divide-y divide-white/15">
          {rows.map(row => <li key={row.slug}>
            <Link prefetch={false} href={`${home}/${row.slug}`} className="group block py-5 focus-visible:outline-2">
              <Byline item={row} locale={locale} />
              <h2 className="mt-2 text-xl font-bold leading-snug group-hover:text-[#efd388] sm:text-2xl">{row[locale].title}</h2>
              <p className="mt-2 line-clamp-3 leading-relaxed text-zinc-300">{row[locale].summary}</p>
              <span className={action}>{text.more}<ArrowRight size={16} className="rtl:rotate-180" aria-hidden /></span>
            </Link>
          </li>)}
        </ol>}
    </>}
    <div className="mt-8 border-t border-white/15 pt-3">
      <Link className={action} href={`/${locale}/news`} prefetch={false}>{text.members}<ArrowRight size={16} className="rtl:rotate-180" aria-hidden /></Link>
    </div>
  </div>;
}

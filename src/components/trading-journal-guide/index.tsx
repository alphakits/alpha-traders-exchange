import Link from "next/link";
import { Download } from "lucide-react";
import { GuideShare } from "@/components/seo/guide-share";
import { PublicDiscoveryBreadcrumbs } from "@/components/seo/public-discovery-breadcrumbs";
import { buttonVariants } from "@/components/ui/button";
import type { GuideLocale } from "@/lib/israel-guides";
import { journalEnabled } from "@/lib/journal/feature";
import { emptyTrade, metrics, money, netPnl } from "@/lib/journal/model";
import { serializeJsonLd } from "@/lib/seo";
import { buildBreadcrumbSchema } from "@/lib/seo-breadcrumb";
import { journalCopy, journalMeta } from "./copy";
import styles from "./guide.module.css";

export { journalMeta };

// Headers only, from the reviewed local translations. Neither a session nor a
// journal read is needed to show the exercise or download the blank template.
function templateLink(locale: GuideLocale) {
  const headers = journalCopy[locale].columns.map(text => `"${text.replaceAll('"', '""')}"`);
  const csv = `\uFEFF${headers.join(",")}\r\n`;
  return `data:text/csv;charset=utf-8,${encodeURIComponent(csv)}`;
}

function WorkedExample({ locale }: { locale: GuideLocale }) {
  const t = journalCopy[locale];
  const trades = [
    { ...emptyTrade("2026-01-05"), time: "09:20", grossPnlCents: 800, feesCents: 200, followedPlan: false },
    { ...emptyTrade("2026-01-05"), time: "10:40", grossPnlCents: -500, feesCents: 200, followedPlan: true },
  ];
  const stats = metrics(trades);
  return (
    <section className={styles.example}>
      <h2 className="text-xl font-semibold sm:text-2xl">{t.example}</h2>
      <p className="mt-2 text-gray-300">{t.rule}</p>
      <table className={styles.ledger}>
        <caption className="sr-only">{t.example}</caption>
        <thead>
          <tr>
            <th scope="col">{t.time}</th>
            {trades.map(trade => <th scope="col" key={trade.time}><bdi dir="ltr">{trade.time}</bdi></th>)}
          </tr>
        </thead>
        <tbody>
          <tr>
            <th scope="row">{t.reason}</th>
            {t.notes.map(note => <td key={note}>{note}</td>)}
          </tr>
          <tr>
            <th scope="row">{t.gross}</th>
            {trades.map(trade => <td key={trade.time}><bdi dir="ltr">{money(trade.grossPnlCents, "en", true)}</bdi></td>)}
          </tr>
          <tr>
            <th scope="row">{t.fees}</th>
            {trades.map(trade => <td key={trade.time}><bdi dir="ltr">{money(trade.feesCents)}</bdi></td>)}
          </tr>
        </tbody>
        <tfoot>
          <tr>
            <th scope="row">{t.net}</th>
            {trades.map(trade => <td key={trade.time}><bdi dir="ltr">{money(netPnl(trade), "en", true)}</bdi></td>)}
          </tr>
        </tfoot>
      </table>
      <p>{t.question}</p>
      <details className={styles.answer}>
        <summary>{t.reveal}</summary>
        <p>{t.answer}</p>
        <p className="mt-3 font-semibold">{t.total}</p>
        <bdi dir="ltr" className="text-lg font-semibold tabular-nums">
          {money(stats.net + stats.fees)} − {money(stats.fees)} = {money(stats.net)}
        </bdi>
      </details>
    </section>
  );
}

function GuideTrail({ locale }: { locale: "en" | "ar" }) {
  const ar = locale === "ar";
  const trail = buildBreadcrumbSchema({
    locale,
    items: [
      { name: ar ? "الرئيسية" : "Home", path: "" },
      { name: ar ? "ابدأ" : "Start", path: "/start" },
      { name: ar ? "سجل التداول" : "Trading journal", path: "/trading-journal" },
    ],
  });
  return (
    <div className="flex flex-wrap items-center justify-between gap-x-4">
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: serializeJsonLd(trail) }} />
      <PublicDiscoveryBreadcrumbs locale={locale} items={trail.itemListElement} />
      <Link href="/he/trading-journal" prefetch={false} lang="he" dir="rtl" hrefLang="he" className={styles.link}>
        המדריך בעברית
      </Link>
    </div>
  );
}

export function TradingJournalGuide({ locale }: { locale: GuideLocale }) {
  const t = journalCopy[locale];
  const { title } = journalMeta[locale];
  const he = locale === "he";
  return (
    <article lang={locale} dir={locale === "en" ? "ltr" : "rtl"} className={he ? "pt-6 sm:pt-10" : "section-container page-shell"}>
      <div className="mx-auto max-w-4xl space-y-8">
        {!he && <GuideTrail locale={locale} />}
        <header className="space-y-4">
          <h1 className="page-title text-balance">{title}</h1>
          <p className="max-w-3xl text-lg leading-8 text-gray-200">{t.intro}</p>
          <a href={templateLink(locale)} download={`alpha-traders-journal-${locale}.csv`} className={buttonVariants()}>
            <Download size={18} aria-hidden />{t.download}
          </a>
          <p className="max-w-3xl text-sm leading-6 text-gray-300">{t.privacy}</p>
        </header>
        <WorkedExample locale={locale} />
        <section>
          <h2 className="mb-5 text-2xl font-semibold">{t.practice}</h2>
          <ol className={styles.steps}>
            {t.steps.map(([heading, body], index) => (
              <li key={heading}>
                <span aria-hidden dir="ltr">0{index + 1}</span>
                <div>
                  <h3 className="mb-1 text-lg font-semibold">{heading}</h3>
                  <p className="leading-7 text-gray-300">{body}</p>
                </div>
              </li>
            ))}
          </ol>
        </section>
        {journalEnabled() && (
          <section className="space-y-3 border-t border-white/15 pt-6">
            <h2 className="text-xl font-semibold">{t.account}</h2>
            <p className="leading-7 text-gray-300">{t.features}</p>
            <div className="flex flex-wrap gap-3">
              {he ? <>
                <Link prefetch={false} href="/en/journal" hrefLang="en" className={buttonVariants()}>פתיחת היומן באנגלית</Link>
                <Link prefetch={false} href="/ar/journal" hrefLang="ar" className={buttonVariants({ variant: "secondary" })}>פתיחת היומן בערבית</Link>
              </> : (
                <Link prefetch={false} href={`/${locale}/journal`} className={buttonVariants()}>{t.open}</Link>
              )}
            </div>
          </section>
        )}
        <nav aria-label={t.more}>
          <h2 className="text-lg font-semibold">{t.more}</h2>
          <div className="flex flex-wrap gap-x-6">
            <Link href={`/${locale}/learn-trading-free`} prefetch={false} className={styles.link}>{t.course}</Link>
            <Link href={`/${locale}/crypto-for-beginners`} prefetch={false} className={styles.link}>{t.basics}</Link>
            <Link href={`/${locale}/start`} prefetch={false} className={styles.link}>{t.start}</Link>
          </div>
        </nav>
        <GuideShare locale={locale} slug="trading-journal" title={title} />
        <p className="text-sm leading-6 text-gray-300">{t.risk}</p>
      </div>
    </article>
  );
}

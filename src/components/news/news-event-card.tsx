import { currencyText } from "@/components/ui/currency-text";
import { ArrowDown, ArrowUp, CalendarDays, ChartNoAxesColumn, Check, ChevronDown, CircleMinus, Clock3, Equal, Mic, Zap } from "lucide-react";
import { newsEventStatus, newsEventTitle, type NewsEvent, type NewsLocale } from "@/lib/economic-news/model";
import styles from "./news-page.module.css";
import { newsEventContext } from "@/lib/economic-news/event-context";
import { readNewsResult, releaseVerdict } from "@/lib/economic-news/result-tone";

export function formatNewsDate(iso: string, locale: NewsLocale, timeZone: string, includeTime = true) {
  return new Intl.DateTimeFormat(locale === "ar" ? "ar-IL" : "en-GB", {
    timeZone, weekday: "short", day: "numeric", month: "short",
    ...(includeTime ? { hour: "2-digit", minute: "2-digit", hour12: false } : {}),
  }).format(new Date(iso));
}

export function EventCard({ event: sourceEvent, locale, timeZone, now, selected = false, weekly = false, nested = false }: {
  event: NewsEvent; locale: NewsLocale; timeZone: string; now: number; selected?: boolean; weekly?: boolean; nested?: boolean;
}) {
  const isAr = locale === "ar";
  const Title = nested ? "h4" : "h3";
  const DetailHeading = nested ? "h5" : "h4";
  // A scheduled time alone cannot release an embargoed figure or summary.
  const event = sourceEvent.publishedAt && !(Date.parse(sourceEvent.publishedAt) <= now)
    ? { ...sourceEvent, actual: null, revised: null, outcome: undefined, publishedAt: null }
    : sourceEvent;
  const status = newsEventStatus(event, now);
  const released = status === "released";
  const published = status === "published";
  const unavailable = status === "not_published";
  const reading = released && event.kind === "release" ? readNewsResult(event, locale) : null;
  const comparison = reading?.comparison;
  const verdict = reading ? releaseVerdict(event, locale) : null;
  const tone = reading?.meaning.tone ?? "neutral";
  const resultTone = { positive: styles.resultPositive, negative: styles.resultNegative, neutral: styles.resultNeutral }[tone];
  const ChangeIcon = !comparison || comparison.change === 0 ? Equal : comparison.change > 0 ? ArrowUp : ArrowDown;
  const StatusIcon = released || published ? Check : unavailable ? CircleMinus : Clock3;
  const title = newsEventTitle(event, locale);
  const labels = isAr ? {
    released: "نتيجة مؤكدة", scheduled: "قادم", awaiting: weekly ? "النتيجة غير مضافة" : "بانتظار النتيجة",
    tentative: "الموعد غير مؤكد", no_numeric_result: "بانتظار ملخص مؤكد", published: "صدر الملخص", not_published: "لم ينشر المصدر النتيجة",
  } : {
    released: "Confirmed result", scheduled: "Upcoming", awaiting: weekly ? "Result not added" : "Awaiting result",
    tentative: "Time unconfirmed", no_numeric_result: "Summary pending", published: "Summary available", not_published: "Not published by source",
  };
  const resultItems = [
    { label: isAr ? "النتيجة الفعلية" : "Actual", value: released ? event.actual : null, tone: released ? resultTone : styles.missing, result: true,
      missing: unavailable ? (isAr ? "لم تُنشر" : "Not published") : isAr ? (status === "awaiting" ? "غير مضافة" : "لم تصدر بعد") : (status === "awaiting" ? "Not added" : "Pending") },
    { label: isAr ? "المتوقع" : "Forecast", value: event.forecast, tone: styles.forecast, missing: isAr ? "غير متاح" : "Not available" },
    { label: isAr ? "السابق" : "Previous", value: event.previous, tone: styles.previous, missing: isAr ? "غير متاح" : "Not available" },
  ];
  const longResult = resultItems.some(item => item.value && item.value.length > 7);
  const action = published || unavailable ? (isAr ? "ماذا حدث؟" : "What happened") : released || status === "awaiting"
    ? (isAr ? "عرض النتائج" : "View results")
    : event.kind === "speech" ? (isAr ? "عرض التفاصيل" : "View details")
      : (isAr ? "عرض التوقعات" : "View expectations");
  return (
    <article id={`event-${event.id}`} tabIndex={-1} aria-labelledby={`title-${event.id}`} className={`${styles.eventCard} ${selected ? styles.selectedCard : ""}`}>
      <details className={styles.eventDetails} open={selected}>
        <summary aria-label={`${action}: ${title}`}
          aria-describedby={`meta-${event.id} when-${event.id}${reading ? ` reading-${event.id}` : ""}`}>
          <div className={styles.eventMeta} id={`meta-${event.id}`}>
            {event.impact === "high" ? <span className={styles.impact} data-impact={event.impact}>
              <Zap size={14} aria-hidden="true" />{isAr ? "تأثير مرتفع" : "High impact"}
            </span> : null}
            <span className={styles.status} data-status={status}
              data-verdict={!reading && !published && !unavailable && status !== "tentative" ? "pending" : undefined}>
              <StatusIcon size={14} aria-hidden="true" />{labels[status]}
            </span>
          </div>
          <Title id={`title-${event.id}`} className={styles.eventTitle} dir="auto">{currencyText(title)}</Title>
          <div className={styles.eventWhen} id={`when-${event.id}`}>
            <span><CalendarDays size={16} aria-hidden="true" /><time dateTime={event.scheduledAt}>{formatNewsDate(event.scheduledAt, locale, timeZone, false)}</time></span>
            <span><Clock3 size={16} aria-hidden="true" />{event.timing === "exact"
              ? <time dateTime={event.scheduledAt} className={styles.eventTime}>{new Intl.DateTimeFormat(locale === "ar" ? "ar-IL" : "en-GB", { timeZone, hour: "2-digit", minute: "2-digit", hour12: false }).format(new Date(event.scheduledAt))}</time>
              : <span>{isAr ? "لم يُحدد الوقت" : "Time to be confirmed"}</span>}</span>
            <span className={styles.eventKind}>
              {event.kind === "speech" ? <Mic size={14} aria-hidden="true" /> : <ChartNoAxesColumn size={15} aria-hidden="true" />}
              <bdi className="currency-money">USD</bdi><span aria-hidden="true">·</span>{event.kind === "speech" ? (isAr ? "خطاب" : "Speech") : (isAr ? "بيانات" : "Data")}
            </span>
          </div>
          {reading ? <div className={`${styles.resultPreview} ${resultTone}`} id={`reading-${event.id}`} data-result-tone={tone}>
            <div className={styles.readingLine} data-long={(event.actual && event.actual.length > 12) || undefined}>
              <span>{isAr ? "النتيجة" : "Result"}</span><bdi dir="ltr">{event.actual}</bdi>
              {comparison?.label !== reading.meaning.label && <span className={styles.resultMeaning}>
                {reading.meaning.label}
              </span>}
            </div>
            {comparison ? <div className={styles.comparison}>
              <ChangeIcon size={16} aria-hidden="true" /><span>{comparison.label}</span><bdi dir="ltr">{comparison.raw}</bdi>
            </div> : null}
            {verdict && <div className={styles.verdict} data-verdict={verdict.tone}>{verdict.label}</div>}
          </div> : null}
          <span className={styles.disclosureHint}><span>{action}</span><ChevronDown size={16} aria-hidden="true" /></span>
        </summary>
        <div className={styles.expandedContent}>
          {published ? <div className={styles.outcome}><DetailHeading>{isAr ? "ماذا حدث؟" : "What happened"}</DetailHeading><p>{event.outcome?.[locale]}</p></div> : null}
          {unavailable ? <div className={styles.outcome}><DetailHeading>{isAr ? "لماذا لا توجد نتيجة؟" : "Why no result?"}</DetailHeading><p>{event.resultUnavailable?.[locale]}</p></div> : null}
          {event.kind === "release" || released ? (
            <dl className={styles.results} data-long={longResult || undefined}>
              {resultItems.map((item) => <div key={item.label} className={styles.resultCell}>
                <dt>{currencyText(item.label)}</dt>
                <dd data-result-tone={item.result && reading ? tone : undefined} className={item.value === null ? styles.missing : item.tone}>{item.value === null ? item.missing : <bdi dir="ltr">{item.value}</bdi>}</dd>
              </div>)}
            </dl>
          ) : null}
          {event.revised !== null || event.corrected ? <p className={styles.revision}>{isAr ? "تتضمن البيانات مراجعة من المصدر." : "Includes a source revision."}</p> : null}
          <div className={styles.detailBody}>
            <p className={styles.context}>{newsEventContext(event, locale)}</p>
            {isAr && event.titleAr !== event.title ? <p dir="ltr">{currencyText(event.title)}</p> : null}
            {event.reference ? <p>{isAr ? "الفترة: " : "Period: "}<bdi>{event.reference}</bdi></p> : null}
            {event.revised !== null ? <p>{isAr ? "السابق بعد المراجعة: " : "Revised previous: "}<bdi dir="ltr">{event.revised}</bdi></p> : null}
            {event.kind === "speech" && !published && status !== "scheduled" && status !== "tentative" ? <p>{isAr ? "مرّ الموعد، ولم يُتحقق من ملخص المصدر بعد." : "The scheduled time has passed. A source summary has not been verified yet."}</p> : null}
            {weekly && status === "awaiting" ? <p>{isAr ? "مرّ الموعد المجدول. ستظهر النتيجة بعد التحقق من نشر المصدر." : "The scheduled time has passed. The result will appear after its official publication is verified."}</p> : null}
            {weekly && event.kind === "release" && event.forecast === null ? <p>{isAr ? "التوقع الرقمي غير متاح من المصادر الرسمية. الرقم السابق للمقارنة وليس توقعًا." : "Official sources do not provide a consensus forecast. Previous is a comparison, not a prediction."}</p> : null}
            {event.source ? <p>{isAr ? "المصدر: " : "Source: "}<bdi>{event.source}</bdi></p> : null}
            {event.providerUpdatedAt ? <p>{isAr ? "تحديث المصدر: " : "Source updated: "}{formatNewsDate(event.providerUpdatedAt, locale, timeZone)}</p> : null}
            {event.publishedAt ? <p>{isAr ? "نُشر: " : "Published: "}{formatNewsDate(event.publishedAt, locale, timeZone)}</p> : null}
          </div>
        </div>
      </details>
    </article>
  );
}

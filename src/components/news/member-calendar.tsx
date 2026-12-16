"use client";

import { useEffect, useRef, useState } from "react";
import { ArrowDown, ArrowDownToLine, ArrowUp, ArrowUpRight, Clock3, Flame, Minus } from "lucide-react";
import { readNewsResult, releaseVerdict } from "@/lib/economic-news/result-tone";
import type { Scheduled } from "@/lib/intelligence/types";
import s from "./member-calendar.module.css";

type Props = { ar: boolean; events: Scheduled[]; delayed: boolean };
const regionNames: Record<string, [string, string]> = {
  US: ["United States", "الولايات المتحدة"], GB: ["United Kingdom", "بريطانيا"],
  AU: ["Australia", "أستراليا"], JP: ["Japan", "اليابان"], "Euro area": ["Euro area", "منطقة اليورو"],
};

// Construct local midnights individually. A week can include a 23- or 25-hour day.
function weekDays(now: number, next: boolean) {
  const local = new Date(now);
  const monday = local.getDate() - (local.getDay() + 6) % 7 + (next ? 7 : 0);
  return Array.from({ length: 8 }, (_, offset) =>
    new Date(local.getFullYear(), local.getMonth(), monday + offset).getTime());
}

function duration(ms: number, ar: boolean) {
  const minutes = Math.floor(ms / 60_000);
  if (!minutes) return ar ? "خلال أقل من دقيقة" : "In under 1 min";
  const hours = Math.floor(minutes / 60);
  const days = Math.floor(hours / 24);
  if (ar) {
    const format = new Intl.RelativeTimeFormat("ar");
    const first = format.format(days || hours || minutes, days ? "day" : hours ? "hour" : "minute");
    const rest = days ? hours % 24 : hours ? minutes % 60 : 0;
    return rest ? first + " و" + format.format(rest, days ? "hour" : "minute").replace(/^خلال /, "") : first;
  }
  if (days) return "In " + days + "d " + hours % 24 + "h";
  if (hours) return "In " + hours + "h " + minutes % 60 + "m";
  return "In " + minutes + " min";
}

// Remove known annotations only for comparison. Display the original values.
function comparable(value?: string) {
  const text = value?.trim().replace(/\s+\((?:revised|Trading Economics)\)$/i, "");
  return text && text.replace(/\D/g, "").length <= 15 ? text : null;
}

export function ReleaseResult({ event, ar, due }: { event: Scheduled; ar: boolean; due: boolean }) {
  const actual = due ? event.actual : undefined;
  const values = {
    title: event.title, actual: comparable(actual), forecast: comparable(event.forecast),
    previous: comparable(event.previous),
    revised: event.previous?.trim().endsWith("(revised)") ? comparable(event.previous) : null,
  };
  const locale = ar ? "ar" : "en";
  const comparison = actual && readNewsResult(values, locale).comparison;
  const Change = !comparison || !comparison.change ? Minus : comparison.change > 0 ? ArrowUp : ArrowDown;
  const result = actual ? releaseVerdict(values, locale) : due
    ? { tone: "neutral", label: ar ? "لا توجد نتيجة مؤكدة" : "No verified result" }
    : { tone: "pending", label: ar ? "بانتظار النتيجة" : "Result pending" };
  return <div className={s.results}>
    {(actual || event.forecast || event.previous) && <dl>
      {actual && <div><dt>{ar ? "الفعلي" : "Actual"}</dt><dd><bdi>{actual}</bdi></dd></div>}
      {event.forecast && <div><dt>{ar ? "المتوقع" : "Forecast"}</dt><dd><bdi>{event.forecast}</bdi></dd></div>}
      {event.previous && <div><dt>{ar ? "السابق" : "Previous"}</dt><dd><bdi>{event.previous}</bdi></dd></div>}
    </dl>}
    {comparison && <p><Change aria-hidden size={15}/>{comparison.label}</p>}
    <p data-verdict={result.tone}>{result.label}</p>
  </div>;
}

function safeSource(url: string) {
  try {
    const parsed = new URL(url);
    if (parsed.protocol === "https:" && !parsed.username && !parsed.password && !parsed.port) return parsed.href;
  } catch { /* Leave the publisher name visible without a link. */ }
}

export function MemberCalendar({ ar, events, delayed }: Props) {
  const [next, setNext] = useState(false);
  const [major, setMajor] = useState(false);
  const [now, setNow] = useState(Date.now);
  const target = useRef<HTMLElement>(null);

  useEffect(() => {
    const update = () => { if (!document.hidden) setNow(Date.now()); };
    const timer = setInterval(update, 15_000);
    document.addEventListener("visibilitychange", update);
    return () => { clearInterval(timer); document.removeEventListener("visibilitychange", update); };
  }, []);

  const locale = ar ? "ar" : "en-GB";
  const date = new Intl.DateTimeFormat(locale, { day: "numeric", month: "short", year: "numeric" });
  const day = new Intl.DateTimeFormat(locale, { weekday: "long", day: "numeric", month: "short" });
  const clock = new Intl.DateTimeFormat(locale, { hour: "2-digit", minute: "2-digit", hourCycle: "h23" });
  const days = weekDays(now, next);
  const rows = events.map(event => ({ event, time: Date.parse(event.at) }))
    .filter(({ event, time }) => time >= days[0] && time < days[7] && (!major || event.major))
    .sort((a, b) => a.time - b.time);
  const upcoming = rows.find(row => row.time > now);

  return <section className={s.calendar} dir={ar ? "rtl" : "ltr"} aria-label={ar ? "التقويم العالمي" : "Global calendar"}>
    <div className={s.tools}>
      <div role="group" aria-label={ar ? "الأسبوع" : "Week"}>
        <button type="button" aria-pressed={!next} onClick={() => setNext(false)}>{ar ? "هذا الأسبوع" : "This week"}</button>
        <button type="button" aria-pressed={next} onClick={() => setNext(true)}>{ar ? "الأسبوع القادم" : "Next week"}</button>
      </div>
      <button type="button" aria-pressed={major} onClick={() => setMajor(!major)}>
        <Flame size={15} aria-hidden/>{ar ? "المهم فقط" : "High only"}
      </button>
    </div>
    <div className={s.range}>
      <strong>{date.formatRange(days[0], days[6])}</strong>
      <span><Clock3 size={13} aria-hidden/>{ar ? "توقيت جهازك" : "Local time"}</span>
    </div>
    {delayed && <p role="status" className={s.delay}>{ar ? "تحديث التقويم متأخر. تحقّق من الموعد لدى المصدر." :
      "Calendar updates are delayed. Check times with the source."}</p>}
    {upcoming && <button className={s.jump} type="button" onClick={() => {
      target.current?.focus({ preventScroll: true });
      target.current?.scrollIntoView?.({ block: "center" });
    }}>
      <span>
        <span className={s.jumpLabel}>{ar ? "الموعد التالي" : "Up next"} · {duration(upcoming.time - now, ar)}</span>
        <strong dir="auto">{upcoming.event.title}</strong>
        <span>{day.format(upcoming.time)} · {clock.format(upcoming.time)}</span>
      </span>
      <ArrowDownToLine aria-hidden size={19}/>
    </button>}
    {days.slice(0, 7).map((start, index) => {
      const items = rows.filter(row => row.time >= start && row.time < days[index + 1]);
      const today = now >= start && now < days[index + 1];
      return <section key={start} className={s.day}>
        <h3 aria-current={today ? "date" : undefined}>
          {day.format(start)}{today && <span>{ar ? "اليوم" : "Today"}</span>}
        </h3>
        {!items.length && <p className={s.empty}>{major ? ar ? "لا توجد مواعيد مهمة مدرجة" : "No high-impact events listed"
          : ar ? "لا توجد مواعيد مدرجة" : "No events listed"}</p>}
        {items.map(row => {
          const {event, time} = row;
          const source = safeSource(event.url);
          const country = regionNames[event.country]?.[ar ? 1 : 0] ?? event.country;
          return <article className={s.event} key={event.source + "/" + event.id} tabIndex={-1}
            ref={row === upcoming ? target : undefined} data-upcoming={row === upcoming}>
            <div className={s.meta}>
              <time dateTime={event.at}>{clock.format(time)}</time>
              <bdi>{country}</bdi>
              {event.major && <span><Flame size={14} aria-hidden/>{ar ? "تأثير مرتفع" : "High impact"}</span>}
            </div>
            <h4 dir="auto">{event.title}</h4>
            <ReleaseResult event={event} ar={ar} due={time <= now}/>
            {source ? <a href={source} target="_blank" rel="noopener noreferrer">
              <bdi>{event.source}</bdi><ArrowUpRight size={15} aria-hidden/>
            </a> : <p className={s.empty}>{event.source}</p>}
          </article>;
        })}
      </section>;
    })}
    <p className={s.note}>{ar ? "المواعيد من مصادر مختارة. الأسهم تقارن الأرقام المنشورة فقط، ولا تتنبأ باتجاه السوق." :
      "Selected sources. Arrows compare reported figures only. Market reactions can vary."}</p>
  </section>;
}

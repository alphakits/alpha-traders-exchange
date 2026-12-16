import { newsEventStatus, type NewsEvent, type NewsLocale } from "./model";

export type NewsResultTone = "positive" | "negative" | "neutral";
type ResultMeaning = { tone: NewsResultTone; label: string };
type Reading = Pick<NewsEvent, "title" | "actual"> & Partial<Pick<NewsEvent, "forecast" | "previous" | "revised">>;
type Comparison = { change: number; label: string; raw: string };
const exponents: Record<string, number> = { K: 3, M: 6, B: 9, T: 12 };

// Parse the whole value: ranges, text, missing data and incompatible units must
// never produce a misleading red/green result. Source strings stay unchanged.
function numericResult(raw: string | null) {
  if (raw === null) return null;
  const text = raw.trim().replace(/\u2212/g, "-").replace(/^([+-])\$/, "$$$1");
  const match = /^(\$?)([+-]?)((?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d+)?|\.\d+)([%KMBT]?)$/i.exec(text);
  if (!match) return null;
  const suffix = match[4].toUpperCase();
  const mantissa = match[3].replaceAll(",", "");
  // Preserve unusually precise source strings for display, without rounding
  // distinct readings into a false match in the comparison.
  if ((match[1] && suffix === "%") || mantissa.replace(".", "").length > 15) return null;
  // Convert the mantissa and exponent together, so 1.001K equals 1,001.
  const value = Number(`${match[2]}${mantissa}e${exponents[suffix] ?? 0}`);
  return Number.isFinite(value) ? { value, unit: `${match[1]}${suffix === "%" ? "%" : "number"}`, sign: match[2] } : null;
}

// These are comparisons of the reported economic measure, not a prediction for
// USD, crypto or equities. Inflation, wages, rates and Fed remarks can have mixed
// implications, so an unsigned reading for those series stays neutral.
function comparisonDirection(title: string) {
  // GDP price indexes/deflators are inflation measures, not growth releases.
  if (/\b(?:cpi|ppi|pce)\b|inflation|price|deflator|earnings|wage|interest|policy rate/i.test(title)) return 0;
  if (/unemployment rate|(?:initial|continuing).*claims|jobless claims|unemployment claims/i.test(title)) return -1;
  if (/non[ -]?farm.*(?:payroll|employment)|adp.*employment|gdp|gross domestic product|retail sales|durable goods|industrial production|consumer confidence|trade balance/i.test(title)) return 1;
  return 0;
}

function compareReading(event: Reading, actual: NonNullable<ReturnType<typeof numericResult>>, isAr: boolean): Comparison | null {
  const candidates = [
    { raw: event.forecast, above: isAr ? "أعلى من المتوقع" : "Above forecast", below: isAr ? "أقل من المتوقع" : "Below forecast", equal: isAr ? "مطابق للتوقعات" : "In line with forecast" },
    { raw: event.revised, above: isAr ? "أعلى من السابق المعدّل" : "Above revised previous", below: isAr ? "أقل من السابق المعدّل" : "Below revised previous", equal: isAr ? "دون تغيير عن السابق المعدّل" : "Unchanged vs revised previous" },
    { raw: event.previous, above: isAr ? "أعلى من السابق" : "Above previous", below: isAr ? "أقل من السابق" : "Below previous", equal: isAr ? "دون تغيير عن السابق" : "Unchanged vs previous" },
  ];
  for (const candidate of candidates) {
    if (!candidate.raw) continue;
    const baseline = numericResult(candidate.raw);
    if (!baseline || baseline.unit !== actual.unit) continue;
    const change = Math.sign(actual.value - baseline.value);
    return { change, raw: candidate.raw, label: change === 0 ? candidate.equal : change > 0 ? candidate.above : candidate.below };
  }
  return null;
}

// For already published readings only. Keep the mathematical comparison distinct
// from the economic interpretation, especially for inflation and policy rates.
export function readNewsResult(event: Reading, locale: NewsLocale): { meaning: ResultMeaning; comparison: Comparison | null } {
  const isAr = locale === "ar";
  const neutral = { tone: "neutral" as const, label: isAr ? "يعتمد على السياق" : "Context dependent" };
  const actual = numericResult(event.actual);
  if (!actual) return { meaning: neutral, comparison: null };
  const comparison = compareReading(event, actual, isAr);
  const direction = comparisonDirection(event.title);
  let meaning: ResultMeaning = neutral;
  // Preserve the literal sign of a published result even when a deficit narrows.
  if (actual.value < 0) meaning = { tone: "negative", label: isAr ? "قيمة سالبة" : "Negative value" };
  else if (actual.sign === "+" && actual.value > 0) meaning = { tone: "positive", label: isAr ? "قيمة موجبة" : "Positive value" };
  else if (direction && comparison) {
    meaning = { tone: comparison.change === 0 ? "neutral" : comparison.change * direction > 0 ? "positive" : "negative", label: comparison.label };
  } else if (actual.value === 0) meaning = { tone: "neutral", label: isAr ? "صفر" : "Zero" };
  else if (direction) meaning = { tone: "neutral", label: isAr ? "لا توجد مقارنة" : "No comparison" };
  return { meaning, comparison };
}

// Evaluate the specific reported indicator against its displayed baseline. A
// signed value can tell a different story from a comparison with expectations.
type Verdict = { tone: NewsResultTone | "mixed"; label: string };
const indicators: [RegExp, string, string, number][] = [
  [/^(?:(?:initial|continuing) (?:jobless |unemployment |unemployment insurance )?|jobless |unemployment )claims$|^unemployment rate$/i, "jobs", "التوظيف", -1],
  [/^(?:employment situation \()?non[ -]?farm payrolls?\)?(?: employment| change)?$|^adp employment change$/i, "jobs", "التوظيف", 1],
  [/^(?:real )?(?:gdp|gross domestic product)(?: growth)?(?: rate)?$/i, "growth", "النمو", 1],
  [/^(?:core )?retail sales(?: excluding autos)?$/i, "sales", "المبيعات", 1],
  [/^industrial production$/i, "output", "الإنتاج", 1],
  [/^(?:core )?durable goods orders(?: excluding transportation)?$/i, "orders", "الطلبيات", 1],
  [/^consumer confidence(?: index)?$/i, "confidence", "ثقة المستهلكين", 1],
];

export function releaseVerdict(event: Reading, locale: NewsLocale): Verdict {
  const ar = locale === "ar";
  const { comparison } = readNewsResult(event, locale);
  if (!comparison) return { tone: "neutral", label: ar ? "لا يتوفر رقم للمقارنة" : "No comparable figure" };
  if (!comparison.change) {
    const forecast = comparison.raw === event.forecast;
    return { tone: "neutral", label: forecast ? ar ? "كما كان متوقعاً" : "As expected" : ar ? "دون تغيير" : "Unchanged" };
  }
  const title = event.title.trim().replace(/\s+\(?(?:[myq][o/][myq]|annualized(?:, [^()]+)?)\)?$/i, "");
  const series = indicators.find(([name]) => name.test(title));
  if (series) {
    const stronger = comparison.change * series[3] > 0;
    return { tone: stronger ? "positive" : "negative", label: ar
      ? `قراءة ${stronger ? "أقوى" : "أضعف"} لمؤشر ${series[2]}`
      : `${stronger ? "Stronger" : "Weaker"} ${series[1]} reading` };
  }
  if (/\b(?:cpi|ppi|pce|inflation|wages?|earnings|deflator)\b|price index|interest rate|policy rate|trade balance/i.test(title))
    return { tone: "mixed", label: ar ? "دلالات متباينة" : "Mixed implications" };
  return { tone: "neutral", label: ar ? "التأثير غير واضح" : "Effect unclear" };
}

export function newsResultMeaning(event: NewsEvent, locale: NewsLocale, now: number): ResultMeaning {
  if (event.kind !== "release" || newsEventStatus(event, now) !== "released"
    || (event.publishedAt && !(Date.parse(event.publishedAt) <= now))) {
    return { tone: "neutral", label: locale === "ar" ? "يعتمد على السياق" : "Context dependent" };
  }
  return readNewsResult(event, locale).meaning;
}

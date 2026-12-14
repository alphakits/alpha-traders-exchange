import "server-only";
import { Link } from "@/i18n/navigation";
import { getCourseBySlug, getLessonsByCourse } from "@/lib/content";
import { academyLessonTitle } from "@/lib/academy-journey";

type Locale = "en" | "ar";

// Public labels describe the lesson topics without the original workbook numbering.
const topics: Record<string, Record<Locale, string>> = {
  "candles-foundation": { en: "Reading candlesticks", ar: "قراءة الشموع اليابانية" },
  "trendline-precision": { en: "Drawing trendlines", ar: "رسم خطوط الاتجاه" },
  "support-resistance-engine": { en: "Support and resistance", ar: "الدعم والمقاومة" },
  "chart-patterns-rsi-integration": { en: "Chart patterns and RSI", ar: "النماذج الفنية ومؤشر RSI" },
  "full-strategy-time-frame-explained": { en: "Applying the strategy across time frames", ar: "تطبيق الاستراتيجية على أطر زمنية مختلفة" },
};

// Only project public fields from the published catalog. A new course must
// have its access terms reviewed before being advertised as free.
export const FREE_COURSE_SLUG = "alpha-traders-complete-strategy";

export function getCoursePreview(locale: Locale) {
  const course = getCourseBySlug(FREE_COURSE_SLUG);
  if (!course) return null;
  const lessons = getLessonsByCourse(course.id).map(lesson => ({
    name: topics[lesson.slug]?.[locale] ?? academyLessonTitle(locale === "ar" ? lesson.titleAr : lesson.title),
    minutes: lesson.estimatedDurationMinutes ?? lesson.durationMinutes,
  }));
  return {
    name: locale === "ar" ? course.titleAr : course.title,
    minutes: lessons.reduce((sum, lesson) => sum + lesson.minutes, 0),
    lessons,
  };
}

type Preview = NonNullable<ReturnType<typeof getCoursePreview>>;

export function PublicCourseOutline({ locale, course, home = false }: { locale: Locale; course: Preview; home?: boolean }) {
  const ar = locale === "ar";
  const hours = Math.floor(course.minutes / 60);
  const minutes = course.minutes % 60;
  const duration = [hours && (ar ? `${hours} ساعات` : `${hours} h`), minutes && (ar ? `${minutes} دقائق` : `${minutes} min`)]
    .filter(Boolean).join(ar ? " و" : " ");
  return (
    <section id="curriculum" aria-labelledby="course-title"
      className="grid scroll-mt-32 items-center gap-6 rounded-3xl border border-[#D6B453]/35 bg-[#100F0B] p-5 sm:p-8 lg:grid-cols-[0.95fr_1.05fr] lg:gap-10">
      <div>
        <p className="text-sm font-semibold text-[#F3D889]">
          {ar ? "أكاديمية Alpha Traders · دورة مجانية" : "Alpha Traders Academy · Free course"}
        </p>
        <h2 id="course-title" className="mt-2 text-balance text-2xl font-semibold leading-tight text-white sm:text-3xl">{course.name}</h2>
        <p className="mt-4 text-sm font-medium text-[#F3D889]">
          {ar ? `${course.lessons.length} دروس · وقت الدراسة المقدّر ${duration}` : `${course.lessons.length} lessons · ${duration} estimated study time`}
        </p>
        <p className="mt-3 text-sm leading-6 text-gray-200">
          {ar
            ? "يضم كل درس فيديو وملف PDF بالإنجليزية. الملخصات والاختبارات القصيرة بالعربية والإنجليزية. الدروس متاحة لمن بلغوا 18 عامًا ولديهم حساب ببريد إلكتروني مؤكّد."
            : "Each lesson includes a video and an English PDF. Summaries and quizzes are in English and Arabic. Full lessons require a verified email and age 18 or older."}
        </p>
        {home && (
          <div className="mt-5 flex flex-wrap items-center gap-x-5 gap-y-2 text-sm font-semibold">
            <Link prefetch={false} href="/learn-trading-free"
              className="gold-gradient inline-flex min-h-11 items-center rounded-xl px-4 py-2 text-black hover:brightness-110">
              {ar ? "استكشف الدورة" : "Explore the course"}
            </Link>
            <Link prefetch={false} href="/learn-trading-free#practice"
              className="inline-flex min-h-11 items-center text-[#F3D889] underline underline-offset-4">
              {ar ? "جرّب تمرينًا بدون تسجيل" : "Try an exercise without signing in"}
            </Link>
          </div>
        )}
      </div>
      <ol className="divide-y divide-white/15 border-y border-white/15">
        {course.lessons.map(({ name, minutes }, index) => (
          <li key={name} className="flex items-center gap-3 py-3 text-sm sm:text-base">
            <span aria-hidden="true" className="text-xs font-semibold tabular-nums text-[#F3D889]">{String(index + 1).padStart(2, "0")}</span>
            <span className="font-medium text-white">{name}</span>
            <time dateTime={`PT${minutes}M`} className="ms-auto shrink-0 text-sm tabular-nums text-gray-300">
              {ar ? `${minutes} د` : `${minutes} min`}
            </time>
          </li>
        ))}
      </ol>
    </section>
  );
}

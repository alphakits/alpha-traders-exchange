import { PublicDiscoveryBreadcrumbs } from "@/components/seo/public-discovery-breadcrumbs";
import { brandText } from "@/components/ui/currency-text";
import { Link } from "@/i18n/navigation";
import { buildPageMetadata, serializeJsonLd } from "@/lib/seo";
import { buildBreadcrumbSchema } from "@/lib/seo-breadcrumb";

type Props = { params: Promise<{ locale: string }> };
const path = "/about-founder";
const linkStyle = "inline-flex min-h-11 items-center rounded text-[#F3D889] underline underline-offset-4 hover:text-white focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-4";

export async function generateMetadata({ params }: Props) {
  const ar = (await params).locale === "ar";
  return buildPageMetadata({
    locale: ar ? "ar" : "en",
    title: ar ? "منهج مارك في تعليم قراءة الرسم البياني" : "How Mark teaches chart reading",
    description: ar
      ? "تعرّف على منهج مؤسس أكاديمية Alpha Traders. جرّب قراءة منطقة دعم على رسم افتراضي، ثم دوّن ملاحظاتك وقارنها بمثال محلول."
      : "Explore the teaching method behind Alpha Traders Academy. Read a sample support zone, record what you see and compare your notes with a worked example.",
    path,
  });
}

const closes = [104, 102, 99, 101, 103, 102, 100, 101];
const x = (index: number) => 46 + index * 50;
const y = (price: number) => 25 + (104 - price) * 22;

function SupportChart({ ar }: { ar: boolean }) {
  return (
    <figure className="min-w-0">
      <svg viewBox="0 0 416 170" role="img" aria-labelledby="sample-closes" direction="ltr"
        className="w-full rounded-xl border border-white/10 bg-[#0A1017]">
        <title id="sample-closes">{(ar ? "أسعار الإغلاق بالترتيب " : "Closing prices in order ") + closes.join(", ")}</title>
        <rect x="38" y={y(100)} width="366" height={y(99) - y(100)} fill="#D6B453" opacity=".18" />
        {[104, 102, 100, 99, 98].map(price => (
          <g key={price} color={price === 100 || price === 99 ? "#F3D889" : "#B3C1D1"}>
            <text x="32" y={y(price) + 4} fontSize="13" textAnchor="end" fill="currentColor">{price}</text>
            <path d={`M38 ${y(price)}h366`} stroke="currentColor" opacity=".35" strokeDasharray="4 4" />
          </g>
        ))}
        <polyline points={closes.map((p, i) => `${x(i)},${y(p)}`).join(" ")}
          stroke="#80DED5" strokeWidth="3" strokeLinejoin="round" fill="none" />
        {closes.map((price, i) => (
          <circle key={i} cx={x(i)} cy={y(price)} r={price <= 100 ? 6 : 4}
            fill={price <= 100 ? "#F3D889" : "#80DED5"} stroke="#0A1017" strokeWidth="2" />
        ))}
      </svg>
      <figcaption className="mt-3 text-sm leading-6 text-gray-300">
        {ar
          ? "ثمانية إغلاقات افتراضية من اليسار إلى اليمين. يحدّد الشريط الذهبي المنطقة بين 99 و100."
          : "Eight fictional closing prices, left to right. The gold band marks the zone from 99 to 100."}
      </figcaption>
    </figure>
  );
}

export default async function AboutFounderPage({ params }: Props) {
  const ar = (await params).locale === "ar";
  const locale = ar ? "ar" : "en";
  const title = ar ? "كيف يعلّم مارك قراءة الرسم البياني؟" : "How Mark teaches chart reading";
  const breadcrumb = buildBreadcrumbSchema({
    locale,
    items: [
      { name: ar ? "الرئيسية" : "Home", path: "" },
      { name: ar ? "دورة التداول المجانية" : "Free trading course", path: "/learn-trading-free" },
      { name: ar ? "منهج المؤسس" : "Founder’s approach", path },
    ],
  });
  return (
    <article className="section-container page-shell">
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: serializeJsonLd(breadcrumb) }} />
      <div className="mx-auto max-w-5xl space-y-8">
        <PublicDiscoveryBreadcrumbs locale={locale} items={breadcrumb.itemListElement} />
        <header className="max-w-3xl space-y-3">
          <h1 className="page-title">{title}</h1>
          <p className="page-subtitle">
            {brandText(ar
              ? "أسّس مارك أكاديمية Alpha Traders لتعليم التداول مجانًا بخطوات متسلسلة. ابدأ بقراءة الشموع، ثم حدّد النماذج ومستويات الدعم والمقاومة. استخدم كراسة الدرس لتدوين ما قد يغيّر قراءتك والمخاطر التي تراها."
              : "Mark founded Alpha Traders Academy to make structured trading lessons available for free. Start with individual candles, then look for patterns and mark support and resistance. Use the lesson workbook to record what could change your reading and what risks you see.")}
          </p>
          <Link href="/founder#founder-video" className={linkStyle}>
            {ar ? "شاهد مارك يروي قصة تأسيس الأكاديمية" : "Watch Mark explain why he started the Academy"}
          </Link>
        </header>
        <section aria-labelledby="practice-question" className="space-y-5 rounded-3xl border border-[#D6B453]/35 bg-[#17150F] p-5 sm:p-7">
          <div className="grid items-center gap-6 md:grid-cols-2">
            <div className="space-y-3">
              <p className="text-sm font-semibold text-[#F3D889]">{ar ? "تمرين على الدعم" : "Support zone exercise"}</p>
              <h2 id="practice-question" className="text-balance text-2xl font-semibold">
                {ar ? "هل يكفي ارتداد السعر مرتين لتوقّع ارتداد ثالث؟" : "Do two rebounds predict a third?"}
              </h2>
              <p className="leading-7 text-gray-200">
                {ar
                  ? "تتبّع السعر في المرتين اللتين دخل فيهما المنطقة الذهبية. ماذا حدث بعد كل زيارة؟ اكتب ما رأيته، ثم حدّد إغلاقًا مستقبليًا قد يدفعك إلى مراجعة فكرتك عن الدعم."
                  : "Follow both visits to the gold band. What happened after each one? Write down what you observed, then name a future close that would make you question your reading of support."}
              </p>
            </div>
            <SupportChart ar={ar} />
          </div>
          <details className="border-t border-white/15 pt-2">
            <summary className="cursor-pointer rounded py-3 font-semibold text-[#F3D889] focus-visible:outline focus-visible:outline-2">
              {ar ? "قارن إجابتك بمثال من السجلّ" : "Compare your answer with a journal entry"}
            </summary>
            <dl className="space-y-4 pb-2 leading-7 text-gray-200">
              <div>
                <dt className="font-semibold text-white">{ar ? "ما لاحظته" : "What I saw"}</dt>
                <dd>{ar ? "ارتفع الإغلاق من 99 إلى 103 خلال فترتين. وفي الزيارة الثانية انتقل من 100 إلى 101 خلال فترة واحدة."
                  : "The close rose from 99 to 103 over two periods. On the second visit it rose from 100 to 101 in one period."}</dd>
              </div>
              <div>
                <dt className="font-semibold text-white">{ar ? "ما أفترضه" : "What I’m assuming"}</dt>
                <dd>{ar ? "قد تعمل المنطقة كدعم. لا أعرف أين سيكون الإغلاق التالي، ولم تمرّ بعد فترتان على الزيارة الثانية كي أقارن الحركتين."
                  : "The zone may act as support. I can’t predict the next close, and I still need a second period after the later visit to compare both moves over the same interval."}</dd>
              </div>
              <div>
                <dt className="font-semibold text-white">{ar ? "ما قد يغيّر رأيي" : "What would change my mind"}</dt>
                <dd>{ar ? "إذا جاء الإغلاق التالي عند 98، فسيكون دون المنطقة. سأراجع فرضية الدعم وأدوّن السبب قبل متابعة الرسم."
                  : "If the next period closed at 98, the price would be below the band. I’d revisit my support idea and write down why before looking further ahead."}</dd>
              </div>
            </dl>
          </details>
        </section>
        <section className="max-w-3xl space-y-3">
          <h2 className="text-2xl font-semibold">{ar ? "جرّب التمرين على رسم آخر" : "Try it on another chart"}</h2>
          <p className="leading-7 text-gray-200">
            {ar ? "اختر رسمًا تاريخيًا وأخفِ آخر شمعتين. اكتب توقّعك في سجلّك قبل كشفهما، ثم راجع ما فاتك. يمكنك التدرّب على الورق دون أي صفقة. الدروس الكاملة متاحة لمن بلغوا 18 عامًا ولديهم حساب ببريد إلكتروني مؤكّد."
              : "Choose a historical chart and cover the last two candles. Write your expectation in your journal before revealing them, then review what you missed. You can practise on paper without placing a trade. Full lessons require a verified email and age 18 or older."}
          </p>
          <div className="flex flex-wrap gap-x-6 gap-y-1">
            <Link href="/learn-trading-free#curriculum" className={linkStyle}>{ar ? "تصفّح منهج الدورة المجانية" : "Explore the free course syllabus"}</Link>
            <Link href="/trading-journal" className={linkStyle}>{ar ? "حمّل نموذج سجلّ التداول" : "Get the trading journal template"}</Link>
          </div>
        </section>
      </div>
    </article>
  );
}

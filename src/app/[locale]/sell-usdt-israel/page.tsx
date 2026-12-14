import { PublicGuide } from "@/components/seo/public-guide";
import { QuoteComparison } from "@/components/seo/quote-comparison";
import { buttonVariants } from "@/components/ui/button";
import { currencyText } from "@/components/ui/currency-text";
import { Link } from "@/i18n/navigation";
import { buildPageMetadata } from "@/lib/seo";

type PageProps = { params: Promise<{ locale: string }> };
const slug = "sell-usdt-israel";

const copy = {
  en: {
    title: "Sell USDT for shekels in Israel",
    description: "Estimate how much USDT to sell for a target payout in shekels. Compare two quotes after costs and check seller approval and payment rules in Israel.",
    intro: "On Alpha Exchange, approved sellers post USDT offers and buyers pay them directly in shekels. You need a buyer account before you can apply to sell. Approval and a sale are separate steps.",
    steps: [
      ["Set up a buyer account", "Sign in, confirm you’re 18 or older and complete the email, phone and buyer checks shown in your account."],
      ["Apply from your dashboard", "Open “Become an Approved Seller”. Choose your payment methods and provide your WhatsApp number for the manual review. Check the decision on the site."],
      ["Publish after approval", "Review your available USDT, price per unit in shekels and payment terms. Buyers can then request a trade. A listing may receive no requests."],
    ],
    faqs: [
      { question: "Can I sell USDT immediately after applying?", answer: "Only approved sellers can publish offers. The owner reviews identity documents and video through WhatsApp after you apply on the site. Verify the contact through official support before sharing documents. Never share wallet keys or one-time codes." },
      { question: "Who pays the marketplace fees?", answer: "The buyer’s fee is included in the payment total shown to the seller. After completion, the seller must pay both fee portions to Alpha Traders in USDT and cover any shortfall. Check the fee terms for your particular trade." },
      { question: "Does Alpha Traders hold my USDT until I get paid?", answer: "No. The buyer and seller transfer funds directly. Keep messages and evidence in the Trade Room. Support can review a dispute but cannot reverse a bank or blockchain transfer." },
    ],
  },
  ar: {
    title: "بيع USDT بالشيكل في إسرائيل",
    description: "قدّر كمية USDT المطلوب بيعها للحصول على مبلغ محدد بالشيكل في إسرائيل. قارن صافي عرضين بعد التكاليف وتعرّف على شروط اعتماد البائع وتأكيد الدفع.",
    intro: "ينشر البائعون المعتمدون عروض USDT على Alpha Exchange ويدفع لهم المشترون بالشيكل مباشرة. تحتاج أولًا إلى حساب مشترٍ لتقديم طلب اعتماد بائع. وقد تحصل على الموافقة من دون أن تجد مشتريًا لعرضك.",
    steps: [
      ["أنشئ حساب مشترٍ", "سجّل الدخول وأكّد أن عمرك 18 عامًا أو أكثر، ثم أكمل التحقق من البريد الإلكتروني والهاتف وخطوات إعداد حساب المشتري."],
      ["قدّم الطلب من لوحة حسابك", "اختر «انضم كبائع معتمد». حدّد طرق الدفع وأدخل رقم واتساب للتواصل خلال المراجعة اليدوية. تابع قرار الطلب على الموقع."],
      ["انشر عرضك بعد الموافقة", "راجع كمية USDT المتاحة وسعر الوحدة بالشيكل وشروط الدفع. عند نشر العرض يمكن للمشترين إرسال طلبات لفتح صفقة."],
    ],
    faqs: [
      { question: "هل أستطيع بيع USDT فور تقديم الطلب؟", answer: "يستطيع البائعون المعتمدون وحدهم نشر العروض. بعد تقديم الطلب على الموقع يراجع المالك وثائق الهوية ويجري تحققًا بالفيديو عبر واتساب. تأكّد من هوية المتصل عبر الدعم الرسمي قبل مشاركة الوثائق. لا تشارك مفاتيح محفظتك أو رموز التحقق أبدًا." },
      { question: "من يدفع عمولة السوق؟", answer: "يشمل إجمالي الدفع الظاهر للبائع عمولة المشتري. بعد إتمام الصفقة يحوّل البائع حصتَي العمولة إلى Alpha Traders بعملة USDT ويتحمّل أي نقص. راجع شروط العمولة الخاصة بصفقتك." },
      { question: "هل تحتفظ Alpha Traders بعملات USDT إلى أن أتسلّم المبلغ؟", answer: "لا. يحوّل الطرفان الأموال مباشرة بينهما. احتفظ بالمراسلات والإثباتات في غرفة التداول. يستطيع الدعم مراجعة النزاع، لكنه لا يستطيع عكس تحويل بنكي أو معاملة على البلوكشين." },
    ],
  },
};

export async function generateMetadata({ params }: PageProps) {
  const locale = (await params).locale === "ar" ? "ar" : "en";
  const { title, description } = copy[locale];
  return buildPageMetadata({ locale, title, description, path: `/${slug}` });
}

export default async function SellUsdtIsraelPage({ params }: PageProps) {
  const locale = (await params).locale === "ar" ? "ar" : "en";
  const isAr = locale === "ar";
  const { title, intro, steps, faqs } = copy[locale];

  return (
    <PublicGuide locale={locale} slug={slug} title={title} intro={intro} faqs={faqs}>
      <a href="#usdt-calculator" className="inline-flex min-h-11 items-center font-semibold text-[#F3D889] underline underline-offset-4">
        {isAr ? "احسب المبلغ الصافي أو كمية USDT المطلوبة" : "Calculate net proceeds or how much USDT to sell"}
      </a>
      <ol className="grid gap-3 md:grid-cols-3">
        {steps.map(([heading, detail], index) => (
          <li key={heading} className="rounded-2xl border border-white/10 bg-[#0B0B0B]/90 p-5">
            <span className="text-sm font-semibold text-[#E5CA77]" aria-hidden="true">0{index + 1}</span>
            <h2 className="mt-2 text-lg font-semibold">{heading}</h2>
            <p className="mt-2 text-sm leading-7 text-[#D1D5DB]">{currencyText(detail)}</p>
          </li>
        ))}
      </ol>
      <QuoteComparison locale={locale} side="sell" />
      <p className="text-sm leading-7 text-[#D1D5DB]">
        {currencyText(isAr
          ? "للمقارنة، احسب ما يعادل التكاليف بالشيكل. مثلًا، تكلفة قدرها وحدتان من USDT بسعر افتراضي 3.60 شيكل للوحدة تعادل 7.20 شيكل. لا تخصم التكلفة مرتين إذا كانت محسوبة في السعر."
          : "Convert costs to shekels for comparison. For example, a cost of 2 USDT at an illustrative rate of 3.60 shekels per unit equals 7.20 shekels. Count a cost only once if it’s already included in the rate.")}
      </p>
      <section className="rounded-3xl border border-[#C9A227]/30 bg-[#C9A227]/5 p-5 sm:p-7">
        <h2 className="text-xl font-semibold">{isAr ? "وصلك إيصال لكن المبلغ لم يصل؟" : "A receipt arrived but the money didn’t?"}</h2>
        <p className="mt-3 leading-7 text-[#D1D5DB]">
          {currencyText(isAr
            ? "توقّف. افتح تطبيق البنك بنفسك وتحقّق من وصول المبلغ كاملًا ومن بيانات الدافع. صورة التحويل وحدها لا تكفي. إذا اختلفت التفاصيل، لا ترسل USDT. احتفظ بالأدلة وافتح نزاعًا من غرفة التداول. تحقّق دائمًا من شبكة المشتري وعنوان محفظته قبل الإرسال."
            : "Stop. Open your bank app independently and check the full amount and payer. A screenshot alone cannot confirm payment. If anything differs, keep your USDT, save the evidence and raise a dispute in the Trade Room. Always check the buyer’s network and wallet address before sending.")}
        </p>
      </section>
      <div className="flex flex-wrap items-center gap-4">
        <Link href="/dashboard#seller-application" className={buttonVariants()}>
          {isAr ? "فتح لوحة الحساب" : "Open dashboard"}
        </Link>
        <span className="text-sm text-[#D1D5DB]">{isAr ? "يتطلب تسجيل الدخول. البيع ينطوي على مخاطر." : "Sign-in required. P2P trades carry risk."}</span>
      </div>
    </PublicGuide>
  );
}

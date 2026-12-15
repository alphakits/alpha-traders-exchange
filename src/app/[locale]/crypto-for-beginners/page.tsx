import { PublicGuide } from "@/components/seo/public-guide";
import { buttonVariants } from "@/components/ui/button";
import { currencyText } from "@/components/ui/currency-text";
import { Link } from "@/i18n/navigation";
import { buildPageMetadata } from "@/lib/seo";

type PageProps = { params: Promise<{ locale: string }> };
const slug = "crypto-for-beginners";

const copy = {
  en: {
    title: "Crypto for beginners in Israel",
    description: "Learn what USDT is, why its price changes in shekels and how wallets and networks work. Try a short exercise without opening an account or sending money.",
    intro: "Why does the shekel price of a stablecoin change? Start with three concepts, then try a USDT example on paper. You can do the whole exercise without an account, a wallet or any money.",
    basics: [
      ["Digital assets", "A cryptocurrency is a digital asset. A blockchain is a shared record of transactions. Bitcoin’s market price can change sharply. Tether (USDT) aims to track one US dollar, but it can lose that peg."],
      ["Wallets and keys", "A self-custody wallet uses private keys to authorize transfers. A public address tells a sender where to send funds. A recovery phrase can give someone control of your wallet. Keep it secret."],
      ["Networks", "USDT exists on several blockchains. Seeing the same symbol at both ends is only the first check. The receiving wallet must support that token on the exact sending network. A mismatch can lead to permanent loss."],
    ],
    faqs: [
      { question: "Is one USDT always worth one dollar?", answer: "No. Demand, liquidity and confidence in the issuer can affect the price. Even if USDT stays near a dollar, the dollar’s value in Israeli shekels can change." },
      { question: "What does P2P mean?", answer: "Peer-to-peer means two people exchange directly. In a USDT/ILS trade, one sends shekels and the other sends USDT. Each person must verify the payment details independently. A platform approval cannot eliminate fraud or payment risk." },
      { question: "Can I learn before buying crypto?", answer: "Yes. This guide and the free trading course outline are public. To access Academy lessons and save progress you need an account and a verified email. Account registration is for adults aged 18 or older." },
    ],
  },
  ar: {
    title: "العملات الرقمية للمبتدئين في إسرائيل",
    description: "تعلّم ما هي عملة USDT ولماذا يتغيّر سعرها بالشيكل وكيف تعمل المحافظ والشبكات. جرّب تمرينًا قصيرًا من دون فتح حساب أو إرسال أموال.",
    intro: "لماذا يتغيّر سعر العملة المستقرة بالشيكل؟ ابدأ بثلاثة مفاهيم، ثم جرّب مثالًا على USDT باستخدام ورقة وقلم. يمكنك إكمال التمرين من دون حساب أو محفظة أو أموال.",
    basics: [
      ["الأصول الرقمية", "العملة المشفّرة أصل رقمي. والبلوكشين سجلّ مشترك للمعاملات. قد يتغيّر سعر البيتكوين بشكل حاد، بينما تهدف عملة تيثر (USDT) إلى الحفاظ على قيمة دولار أمريكي واحد وقد تفقد هذا الارتباط."],
      ["المحافظ والمفاتيح", "في المحفظة ذاتية الحفظ تستخدم مفاتيح خاصة للموافقة على التحويلات. يحدّد العنوان العام وجهة التحويل، أمّا عبارة الاسترداد فقد تمنح من يعرفها السيطرة على محفظتك. احتفظ بها سرًا."],
      ["الشبكات", "تتوفّر USDT على أكثر من شبكة. حتى لو ظهر الرمز نفسه لدى الطرفين، تأكّد من أن محفظة المستلم تدعم العملة على شبكة الإرسال نفسها. قد يؤدي اختلاف الشبكة إلى خسارة الأموال بشكل دائم."],
    ],
    faqs: [
      { question: "هل تساوي وحدة USDT دولارًا واحدًا دائمًا؟", answer: "لا. قد يتأثر السعر بالطلب والسيولة والثقة بالجهة المصدرة. وحتى لو بقي سعر USDT قريبًا من دولار واحد، قد تتغيّر قيمة الدولار بالشيكل الإسرائيلي." },
      { question: "ما معنى التداول بين الأفراد P2P؟", answer: "يتبادل شخصان الأموال مباشرة. في صفقة USDT مقابل الشيكل، يرسل أحدهما الشيكل ويرسل الآخر USDT. على كل طرف التحقّق من تفاصيل الدفع بنفسه، فاعتماد البائع لا يلغي مخاطر الاحتيال أو الدفع." },
      { question: "هل يمكنني التعلّم قبل شراء العملات الرقمية؟", answer: "نعم. يمكنك قراءة هذا الدليل وتصفّح منهج دورة التداول المجانية من دون حساب. للدخول إلى الدروس وحفظ تقدّمك تحتاج إلى حساب وبريد إلكتروني مؤكّد. يشترط للتسجيل أن يكون عمرك 18 عامًا أو أكثر." },
    ],
  },
};

export async function generateMetadata({ params }: PageProps) {
  const locale = (await params).locale === "ar" ? "ar" : "en";
  const { title, description } = copy[locale];
  return buildPageMetadata({ locale, title, description, path: `/${slug}` });
}

export default async function CryptoForBeginnersPage({ params }: PageProps) {
  const locale = (await params).locale === "ar" ? "ar" : "en";
  const isAr = locale === "ar";
  const { title, intro, basics, faqs } = copy[locale];

  return (
    <PublicGuide locale={locale} slug={slug} title={title} intro={intro} faqs={faqs}>
      <section className="divide-y divide-white/10 rounded-3xl border border-white/10 bg-[#0B0B0B]/90 px-5 sm:px-7">
        {basics.map(([heading, detail]) => (
          <div key={heading} className="grid gap-2 py-5 sm:grid-cols-[1fr_3fr] sm:gap-6">
            <h2 className="text-lg font-semibold text-[#E5CA77]">{heading}</h2>
            <p className="leading-7 text-[#D1D5DB]">{currencyText(detail)}</p>
          </div>
        ))}
      </section>
      <section className="space-y-4 rounded-3xl border border-[#C9A227]/30 bg-[#C9A227]/5 p-5 sm:p-7">
        <h2 className="text-xl font-semibold">{currencyText(isAr ? "تمرين على سعر USDT بالشيكل" : "Practice reading a USDT/ILS price")}</h2>
        <p className="leading-7 text-[#D1D5DB]">
          {currencyText(isAr
            ? "لنفترض أن لديك 100 وحدة من USDT. في المثال الأول سعر الوحدة 3.60 شيكل، وفي الثاني 3.50 شيكل. كم يتغيّر المبلغ بالشيكل قبل الرسوم؟ هذه أرقام افتراضية للتدريب فقط."
            : "Imagine you have 100 USDT. In one example, each unit is worth 3.60 shekels. In another, it’s worth 3.50. How much does the value in shekels change before fees? These are invented prices for practice.")}
        </p>
        <details className="rounded-2xl border border-white/15 bg-black/30 px-4">
          <summary className="cursor-pointer py-3 font-semibold text-[#E5CA77]">{isAr ? "اعرض الحل" : "Check your answer"}</summary>
          <div dir="ltr" className="grid gap-2 text-center font-semibold tabular-nums sm:grid-cols-2">
            {["100 × 3.60 = ₪360", "100 × 3.50 = ₪350"].map((line) => (
              <p key={line} className="rounded-xl bg-white/5 p-3">{line}</p>
            ))}
          </div>
          <p className="py-4 leading-7 text-[#D1D5DB]">
            {currencyText(isAr
              ? "انخفضت القيمة بمقدار 10 شواكل، مع أن عدد وحدات USDT بقي كما هو. يتغيّر ما تحصل عليه فعليًا بحسب سعر العرض والرسوم أيضًا."
              : "The value dropped by 10 shekels even though the number of USDT stayed the same. In a real trade, the offered rate and fees also affect the amount you receive.")}
          </p>
        </details>
      </section>
      <section className="space-y-3">
        <h2 className="text-xl font-semibold">{isAr ? "كيف تتابع التعلّم؟" : "What can I learn next?"}</h2>
        <p className="leading-7 text-[#D1D5DB]">
          {isAr
            ? "تعرّف على قراءة الشموع وإدارة المخاطر في دورة التداول المجانية. المحتوى تعليمي، والتداول ينطوي على احتمال الخسارة ولا توجد أرباح مضمونة."
            : "Explore candlesticks and risk management in the free trading course. This material is educational. Trading can lead to losses and profits are never guaranteed."}
        </p>
        <Link href="/learn-trading-free" className={buttonVariants()}>
          {isAr ? "تصفّح منهج الدورة المجانية" : "See the free course outline"}
        </Link>
      </section>
    </PublicGuide>
  );
}

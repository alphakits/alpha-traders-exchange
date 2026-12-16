import NextLink from "next/link";
import { QuoteComparison } from "@/components/seo/quote-comparison";
import { GuideShare } from "@/components/seo/guide-share";
import { currencyText } from "@/components/ui/currency-text";
import { Link } from "@/i18n/navigation";
import { getSiteUrl } from "@/lib/site-url";
import { buildFaqSchema, buildPageMetadata, serializeJsonLd } from "@/lib/seo";
import { buttonVariants } from "@/components/ui/button";
import { buildBreadcrumbSchema } from "@/lib/seo-breadcrumb";
import { PublicDiscoveryBreadcrumbs } from "@/components/seo/public-discovery-breadcrumbs";

const siteUrl = getSiteUrl();

export async function generateMetadata({ params }: { params: Promise<{ locale: string }> }) {
  const { locale } = await params;
  const isAr = locale === "ar";
  return buildPageMetadata({
    locale: isAr ? "ar" : "en",
    title: isAr ? "شراء USDT بالشيكل في إسرائيل" : "Buy USDT in Israel with Shekels",
    description: isAr
      ? "ما كمية USDT التي يمكنك شراؤها بميزانيتك بالشيكل؟ قارن بين عرضين في حاسبة مجانية وتعرّف على الرسوم وطرق الدفع ومخاطر الشراء المباشر في إسرائيل."
      : "How much USDT can you buy with 1,000 shekels? Compare two quotes with a free USDT to ILS calculator and check fees and P2P payment risks in Israel.",
    path: "/buy-usdt-israel",
  });
}

export default async function BuyUsdtIsraelPage({ params }: { params: Promise<{ locale: string }> }) {
  const { locale } = await params;
  const isAr = locale === "ar";
  const faqs = isAr ? [
    { question: "هل يمكن شراء وبيع USDT مقابل الشيكل عبر Alpha Exchange؟", answer: "يعرض Alpha Exchange سوق P2P منظمًا لصفقات USDT مقابل ILS عندما تتوفر عروض مناسبة من البائعين المعتمدين." },
    { question: "هل هذه الصفحة نفسها تفتح صفقة؟", answer: "لا. هذه صفحة عامة للمعلومات والاكتشاف. فتح طلب صفقة أو دخول غرفة التداول يتطلب تسجيل الدخول واستيفاء متطلبات الحساب الحالية." },
    { question: "ما طرق الدفع التي قد تكون متاحة؟", answer: "تعتمد الطرق على العرض وقد تشمل التحويل البنكي والسحب النقدي بدون بطاقة واللقاء المباشر. يجب مراجعة تفاصيل العرض قبل المتابعة." },
    { question: "هل البائع المعتمد يعني أن الصفقة بلا مخاطر؟", answer: "لا. الموافقة على وصول البائع للسوق لا تضمن سلوكه المستقبلي أو صفقة خالية من المخاطر. راجع السعر والتقييمات وإشارات الثقة ومسار الصفقة." },
    { question: "أين يمكن شراء USDT في إسرائيل بالشيكل؟", answer: "يوفر Alpha Exchange دليلًا عامًا لسوق USDT/ILS، وبعد تسجيل الدخول واستيفاء متطلبات الحساب الحالية يمكن الوصول إلى عروض البائعين المعتمدين عندما تكون متاحة." },
    { question: "هل يمكن بيع USDT مقابل ILS في إسرائيل؟", answer: "نعم. يمكن للبائعين المعتمدين استخدام مسار السوق الحالي وفق ضوابط موافقة البائع والعروض والصفقات والعمولات الموجودة في المنصة." },
    { question: "ماذا يعني USDT/ILS؟", answer: "يشير USDT/ILS إلى سعر أو علاقة التداول بين Tether (USDT) والشيكل الإسرائيلي الجديد (ILS). راجع دائمًا السعر والكمية وطريقة الدفع قبل فتح الصفقة." },
  ] : [
    { question: "Can I buy and sell USDT for ILS through Alpha Exchange?", answer: "Alpha Exchange provides a structured P2P marketplace workflow for USDT/ILS trades when suitable listings from approved sellers are available." },
    { question: "Does this public page open a trade?", answer: "No. This is a public information and discovery page. Opening a trade request or entering a Trade Room requires sign-in and the platform’s existing account requirements." },
    { question: "Which payment methods may be available?", answer: "Methods depend on each listing and may include bank transfer, cardless cash withdrawal and face-to-face settlement. Review the listing details before continuing." },
    { question: "Does Approved Seller status make a trade risk-free?", answer: "No. Marketplace approval does not guarantee future seller behavior or a risk-free trade. Review price, ratings, trust signals and the trade flow before proceeding." },
    { question: "Where can I buy USDT in Israel with shekels?", answer: "Alpha Exchange provides a public USDT/ILS marketplace guide and, after sign-in and the platform’s existing account checks, access to listings from approved sellers when available." },
    { question: "Can I sell USDT for ILS in Israel?", answer: "Yes. Approved sellers can use the existing Alpha Exchange marketplace workflow subject to the platform’s seller-approval, listing, trade and commission controls." },
    { question: "What does USDT/ILS mean?", answer: "USDT/ILS describes the price or trade relationship between Tether (USDT) and the Israeli new shekel (ILS). Always review the listing price, amount and payment method before opening a trade." },
  ];
  const faqSchema = buildFaqSchema({ locale: isAr ? "ar" : "en", path: "/buy-usdt-israel", faqs });
  const breadcrumbSchema = buildBreadcrumbSchema({
    locale: isAr ? "ar" : "en",
    items: [
      { name: isAr ? "الرئيسية" : "Home", path: "" },
      { name: isAr ? "ابدأ" : "Start", path: "/start" },
      { name: isAr ? "شراء USDT في إسرائيل" : "Buy USDT in Israel", path: "/buy-usdt-israel" },
    ],
  });
  const marketSchema = {
    "@context": "https://schema.org",
    "@type": "WebPage",
    "@id": `${siteUrl}/${isAr ? "ar" : "en"}/buy-usdt-israel#webpage`,
    name: isAr ? "شراء USDT بالشيكل في إسرائيل" : "Buy USDT in Israel with Shekels",
    description: isAr
      ? "دليل عام لشراء وبيع USDT مقابل الشيكل الإسرائيلي عبر مسار P2P منظم."
      : "A public guide to buying and selling USDT for Israeli shekels through a structured P2P workflow.",
    inLanguage: isAr ? "ar" : "en",
    about: [
      { "@type": "Thing", name: "Tether", alternateName: "USDT" },
      { "@type": "Thing", name: "Israeli new shekel", alternateName: "ILS" },
      { "@type": "Thing", name: "Peer-to-peer trading", alternateName: "P2P" },
    ],
    spatialCoverage: { "@type": "Country", name: "Israel" },
    isPartOf: { "@id": `${siteUrl}/#website` },
  };
  const points = isAr
    ? [
      "سجّل الدخول وأكمل خطوات «إعداد حساب المشتري» إذا ظهرت لك. قارن أسعار البائعين المعتمدين وتقييماتهم وطرق الدفع.",
      "اختر «اشترِ الآن» لطلب الشراء بالسعر المعلن. أدخل كمية ضمن حدود البائع ولا تتجاوز الكمية المتاحة.",
      "إذا ظهر خيار «قدّم عرض سعر»، يمكنك اقتراح سعر لكل وحدة ضمن النطاق المسموح. قد يوافق البائع أو يرفض أو يرسل عرضًا مقابلًا. راجع السعر الجديد والإجمالي قبل الموافقة.",
      "انتظر تعليمات الدفع في غرفة التداول. إرسال الطلب وحده لا يعني أن عليك الدفع. احتفظ بالمحادثة وإثبات الدفع داخل الغرفة.",
    ]
    : [
      "Sign in and complete Set Up Buyer Access if prompted. Compare approved sellers by price, reviews and payment method.",
      "Choose Buy Now to request the listed price. Enter a quantity within the seller’s limits and available balance.",
      "If Make an Offer appears, you can propose a price per USDT within the displayed range. The seller may accept, decline or counter. Review the revised price and total before accepting a counter-offer.",
      "Wait for payment instructions in the Trade Room. Sending a request alone does not mean payment is due. Keep messages and payment evidence in that room.",
    ];
  return <section className="section-container page-shell">
    <script type="application/ld+json" dangerouslySetInnerHTML={{__html:serializeJsonLd(faqSchema)}} />
    <script type="application/ld+json" dangerouslySetInnerHTML={{__html:serializeJsonLd(breadcrumbSchema)}} />
    <script type="application/ld+json" dangerouslySetInnerHTML={{__html:serializeJsonLd(marketSchema)}} />
    <div className="mx-auto max-w-4xl space-y-8">
      <PublicDiscoveryBreadcrumbs locale={isAr ? "ar" : "en"} items={breadcrumbSchema.itemListElement} />
      <div className="space-y-4">
        <p className="section-label">{currencyText("Alpha Exchange · USDT / ILS · Israel")}</p>
        <h1 className="page-title">{currencyText(isAr ? "شراء USDT بالشيكل في إسرائيل" : "Buy USDT in Israel with Shekels")}</h1>
        <p className="page-subtitle">{currencyText(isAr
          ? "ابدأ بميزانيتك بالشيكل لمعرفة كمية USDT التي قد تحصل عليها، أو حدّد الكمية وقارن التكلفة الإجمالية لعرضين. يمكنك استخدام الحاسبة دون تسجيل."
          : "Start with a shekel budget to estimate how much USDT you could receive, or enter a USDT amount to compare two total prices. Try the calculator without signing in.")}</p>
        <div className="flex flex-wrap gap-x-6 gap-y-3 text-[#E6C672] underline underline-offset-4">
          <Link href="/sell-usdt-israel">{isAr ? "هل تريد بيع USDT؟" : "Selling USDT instead?"}</Link>
          <Link href="/crypto-for-beginners">{isAr ? "أساسيات العملات الرقمية" : "Crypto for beginners"}</Link>
          <NextLink prefetch={false} lang="he" dir="rtl" href="/he/buy-usdt-israel">מדריך קנייה בעברית</NextLink>
        </div>
      </div>
      <QuoteComparison locale={isAr ? "ar" : "en"} side="buy" />
      <div className="rounded-3xl border border-white/10 bg-[#0B0B0B]/90 p-6">
        <h2 className="text-2xl font-semibold">{isAr ? "ماذا يشمل المبلغ الذي تدفعه؟" : "What does the payment total include?"}</h2>
        <p className="mt-3 text-sm leading-7 text-[#D1D5DB]">{isAr
          ? "عمولة المشتري مشمولة في إجمالي الدفع المعروض في صفقات Alpha Exchange الجديدة، فلا تضفها مرتين. تحقّق من أي تكاليف خارجية على وسيلة الدفع. تدفع للبائع مباشرة ويرسل البائع USDT إلى محفظتك. لا تحتفظ المنصة بأصل المبلغ في حساب ضمان."
          : "The displayed payment total for new Alpha Exchange trades already includes the buyer fee. Avoid adding it twice. Check for separate payment provider charges. You pay the seller directly and the seller sends USDT to your wallet. Alpha Traders does not hold the principal in escrow."}</p>
        <Link href="/usdt-exchange" className={buttonVariants({className: "mt-4"})}>{isAr ? "دخول السوق بحساب مؤهل" : "Open exchange with an eligible account"}</Link>
      </div>
      <div className="rounded-3xl border border-white/10 bg-[#0B0B0B]/90 p-6">
        <h2 className="text-2xl font-semibold">{currencyText(isAr ? "طرق دفع USDT / ILS في إسرائيل" : "USDT / ILS payment methods in Israel")}</h2>
        <div className="mt-4 grid gap-3 md:grid-cols-3">
          {(isAr
            ? [["تحويل بنكي","راجع بيانات الحساب والمبلغ قبل التحويل، وارفع إثبات الدفع عندما يطلب مسار الصفقة ذلك."],["سحب بدون بطاقة","استخدم تفاصيل السحب فقط داخل مرحلة الصفقة المخصصة، ولا تكشف رموزًا أو بيانات قبل أن يطلبها المسار."],["لقاء مباشر","اتبع مراحل التأكيد داخل غرفة التداول ولا تعتبر الاجتماع وحده دليلاً على اكتمال الصفقة."]]
            : [["Bank transfer","Review the account details and amount before transferring, and upload payment evidence when the trade flow requires it."],["Cardless cash withdrawal","Use withdrawal details only at the intended trade stage and do not reveal codes or sensitive details before the workflow requests them."],["Face-to-face","Follow the in-platform confirmation stages; meeting in person by itself does not mean the trade is complete."]]
          ).map(([title, text]) => <div key={title} className="rounded-xl border border-white/10 bg-black/20 p-4"><h3 className="font-semibold text-white">{currencyText(title)}</h3><p className="mt-2 text-sm leading-6 text-[#D1D5DB]">{currencyText(text)}</p></div>)}
        </div>
      </div>
      <div className="rounded-3xl border border-white/10 bg-[#0B0B0B]/90 p-6">
        <h2 className="text-2xl font-semibold">{isAr ? "الشراء بالسعر المعلن أو تقديم عرض" : "Buy Now or Make an Offer?"}</h2>
        <ol className="mt-4 list-decimal space-y-3 ps-5 text-sm leading-7 text-[#D1D5DB] marker:text-[#E6C672]">{points.map((p) => <li key={p}>{currencyText(p)}</li>)}</ol>
      </div>
      <div className="rounded-3xl border border-white/10 bg-[#0B0B0B]/90 p-6">
        <h2 className="text-xl font-semibold">{isAr ? "الوصول إلى السوق" : "Marketplace access"}</h2>
        <p className="mt-3 text-sm leading-7 text-[#D1D5DB]">{isAr ? "هذه الصفحة دليل عام فقط. لفتح طلب صفقة أو دخول غرفة التداول يجب تسجيل الدخول وإكمال متطلبات الحساب الحالية. صلاحيات المشتري والبائع وموافقة البائع تبقى كما هي داخل Alpha Exchange." : "This page is a public guide only. Opening a trade request or entering a Trade Room requires sign-in and the platform’s existing account requirements. Buyer and seller permissions, including seller approval, remain enforced inside Alpha Exchange."}</p>
      </div>
      <div className="rounded-3xl border border-[#C9A227]/30 bg-[#C9A227]/5 p-6">
        <h2 className="text-xl font-semibold">{isAr ? "الرسوم والشفافية" : "Fees and transparency"}</h2>
        <p className="mt-3 text-sm leading-7 text-[#D1D5DB]">{currencyText(isAr ? "تعرض Alpha Exchange الرسوم المطبقة داخل مسار الصفقة قبل الإكمال. راجع دائمًا السعر والمبلغ وطريقة الدفع والشبكة قبل إرسال أي قيمة." : "Alpha Exchange shows applicable fees in the trade flow before completion. Always review the price, amount, payment method and blockchain network before sending value.")}</p>
      </div>
      <div className="rounded-3xl border border-white/10 bg-[#0B0B0B]/90 p-6">
        <h2 className="text-xl font-semibold">{currencyText(isAr ? "قبل فتح طلب USDT" : "Before opening a USDT request")}</h2>
        <div className="mt-4 grid gap-3 md:grid-cols-2">
          {(isAr
            ? ["قارن السعر وكمية USDT المتاحة.", "راجع تقييمات البائع وإشارات الثقة.", "تأكد من طريقة الدفع والشروط قبل المتابعة.", "تحقق من شبكة المحفظة والعنوان والمبلغ قبل إرسال USDT أو تحريره."]
            : ["Compare the price and available USDT amount.", "Review seller ratings and public trust signals.", "Confirm the payment method and terms before proceeding.", "Verify the wallet network, address and amount before sending or releasing USDT."]
          ).map((item) => <p key={item} className="rounded-xl border border-white/10 bg-black/20 p-3 text-sm leading-6 text-[#D1D5DB]">{currencyText(item)}</p>)}
        </div>
      </div>
      <GuideShare locale={isAr ? "ar" : "en"} slug="buy-usdt-israel"
        title={isAr ? "مقارنة تكلفة شراء USDT بالشيكل" : "Compare the cost of buying USDT in shekels"} />
      <div id="faq" className="rounded-3xl border border-white/10 bg-[#0B0B0B]/90 p-6">
        <h2 className="text-xl font-semibold">{currencyText(isAr ? "أسئلة شائعة عن USDT / ILS" : "USDT / ILS frequently asked questions")}</h2>
        <div className="mt-4 space-y-4">{faqs.map((faq) => <div key={faq.question}><h3 className="font-semibold text-white">{currencyText(faq.question)}</h3><p className="mt-1 text-sm leading-7 text-[#D1D5DB]">{currencyText(faq.answer)}</p></div>)}</div>
      </div>
      <div className="flex flex-wrap gap-3">
        <Link href="/usdt-exchange" className={buttonVariants()}>{isAr ? "ابدأ عبر Alpha Exchange" : "Start with Alpha Exchange"}</Link>
        <Link href="/safety-trust" className={buttonVariants({variant:"secondary"})}>{isAr ? "الأمان والثقة" : "Safety & Trust"}</Link>
        <Link href="/learn-trading-free" className={buttonVariants({variant:"secondary"})}>{isAr ? "تعلم التداول مجانًا" : "Learn Trading for Free"}</Link>
      </div>
      <p className="text-xs leading-6 text-[#9CA3AF]">{isAr ? "تداول العملات الرقمية وP2P ينطوي على مخاطر. الموافقة على البائع لا تضمن سلوكه المستقبلي أو صفقة خالية من المخاطر." : "Crypto and P2P trading involve risk. Approved Seller status does not guarantee future behavior or a risk-free transaction."}</p>
    </div>
  </section>;
}
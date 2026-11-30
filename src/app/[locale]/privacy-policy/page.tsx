import { brandText } from "@/components/ui/currency-text";
import type { AppLocale } from "@/i18n/routing";
import { BRAND_SUPPORT_EMAIL } from "@/lib/brand";
import { buildPageMetadata } from "@/lib/seo";

const PRIVACY_LAST_UPDATED = "2026-11-30";

export async function generateMetadata({ params }: { params: Promise<{ locale: string }> }) {
  const { locale } = await params;
  return buildPageMetadata({
    locale: locale as AppLocale,
    title: locale === "ar" ? "سياسة الخصوصية" : "Privacy Policy",
    description: locale === "ar" ? "كيف تجمع Alpha Traders البيانات وتستخدمها وتحميها." : "How Alpha Traders collects, uses, shares, and protects personal data.",
    path: "/privacy-policy",
  });
}

const privacySections = {
  en: [
    {
      title: "Learning enquiries and campaign links",
      body: "When you express interest in learning with Mark, the owner can review your name, email and message to respond. A recognised campaign link code may accompany the enquiry so the owner can understand which content brought interest. Only approved channel and content codes are used; the full referring URL, search terms and advertising click IDs are not included in this attribution. A code can be retained in the same browser tab for up to 30 minutes. We respect Do Not Track and Global Privacy Control for this measurement. An enquiry is not a booking or automatic marketing subscription.",
    },
    {
      title: "Information we may collect",
      body: "Depending on how you use the service, data may include account and contact details, authentication and verification records, profile information, marketplace listings, trade messages and status history, payment or wallet details needed for a trade, uploaded evidence, uploaded trading-journal chart images, support reports, notification preferences, and technical security logs.",
    },
    {
      title: "Optional meeting location",
      body: "In an eligible Face-to-Face Trade Room, you can choose a meeting point manually or ask your device for its current precise location. The location you confirm and send, including latitude and longitude and accuracy where available, is stored as part of the trade’s messages and linked to your account. The other trade participant and authorized platform staff can view it. This feature does not enable continuous or background location tracking. Opening the map picker requests map tiles from OpenStreetMap, which receives your connection’s IP address and requests for the displayed map area. Opening directions shares the selected destination with the map provider you choose. Shared location messages follow the retention and deletion handling described in this policy.",
    },
    {
      title: "Registration contact number",
      body: "New registrations require a WhatsApp contact number so the Alpha Traders owner and authorized support team can contact you about your account, support requests, and marketplace safety. Providing a number does not verify ownership or enable optional WhatsApp notifications. The number is not public by default.",
    },
    {
      title: "How information is used",
      body: "We process information to provide accounts and marketplace features, coordinate trades, display appropriate public seller signals, deliver notifications, investigate disputes and abuse, secure the platform, enforce rules, maintain records, improve reliability, and meet applicable legal obligations.",
    },
    {
      title: "Seller identity review",
      body: "Seller applicants provide their identity document and identity video to the owner through the official WhatsApp review channel. The applicant should be told the channel, purpose, and applicable retention terms before sending sensitive media. The website stores the application and admin approval or rejection audit trail; identity documents and videos remain outside the website. Do not upload identity documents or identity videos to a public profile, Trade Room, Discord, or an unsolicited message.",
    },
    {
      title: "Trade-stage disclosure",
      body: "Sensitive trade information is disclosed according to the trade stage and participant role. Only submit information needed for the transaction. Do not place identity documents, bank details, payment evidence, passwords, recovery codes, or wallet secrets in public profiles, Discord, social channels, or unsolicited private messages.",
    },
    {
      title: "Service providers and legal disclosure",
      body: "Information may be shared with vendors that help operate hosting, authentication, messaging, security, storage, or support, subject to their service role. We may also preserve or disclose information when reasonably necessary to investigate abuse, protect users or the service, enforce terms, respond to lawful requests, or meet applicable law. We do not treat private identity documents as public business proof.",
    },
    {
      title: "Connection security",
      body: "When connection-security checks are enabled, we send your connection's IP address to Ipregistry to check for VPNs, proxies, Tor and private relay services. This lookup does not include your account details, messages, identity documents or payment data. A detected service or an unavailable check may prevent access. Ipregistry states that API logs may be retained for up to 12 months for monitoring, alerting and reporting.",
      providerPolicyLabel: "Ipregistry Privacy Policy",
    },
    {
      title: "Optional WhatsApp notifications",
      body: "If this option becomes available and you expressly enable it, Alpha Traders may share your verified phone number and a limited notification template with Meta to deliver request, active Trade Room, or message-waiting alerts through WhatsApp. Alerts do not include chat text, amounts, wallet addresses, bank details, or payment instructions. You can disable either alert category at any time in Settings or reply STOP to revoke WhatsApp consent.",
    },
    {
      title: "Retention and security",
      body: "We use reasonable technical and organizational measures intended to protect information. No internet service or storage system can guarantee absolute security. Records are retained only as reasonably needed for operations, security, disputes, enforcement, and applicable legal requirements, after which they may be deleted or de-identified.",
    },
    {
      title: "Your choices and requests",
      body: "You can update available account and notification settings. Use the dedicated Account Deletion page to request deletion, or contact support to request access, correction, or export of personal information. Some information may need to be retained where reasonably required for security, disputes, fraud prevention, record integrity, or law. We may need to verify the requester before acting.",
    },
    {
      title: "Cookies and similar technology",
      body: "The service may use cookies or local storage for authentication, security, preferences, language, and essential functionality. See the Cookies page for additional information.",
    },
  ],
  ar: [
    {
      title: "طلبات التعلّم وروابط الحملة",
      body: "عند تسجيل اهتمامك بالتعلّم مع مارك، يطّلع المالك على اسمك وبريدك ورسالتك للرد. قد يُرفق رمز رابط حملة معروف لمعرفة أي محتوى جلب الاهتمام. تُستخدم رموز قنوات ومواد محددة فقط؛ لا يُرفق رابط الإحالة الكامل أو كلمات البحث أو معرّفات النقر الإعلاني بهذا القياس. قد يبقى الرمز في علامة تبويب المتصفح نفسها لمدة 30 دقيقة كحد أقصى. نحترم إعدادات Do Not Track وGlobal Privacy Control في هذا القياس. الطلب ليس حجزًا أو اشتراكًا تسويقيًا تلقائيًا.",
    },
    {
      title: "المعلومات التي قد نجمعها",
      body: "بحسب استخدامك للخدمة، قد تشمل البيانات معلومات الحساب والتواصل، وسجلات المصادقة والتحقق، ومعلومات الملف، وعروض السوق، ورسائل الصفقة وسجل حالتها، وتفاصيل الدفع أو المحفظة اللازمة للصفقة، والأدلة المرفوعة، وصور الرسوم البيانية المرفوعة في يومية التداول، وبلاغات الدعم، وتفضيلات الإشعارات، وسجلات الأمان التقنية.",
    },
    {
      title: "موقع اللقاء الاختياري",
      body: "في غرفة تداول مؤهلة للقاء وجهًا لوجه، يمكنك اختيار نقطة اللقاء يدويًا أو طلب موقعك الحالي الدقيق من جهازك. يُحفظ الموقع الذي تؤكد إرساله، بما يشمل خط العرض وخط الطول ودقة الموقع عند توفرها، ضمن رسائل الصفقة ويرتبط بحسابك. يمكن للطرف الآخر في الصفقة وفريق المنصة المخوّل الاطلاع عليه. لا تفعّل هذه الميزة تتبّع الموقع المستمر أو في الخلفية. يؤدي فتح منتقي الخريطة إلى طلب أجزاء الخريطة من OpenStreetMap، الذي يتلقى عنوان IP لاتصالك وطلبات منطقة الخريطة المعروضة. ويؤدي فتح الاتجاهات إلى مشاركة الوجهة المحددة مع مزوّد الخرائط الذي تختاره. تخضع رسائل الموقع لأحكام الاحتفاظ والحذف الموضّحة في هذه السياسة.",
    },
    {
      title: "رقم التواصل عند التسجيل",
      body: "يتطلب التسجيل الجديد رقم واتساب للتواصل حتى يتمكن مالك Alpha Traders وفريق الدعم المخوّل من التواصل معك بشأن الحساب وطلبات الدعم وسلامة السوق. تقديم الرقم لا يُثبت ملكيته ولا يفعّل إشعارات واتساب الاختيارية. لا يظهر الرقم للعامة افتراضيًا.",
    },
    {
      title: "كيف نستخدم المعلومات",
      body: "نعالج المعلومات لتقديم الحساب وميزات السوق، وتنسيق الصفقات، وإظهار إشارات البائع العامة المناسبة، وإرسال الإشعارات، والتحقيق في النزاعات والإساءة، وحماية المنصة، وتطبيق القواعد، وحفظ السجلات، وتحسين الاعتمادية، والوفاء بالمتطلبات القانونية المعمول بها.",
    },
    {
      title: "مراجعة هوية البائع",
      body: "يقدّم صاحب طلب البائع الهوية وفيديو الهوية إلى المالك عبر قناة المراجعة الرسمية على واتساب. يجب إبلاغ مقدم الطلب بالقناة والغرض وشروط الاحتفاظ المعمول بها قبل إرسال الوسائط الحساسة. يحفظ الموقع الطلب وسجل قرار القبول أو الرفض الإداري، وتبقى وثائق الهوية والفيديو خارج الموقع. لا ترفع وثائق الهوية أو فيديو الهوية إلى ملف عام أو غرفة التداول أو Discord أو رسالة غير مطلوبة.",
    },
    {
      title: "إظهار البيانات حسب مرحلة الصفقة",
      body: "تظهر معلومات الصفقة الحساسة حسب مرحلتها ودور المشارك. أرسل فقط المعلومات اللازمة للمعاملة. لا تضع وثائق الهوية أو تفاصيل البنك أو أدلة الدفع أو كلمات المرور أو رموز الاسترداد أو أسرار المحفظة في ملف عام أو Discord أو قنوات التواصل أو رسالة خاصة غير مطلوبة.",
    },
    {
      title: "مزودو الخدمة والإفصاح القانوني",
      body: "قد نشارك المعلومات مع مزودين يساعدون في الاستضافة أو المصادقة أو المراسلة أو الأمان أو التخزين أو الدعم وفق دورهم في الخدمة. وقد نحفظ المعلومات أو نكشفها عند الحاجة المعقولة للتحقيق في إساءة أو حماية المستخدمين أو الخدمة أو تطبيق الشروط أو الاستجابة لطلب قانوني أو الوفاء بالقانون. لا نعامل وثائق الهوية الخاصة كدليل تجاري عام.",
    },
    {
      title: "أمان الاتصال",
      body: "عند تفعيل فحوصات أمان الاتصال، نرسل عنوان IP الخاص باتصالك إلى Ipregistry للتحقق من خدمات VPN والبروكسي وTor وخدمات الترحيل الخاصة. لا يتضمن هذا الفحص بيانات حسابك أو رسائلك أو وثائق هويتك أو بيانات الدفع. قد يُمنع الوصول عند اكتشاف إحدى هذه الخدمات أو عند تعذّر التحقق من الاتصال. يذكر Ipregistry أنه قد يحتفظ بسجلات API لمدة تصل إلى 12 شهرًا لأغراض المراقبة والتنبيه وإعداد التقارير.",
      providerPolicyLabel: "سياسة خصوصية Ipregistry",
    },
    {
      title: "إشعارات WhatsApp الاختيارية",
      body: "إذا أصبح هذا الخيار متاحًا وفعّلته بموافقة صريحة، فقد تشارك Alpha Traders رقم هاتفك الموثّق ونموذج إشعار محدودًا مع Meta لإرسال تنبيهات عن الطلبات أو غرفة التداول النشطة أو وجود رسالة بانتظارك عبر WhatsApp. لا تتضمن التنبيهات نص المحادثة أو المبالغ أو عناوين المحافظ أو تفاصيل البنك أو تعليمات الدفع. يمكنك إيقاف أي فئة من الإعدادات في أي وقت أو الرد بكلمة STOP لسحب موافقة WhatsApp.",
    },
    {
      title: "الاحتفاظ والأمان",
      body: "نستخدم إجراءات تقنية وتنظيمية معقولة لحماية المعلومات. لا يمكن لأي خدمة إنترنت أو نظام تخزين ضمان الأمان المطلق. نحتفظ بالسجلات بقدر الحاجة المعقولة للتشغيل والأمان والنزاعات وتطبيق القواعد والمتطلبات القانونية، ثم قد نحذفها أو نزيل ارتباطها بالهوية.",
    },
    {
      title: "خياراتك وطلباتك",
      body: "يمكنك تحديث إعدادات الحساب والإشعارات المتاحة. استخدم صفحة حذف الحساب المخصصة لطلب الحذف، أو تواصل مع الدعم لطلب الوصول إلى معلوماتك الشخصية أو تصحيحها أو تصديرها. قد نحتاج للاحتفاظ ببعض المعلومات لأسباب تتعلق بالأمان أو النزاعات أو منع الاحتيال أو سلامة السجلات أو القانون، وقد نتحقق من هوية مقدم الطلب أولًا.",
    },
    {
      title: "الكوكيز والتقنيات المشابهة",
      body: "قد تستخدم الخدمة الكوكيز أو التخزين المحلي للمصادقة والأمان والتفضيلات واللغة والوظائف الأساسية. راجع صفحة الكوكيز لمعلومات إضافية.",
    },
  ],
} as const;

export default async function PrivacyPolicyPage({ params }: { params: Promise<{ locale: string }> }) {
  const { locale: localeParam } = await params;
  const locale = localeParam as AppLocale;
  const isAr = locale === "ar";

  return (
    <section className="section-container page-shell">
      <div className="surface-panel mx-auto max-w-4xl p-5 sm:p-6 md:p-8">
        <h1 className="page-title">{isAr ? "سياسة الخصوصية" : "Privacy Policy"}</h1>
        <p className="mt-4 text-sm leading-7 text-[#D1D5DB] sm:text-base">
          {brandText(isAr
            ? "تشرح هذه السياسة المعلومات التي قد تعالجها Alpha Traders عند استخدام الموقع أو الأكاديمية أو Alpha Exchange، ولماذا نحتاج إليها وكيف نتعامل معها."
            : "This policy explains information Alpha Traders may process when you use the website, academy, or Alpha Exchange, why it is needed, and how it is handled.")}
        </p>

        <div className="mt-8 space-y-4">
          {privacySections[locale].map((section, index) => (
            <article key={section.title} className="rounded-2xl border border-white/10 bg-black/30 p-5">
              <h2 className="text-base font-semibold text-white sm:text-lg">{index + 1}. {brandText(section.title)}</h2>
              <p className="mt-3 text-sm leading-7 text-[#D1D5DB]">{brandText(section.body)}</p>
              {"providerPolicyLabel" in section ? (
                <a className="mt-3 inline-block text-sm text-[#D4AF37] underline underline-offset-4" href="https://ipregistry.co/privacy" rel="noreferrer">
                  {section.providerPolicyLabel}
                </a>
              ) : null}
            </article>
          ))}
        </div>

        <div className="mt-6 border-t border-white/10 pt-5 text-xs leading-6 text-[#9CA3AF]">
          <p>{isAr ? "آخر مراجعة" : "Last reviewed"}: <time dateTime={PRIVACY_LAST_UPDATED}>{PRIVACY_LAST_UPDATED}</time></p>
          <p className="break-words">{isAr ? "طلبات الخصوصية" : "Privacy requests"}: <a className="text-[#D4AF37] underline underline-offset-4" href={`mailto:${BRAND_SUPPORT_EMAIL}`}>{BRAND_SUPPORT_EMAIL}</a></p>
        </div>
      </div>
    </section>
  );
}

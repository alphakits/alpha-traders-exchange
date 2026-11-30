"use client";

import { useEffect, useState } from "react";
import { ArrowUpRight, Check, ChevronDown, Copy, ExternalLink, Globe2, Info, Landmark, MessageCircle, ShieldCheck, Ticket, Wallet } from "lucide-react";
import { directoryText as t, propFirmPartners, type DirectoryLanguage, type DirectoryText, type PropFirmPartner, type PropMarket } from "@/lib/prop-firms/partners";
import { buildPropDirectoryShareUrl, getActivePropOffer, getPartnerActiveOffer, MAX_OFFER_REVIEW_AGE_MS, parseOfferUtc, propFirmOffers, type PropFirmOffer } from "@/lib/prop-firms/offers";
import s from "./offers-directory.module.css";

const copy = {
  eyebrow: t("ALPHA TRADERS · PROP FIRMS", "ALPHA TRADERS · الشركات المموّلة", "ALPHA TRADERS · חברות מימון"),
  title: t("Compare the rules.", "افهم الشروط.", "השוו את הכללים."),
  titleAccent: t("Then choose your account.", "واختَر حسابك بوضوح.", "ואז בחרו חשבון."),
  intro: t("Your starting point for prop-firm comparisons and confirmed Alpha offers. Choose the market, understand the account and check the full cost before paying.", "مكانك لمقارنة شركات التداول الممول وعروض Alpha المؤكدة. اختَر السوق، وافهم الحساب، واحسب التكلفة الكاملة قبل ما تدفع.", "נקודת ההתחלה להשוואת חברות מימון ולהצעות Alpha מאושרות. בחרו שוק, הבינו את החשבון ובדקו את העלות המלאה לפני התשלום."),
  free: t("Open to everyone", "متاح للجميع", "פתוח לכולם"),
  sourceBased: t("Official sources linked", "روابط للمصادر الرسمية", "קישורים למקורות רשמיים"),
  compare: t("Compare companies", "قارن الشركات", "השוו חברות"),
  whatsapp: t("Share on WhatsApp", "شارك على واتساب", "שתפו ב־WhatsApp"),
  copyLink: t("Copy platform link", "انسخ رابط المنصة", "העתקת קישור לפלטפורמה"),
  copied: t("Copied", "تم النسخ", "הועתק"),
  copyFailed: t("Copy failed. Select and copy the link or code manually.", "تعذّر النسخ. حدّد الرابط أو الكود وانسخه يدوياً.", "ההעתקה נכשלה. סמנו והעתיקו ידנית את הקישור או הקוד."),
  pendingTitle: t("Alpha codes are awaiting confirmation", "أكواد Alpha بانتظار التأكيد", "קודי Alpha ממתינים לאישור"),
  pendingText: t("Explore the comparisons now. Discounts and purchase links appear only after the company approves our partnership and the offer is checked.", "تقدر تقارن الآن. الخصومات وروابط الشراء تظهر بعد موافقة الشركة على الشراكة وفحص العرض.", "אפשר להשוות כבר עכשיו. הנחות וקישורי רכישה יוצגו לאחר אישור השותפות ובדיקת ההצעה."),
  activeTitle: t("Confirmed Alpha offers", "عروض Alpha المؤكدة", "הצעות Alpha מאושרות"),
  activeText: t("Read the eligible product, customer conditions and deadline on each offer.", "اقرأ المنتج المشمول وشروط العميل وموعد انتهاء كل عرض.", "קראו בכל הצעה את המוצר הזכאי, תנאי הלקוח ומועד הסיום."),
  directoryTitle: t("Find the right type of account", "أي نوع حساب بدك؟", "איזה סוג חשבון מתאים לכם?"),
  directoryIntro: t("A practical comparison list, with each firm's own terms one tap away.", "مقارنة عملية، وشروط كل شركة قريبة منك بكبسة.", "רשימת השוואה מעשית, עם תנאי כל חברה במרחק לחיצה."),
  filter: t("Filter by market", "فلترة حسب السوق", "סינון לפי שוק"),
  all: t("All companies", "كل الشركات", "כל החברות"),
  futures: t("Futures", "عقود مستقبلية", "חוזים עתידיים"),
  cfds: t("Forex & CFDs", "فوركس وCFD", "פורקס ו־CFD"),
  model: t("Account environment", "نوع بيئة الحساب", "סביבת החשבון"),
  compareFirst: t("Compare first", "قارن أولاً", "מה לבדוק קודם"),
  noCode: t("No active Alpha code yet", "لا يوجد كود Alpha فعّال حالياً", "אין כרגע קוד Alpha פעיל"),
  official: t("Official platform", "المنصة الرسمية", "הפלטפורמה הרשמית"),
  sources: t("Sources & details", "المصادر والتفاصيل", "מקורות ופרטים"),
  reviewed: t("Directory sources checked", "تاريخ فحص مصادر الدليل", "מקורות המדריך נבדקו"),
  note: t("Before purchasing", "قبل الشراء", "לפני רכישה"),
  learningTitle: t("Three terms that change the comparison", "3 مصطلحات بتغيّر المقارنة", "שלושה מושגים שמשנים את ההשוואה"),
  checklistTitle: t("Check the full deal, not just the headline", "افحص العرض كامل قبل القرار", "בדקו את כל פרטי ההצעה"),
  checklistIntro: t("Use the same checks for every company so a low entry price does not hide a cost or condition that matters to you.", "استخدم نفس الفحص لكل شركة حتى تعرف كل تكلفة وشرط مهم إلك، مهما كان سعر البداية.", "בדקו כל חברה באותה דרך כדי להבין את העלות והתנאים החשובים לכם, גם כשמחיר הכניסה נמוך."),
  israelTitle: t("Trading from Israel?", "بتتداول من إسرائيل؟", "סוחרים מישראל?"),
  israelText: t("Check the firm's current country rules for your citizenship, residence and selected product. Evaluation, SIM, live and payout eligibility can differ. An available checkout is not a guarantee of later approval.", "افحص شروط الشركة الحالية حسب الجنسية والإقامة والمنتج المختار. أهلية التقييم وSIM وLive واستلام الدفعات ممكن تختلف. ظهور خيار الشراء لا يضمن الموافقة لاحقاً.", "בדקו את הכללים העדכניים לפי אזרחות, מגורים והמוצר שנבחר. זכאות למבחן, SIM, Live ותשלומים עשויה להיות שונה. אפשרות רכישה אינה מבטיחה אישור בהמשך."),
  freshness: t("These dates refer to the directory sources, not a complete audit of every trading rule. Confirm the latest account terms and final price with the company before purchasing.", "التواريخ تخص فحص مصادر الدليل، وليست تدقيقاً كاملاً لكل قاعدة تداول. أكّد شروط الحساب الحالية والسعر النهائي مع الشركة قبل الشراء.", "התאריכים מתייחסים למקורות המדריך, ולא לבדיקה מלאה של כל כלל מסחר. אשרו מול החברה את תנאי החשבון והמחיר העדכניים לפני הרכישה."),
  disclosure: t("Alpha Traders may earn a commission when you use an approved affiliate link or code. An affiliate code may track a referral without offering a discount. Passing an evaluation or receiving a payout is never guaranteed.", "قد تحصل Alpha Traders على عمولة عند استخدام رابط أو كود شراكة معتمد. بعض الأكواد تسجّل الإحالة بدون خصم. النجاح بالتقييم أو استلام دفعة ليس مضموناً.", "Alpha Traders עשויה לקבל עמלה משימוש בקישור או בקוד שותף מאושר. קוד עשוי לשייך הפניה ללא הנחה. מעבר מבחן או קבלת תשלום אינם מובטחים."),
};

const concepts: { title: DirectoryText; body: DirectoryText }[] = [
  { title: t("Evaluation", "التقييم", "מבחן"), body: t("A paid assessment with targets and loss limits. The purchase pays for participation; it does not guarantee that you pass.", "اختبار مدفوع له أهداف وحدود خسارة. الدفع يعطيك فرصة المشاركة، وليس ضمان النجاح.", "בדיקה בתשלום עם יעדים ומגבלות הפסד. התשלום מאפשר השתתפות ואינו מבטיח מעבר.") },
  { title: t("SIM funded", "مموّل بالمحاكاة · SIM", "מימון מדומה · SIM"), body: t("Trading is simulated. Eligible results may earn real payouts under the firm's rules; the advertised balance is not cash available to withdraw.", "التداول بالمحاكاة. النتائج المستوفية للشروط قد تستحق دفعات حقيقية؛ حجم الحساب المعلن ليس مبلغاً جاهزاً للسحب.", "המסחר מדומה. תוצאות זכאיות עשויות להניב תשלום אמיתי לפי כללי החברה; היתרה המפורסמת אינה כסף זמין למשיכה.") },
  { title: t("Live account", "حساب Live", "חשבון Live"), body: t("Real market execution under a separate agreement. Check selection, country eligibility, data fees and withdrawal rules.", "تنفيذ بالسوق الحقيقي بموجب اتفاق منفصل. افحص شروط الاختيار والبلد ورسوم البيانات وقواعد السحب.", "ביצוע עסקאות בשוק האמיתי לפי הסכם נפרד. בדקו בחירה, זכאות מדינה, עלויות נתונים ותנאי משיכה.") },
];

const checklist: { title: DirectoryText; body: DirectoryText }[] = [
  { title: t("Total cost", "التكلفة الكاملة", "עלות מלאה"), body: t("Entry fee, renewals, resets, activation, market data, taxes and add-ons.", "الدخول، التجديد، إعادة المحاولة، التفعيل، البيانات، الضرائب والإضافات.", "כניסה, חידושים, איפוסים, הפעלה, נתונים, מסים ותוספות.") },
  { title: t("Loss rules", "قواعد الخسارة", "כללי הפסד"), body: t("Static or trailing drawdown, EOD or intraday, daily limits and consistency.", "حد ثابت أو متحرك، نهاية اليوم أو أثناء الجلسة، الحد اليومي والاتساق.", "מגבלה קבועה או נגררת, סוף יום או תוך־יומית, מגבלה יומית ועקביות.") },
  { title: t("Payout conditions", "شروط السحب", "תנאי תשלום"), body: t("Qualifying days, buffer, minimum and cap, profit share and payment method.", "الأيام المؤهلة، هامش الأمان، الحد الأدنى والسقف، حصتك وطريقة الاستلام.", "ימים מזכים, כרית ביטחון, מינימום ותקרה, חלוקת רווח ודרך תשלום.") },
  { title: t("Your trading style", "طريقة تداولك", "סגנון המסחר"), body: t("News, overnight holding, copy trading, permitted instruments and account version.", "الأخبار، التبييت، نسخ الصفقات، الأدوات المسموحة ونسخة الحساب.", "חדשות, החזקה בלילה, העתקת עסקאות, מכשירים מותרים וגרסת החשבון.") },
];

function dateLabel(value: string, language: DirectoryLanguage) {
  return new Intl.DateTimeFormat(language === "ar" ? "ar-IL" : language === "he" ? "he-IL" : "en-GB", { dateStyle: "medium", timeZone: "Asia/Jerusalem" }).format(new Date(`${value}T12:00:00Z`));
}

function offerDeadline(value: string, language: DirectoryLanguage) {
  return new Intl.DateTimeFormat(language === "ar" ? "ar-IL" : language === "he" ? "he-IL" : "en-GB", { dateStyle: "medium", timeStyle: "short", timeZone: "Asia/Jerusalem" }).format(new Date(value));
}

export function ActivePropOffer({ partner, offer, language, now, onRefresh }: { partner: PropFirmPartner; offer: PropFirmOffer; language: DirectoryLanguage; now: number; onRefresh: () => void }) {
  const [copied, setCopied] = useState(false);
  const [failed, setFailed] = useState(false);
  const active = getActivePropOffer(partner, offer, now);
  if (!active) return null;
  const label = (value: DirectoryText) => value[language];
  const stillActive = () => {
    const valid = getActivePropOffer(partner, offer, Date.now());
    if (!valid) onRefresh();
    return valid;
  };
  async function copyCode() {
    setCopied(false); setFailed(false);
    const current = stillActive();
    if (!current?.couponCode) return;
    try { await navigator.clipboard.writeText(current.couponCode); setCopied(true); }
    catch { setFailed(true); }
  }
  return <div className={s.activeOffer}>
    <p className={s.offerLabel}><Ticket size={14} />{label(active.kind === "discount" ? t("Confirmed discount", "خصم مؤكد", "הנחה מאושרת") : t("Approved referral", "إحالة معتمدة", "הפניה מאושרת"))}</p>
    <h4>{label(active.title)}</h4><p>{label(active.terms)}</p>
    {active.couponCode && <div className={s.codeRow}><code dir="ltr">{active.couponCode}</code><button type="button" onClick={copyCode} className={s.smallButton}>{copied ? <Check size={15} /> : <Copy size={15} />}{copied ? label(copy.copied) : label(active.kind === "discount" ? t("Copy discount code", "انسخ كود الخصم", "העתקת קוד הנחה") : t("Copy referral code", "انسخ كود الإحالة", "העתקת קוד הפניה"))}</button></div>}
    {failed && <p className={s.copyError} role="status">{label(copy.copyFailed)}</p>}
    <div className={s.offerFoot}>
      <a href={active.affiliateUrl} target="_blank" rel="sponsored noopener noreferrer" onClick={event => { if (!stillActive()) event.preventDefault(); }} className={s.primaryButton}>{label(t("View eligible account", "افتح الحساب المشمول", "לחשבון הזכאי"))}<ArrowUpRight size={16} /></a>
      <a href={active.sourceUrl} target="_blank" rel="noopener noreferrer" className={s.textLink}>{label(t("Offer source", "مصدر العرض", "מקור ההצעה"))}<ExternalLink size={13} /></a>
    </div>
    <p className={s.deadline}>{active.expiresAt ? <>{label(t("Ends", "ينتهي", "מסתיים"))}: <time dateTime={active.expiresAt}>{offerDeadline(active.expiresAt, language)}</time> · {label(t("Jerusalem time", "بتوقيت القدس", "שעון ירושלים"))}</> : label(t("No fixed deadline is published. Confirm the offer at checkout.", "لا يوجد موعد انتهاء ثابت منشور. أكّد العرض عند الدفع.", "לא פורסם מועד סיום קבוע. אשרו את ההצעה בעת התשלום."))}</p>
  </div>;
}

export function OffersDirectory({ locale, initialLanguage, initialNow, partners = propFirmPartners, offers = propFirmOffers }: { locale: "ar" | "en"; initialLanguage?: DirectoryLanguage; initialNow: number; partners?: readonly PropFirmPartner[]; offers?: readonly PropFirmOffer[] }) {
  const [language, setLanguage] = useState<DirectoryLanguage>(initialLanguage ?? locale);
  const [filter, setFilter] = useState<"all" | PropMarket>("all");
  const [now, setNow] = useState(initialNow);
  const [linkCopied, setLinkCopied] = useState(false);
  const [linkCopyFailed, setLinkCopyFailed] = useState(false);
  const label = (value: DirectoryText) => value[language];
  const activeOffers = partners.flatMap(partner => { const offer = getPartnerActiveOffer(partner, offers, now); return offer ? [{ partner, offer }] : []; });
  const visiblePartners = filter === "all" ? partners : partners.filter(partner => partner.markets.includes(filter));
  const shareUrl = buildPropDirectoryShareUrl(locale, language);
  const shareText = `${label(t("Compare prop-firm accounts and confirmed offers on the Alpha Traders platform.", "قارن حسابات الشركات المموّلة والعروض المؤكدة على منصة Alpha Traders.", "השוו חשבונות חברות מימון והצעות מאושרות בפלטפורמת Alpha Traders."))}\n${shareUrl}`;

  useEffect(() => {
    const refresh = () => setNow(Date.now());
    refresh();
    window.addEventListener("focus", refresh);
    document.addEventListener("visibilitychange", refresh);
    return () => { window.removeEventListener("focus", refresh); document.removeEventListener("visibilitychange", refresh); };
  }, []);
  useEffect(() => {
    const boundaries = offers.flatMap(offer => {
      const verified = parseOfferUtc(offer.verifiedAt);
      return [parseOfferUtc(offer.startsAt), parseOfferUtc(offer.expiresAt), verified === null ? null : verified + MAX_OFFER_REVIEW_AGE_MS];
    }).filter((time): time is number => time !== null && time > now);
    if (!boundaries.length) return;
    const timer = window.setTimeout(() => setNow(Date.now()), Math.min(Math.min(...boundaries) - now + 20, 2_147_483_647));
    return () => window.clearTimeout(timer);
  }, [now, offers]);

  function changeLanguage(next: DirectoryLanguage) {
    setLanguage(next); setLinkCopied(false); setLinkCopyFailed(false);
    const url = new URL(window.location.href);
    if (next === locale) url.searchParams.delete("lang"); else url.searchParams.set("lang", next);
    window.history.replaceState(null, "", url.toString());
  }
  async function copyPlatformLink() {
    setLinkCopied(false); setLinkCopyFailed(false);
    try { await navigator.clipboard.writeText(shareUrl); setLinkCopied(true); }
    catch { setLinkCopyFailed(true); }
  }

  return <div className={s.directory} lang={language} dir={language === "en" ? "ltr" : "rtl"}>
    <div className={s.topLine}><p className={s.eyebrow}><Landmark size={15} />{label(copy.eyebrow)}</p><div className={s.languages} aria-label={label(t("Directory language", "لغة الدليل", "שפת המדריך"))}>{(["ar", "en", "he"] as const).map(value => <button key={value} type="button" lang={value} aria-pressed={language === value} onClick={() => changeLanguage(value)}>{value === "ar" ? "العربية" : value === "he" ? "עברית" : "English"}</button>)}</div></div>
    <header className={s.hero}>
      <div><div className={s.heroMeta}><span><Globe2 size={13} />{label(copy.free)}</span><span><ShieldCheck size={13} />{label(copy.sourceBased)}</span></div><h1>{label(copy.title)}<br /><span>{label(copy.titleAccent)}</span></h1><p className={s.intro}>{label(copy.intro)}</p><div className={s.heroActions}><a href="#compare" className={s.primaryButton}>{label(copy.compare)}<ArrowUpRight size={17} /></a><a href={`https://wa.me/?text=${encodeURIComponent(shareText)}`} target="_blank" rel="noopener noreferrer" className={s.secondaryButton}><MessageCircle size={17} />{label(copy.whatsapp)}</a></div></div>
      <aside className={s.heroPanel} aria-label={label(t("Start with these checks", "ابدأ بهالفحص", "התחילו מהבדיקות האלה"))}><p>{label(t("BEFORE THE COUPON", "قبل كود الخصم", "לפני קוד ההנחה"))}</p><strong>{label(t("The account must fit your trading.", "الحساب لازم يناسب تداولك.", "החשבון צריך להתאים למסחר שלכם."))}</strong><ol><li><span>01</span>{label(t("Choose your market", "اختَر سوقك", "בחרו שוק"))}</li><li><span>02</span>{label(t("Understand the loss limits", "افهم حدود الخسارة", "הבינו את מגבלות ההפסד"))}</li><li><span>03</span>{label(t("Check the total cost", "افحص التكلفة كاملة", "בדקו את העלות המלאה"))}</li></ol></aside>
    </header>

    <section className={s.offerStatus} aria-label={label(copy.activeTitle)}><div className={s.statusIcon}><Ticket size={22} /></div><div><h2>{label(activeOffers.length ? copy.activeTitle : copy.pendingTitle)}</h2><p>{label(activeOffers.length ? copy.activeText : copy.pendingText)}</p></div><span className={s.countPill}>{partners.length} {label(t("companies", "شركات", "חברות"))}</span></section>

    <section id="compare" className={s.comparison} aria-labelledby="prop-comparison-title"><div className={s.sectionHeading}><div><h2 id="prop-comparison-title">{label(copy.directoryTitle)}</h2><p>{label(copy.directoryIntro)}</p></div><div className={s.filters} aria-label={label(copy.filter)}>{(["all", "futures", "cfds"] as const).map(value => <button type="button" key={value} aria-pressed={filter === value} onClick={() => setFilter(value)}>{label(copy[value])}<span>{value === "all" ? partners.length : partners.filter(partner => partner.markets.includes(value)).length}</span></button>)}</div></div>
      <div className={s.cards}>{visiblePartners.map(partner => {
        const offer = getPartnerActiveOffer(partner, offers, now);
        const firmShare = `${partner.name} · ${label(t("Compare on Alpha Traders", "قارن على Alpha Traders", "השוו ב־Alpha Traders"))}\n${buildPropDirectoryShareUrl(locale, language, partner.id)}`;
        return <article key={partner.id} id={partner.id} className={s.firmCard} aria-labelledby={`${partner.id}-title`}><div className={s.cardHeader}><span className={s.monogram} aria-hidden="true" dir="ltr">{partner.initials}</span><div><h3 id={`${partner.id}-title`} dir="ltr">{partner.name}</h3><div className={s.marketTags}>{partner.markets.map(market => <span key={market}>{label(copy[market])}</span>)}</div></div></div><p className={s.summary}>{label(partner.summary)}</p><dl className={s.facts}><div><dt>{label(copy.model)}</dt><dd>{label(partner.accountModel)}</dd></div><div><dt>{label(copy.compareFirst)}</dt><dd>{label(partner.compare)}</dd></div></dl>
          {offer ? <ActivePropOffer key={offer.id} partner={partner} offer={offer} language={language} now={now} onRefresh={() => setNow(Date.now())} /> : <p className={s.pendingCode}><Ticket size={14} />{label(copy.noCode)}</p>}
          <details className={s.sources}><summary><Info size={14} />{label(copy.sources)}<ChevronDown size={15} className={s.chevron} /></summary><div><p><strong>{label(copy.note)}:</strong> {label(partner.note)}</p><ul>{partner.sources.map(source => <li key={source.url}><a href={source.url} target="_blank" rel="noopener noreferrer">{label(source.label)}<ExternalLink size={13} /></a></li>)}</ul><p className={s.checked}>{label(copy.reviewed)}: <time dateTime={partner.sourcesCheckedOn}>{dateLabel(partner.sourcesCheckedOn, language)}</time></p></div></details>
          <div className={s.cardActions}><a href={partner.officialUrl} target="_blank" rel="noopener noreferrer" className={s.secondaryButton}>{label(copy.official)}<ExternalLink size={14} /></a><a href={`https://wa.me/?text=${encodeURIComponent(firmShare)}`} target="_blank" rel="noopener noreferrer" className={s.shareButton} aria-label={`${label(copy.whatsapp)}: ${partner.name}`}><MessageCircle size={18} /></a></div>
        </article>;
      })}</div>
    </section>

    <section className={s.concepts} aria-labelledby="prop-concepts-title"><h2 id="prop-concepts-title">{label(copy.learningTitle)}</h2><div>{concepts.map((concept, index) => <article key={index}><span>{String(index + 1).padStart(2, "0")}</span><h3>{label(concept.title)}</h3><p>{label(concept.body)}</p></article>)}</div></section>
    <section className={s.checklist} aria-labelledby="prop-checklist-title"><div className={s.sectionHeading}><div><p className={s.eyebrow}><Wallet size={15} />{label(t("A SMARTER COMPARISON", "مقارنة أوضح", "השוואה ברורה יותר"))}</p><h2 id="prop-checklist-title">{label(copy.checklistTitle)}</h2><p>{label(copy.checklistIntro)}</p></div></div><div className={s.checkGrid}>{checklist.map((item, index) => <article key={index}><Check size={18} /><div><h3>{label(item.title)}</h3><p>{label(item.body)}</p></div></article>)}</div></section>
    <section className={s.countryNote}><Globe2 size={23} /><div><h2>{label(copy.israelTitle)}</h2><p>{label(copy.israelText)}</p></div></section>
    <footer className={s.footer}><p>{label(copy.freshness)}</p><p>{label(copy.disclosure)}</p><p><a href={`/${locale}/prop-firms`} className={s.textLink}>{label(t("Detailed member guides · sign-in required", "أدلة الأعضاء التفصيلية · تحتاج تسجيل دخول", "מדריכים מפורטים לחברים · נדרשת כניסה"))}<ArrowUpRight size={14} /></a></p><div className={s.footerShare}><button type="button" onClick={copyPlatformLink} className={s.secondaryButton}>{linkCopied ? <Check size={16} /> : <Copy size={16} />}{label(linkCopied ? copy.copied : copy.copyLink)}</button><a href={`https://wa.me/?text=${encodeURIComponent(shareText)}`} target="_blank" rel="noopener noreferrer" className={s.textLink}><MessageCircle size={16} />{label(copy.whatsapp)}</a></div>{linkCopyFailed && <p role="status" className={s.copyError}>{label(copy.copyFailed)} <a href={shareUrl}>{shareUrl}</a></p>}</footer>
  </div>;
}

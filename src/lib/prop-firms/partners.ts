/** Public comparison content. This is independent of the dated member calculators. */
export type DirectoryLanguage = "ar" | "en" | "he";
export type DirectoryText = Record<DirectoryLanguage, string>;
export const directoryText = (en: string, ar: string, he: string): DirectoryText => ({ en, ar, he });
export type PartnerId = "apex" | "topstep" | "ftmo" | "fundednext" | "earn2trade" | "alpha-capital-group" | "fundingpips";
export type PropMarket = "futures" | "cfds";
export type PartnerApproval = "pending" | "approved" | "suspended";
export type DirectorySource = { label: DirectoryText; url: string };
export type PropFirmPartner = {
  id: PartnerId;
  name: string;
  initials: string;
  markets: readonly PropMarket[];
  summary: DirectoryText;
  accountModel: DirectoryText;
  compare: DirectoryText;
  note: DirectoryText;
  officialUrl: string;
  sources: readonly DirectorySource[];
  sourcesCheckedOn: string;
  affiliateStatus: PartnerApproval;
  approvedCode: string | null;
  affiliateUrl: string | null;
};

// This date describes the directory sources below, not each firm's detailed rules.
export const DIRECTORY_SOURCES_CHECKED_ON = "2026-11-30";
const t = directoryText;
const pending = { affiliateStatus: "pending" as const, approvedCode: null, affiliateUrl: null };
const rules = t("Official rules", "الشروط الرسمية", "הכללים הרשמיים");
const eligibility = t("Country eligibility", "الدول والأهلية", "זכאות לפי מדינה");

export const propFirmPartners: readonly PropFirmPartner[] = [
  {
    ...pending, id: "apex", name: "Apex Trader Funding", initials: "AP", markets: ["futures"],
    summary: t("Futures evaluations with different drawdown models. Match the account version before comparing the offer.", "تقييمات للعقود المستقبلية بطرق مختلفة لحساب حد الخسارة. حدّد نسخة الحساب قبل مقارنة العرض.", "מבחני חוזים עתידיים עם שיטות שונות לחישוב מגבלת ההפסד. בדקו את גרסת החשבון לפני השוואת ההצעה."),
    accountModel: t("Evaluation → simulated Performance Account (PA). A live invitation has separate terms.", "تقييم ← حساب أداء بالمحاكاة (PA). الدعوة لحساب Live لها شروط منفصلة.", "מבחן → חשבון ביצועים מדומה (PA). הזמנה לחשבון Live כפופה לתנאים נפרדים."),
    compare: t("Check EOD versus intraday drawdown, activation costs and the payout rules for your account version.", "قارن حد الخسارة بنهاية اليوم أو أثناء الجلسة، ورسوم التفعيل، وشروط السحب لنسخة حسابك.", "השוו מגבלת הפסד בסוף היום מול תוך־יומית, עלויות הפעלה ותנאי משיכה של גרסת החשבון."),
    note: t("Offers depend on the account version. Only confirmed Alpha codes will appear here.", "العرض يعتمد على نسخة الحساب. نعرض هنا أكواد Alpha بعد تأكيد صلاحيتها فقط.", "ההצעה תלויה בגרסת החשבון. יוצגו כאן רק קודי Alpha שאושרו."),
    officialUrl: "https://apextraderfunding.com/",
    sources: [
      { label: rules, url: "https://apextraderfunding.com/help-center/" },
      { label: t("EOD account rules", "قواعد حساب EOD", "כללי חשבון EOD"), url: "https://apextraderfunding.com/help-center/eod-trailing-drawdown-accounts/eod-evaluations/" },
    ], sourcesCheckedOn: DIRECTORY_SOURCES_CHECKED_ON,
  },
  {
    ...pending, id: "topstep", name: "Topstep", initials: "TS", markets: ["futures"],
    summary: t("A futures route from Trading Combine to Express Funded Account, with a separate path to live trading.", "مسار للعقود المستقبلية من Trading Combine إلى Express Funded، مع انتقال منفصل للتداول Live.", "מסלול חוזים עתידיים מ־Trading Combine לחשבון Express Funded, עם מסלול נפרד למסחר Live."),
    accountModel: t("Trading Combine and XFA are simulated. A Live Funded Account follows separate selection and rules.", "Trading Combine وXFA حسابات محاكاة. حساب Live له اختيار وشروط منفصلة.", "Trading Combine ו־XFA הם חשבונות מדומים. חשבון Live כפוף לבחירה ולכללים נפרדים."),
    compare: t("Compare the billing and activation paths, then the XFA payout conditions. Country access can differ for live accounts.", "قارن مسارات الدفع والتفعيل، ثم شروط سحب XFA. أهلية حساب Live قد تختلف حسب البلد.", "השוו מסלולי תשלום והפעלה, ואז את תנאי המשיכה ב־XFA. זכאות ל־Live עשויה להשתנות לפי מדינה."),
    note: t("Affiliate-code benefits can be limited to a new customer's first eligible purchase.", "ميزة كود الشراكة قد تكون محدودة بأول عملية شراء مؤهلة للعميل الجديد.", "הטבת קוד שותף עשויה להיות מוגבלת לרכישה הזכאית הראשונה של לקוח חדש."),
    officialUrl: "https://www.topstep.com/",
    sources: [
      { label: rules, url: "https://help.topstep.com/en/articles/8284099-topstep-program-overview" },
      { label: eligibility, url: "https://help.topstep.com/en/articles/8284116-am-i-eligible-to-trade-with-topstep" },
      { label: t("Code conditions", "شروط الأكواد", "תנאי קודים"), url: "https://www.topstep.com/affiliate-terms-and-conditions" },
    ], sourcesCheckedOn: DIRECTORY_SOURCES_CHECKED_ON,
  },
  {
    ...pending, id: "ftmo", name: "FTMO", initials: "FT", markets: ["cfds", "futures"],
    summary: t("Separate CFD and Futures programmes. Choose the product first: their fees, rules and availability are different.", "برامج منفصلة لـCFD وللعقود المستقبلية. اختَر المنتج أولاً؛ الرسوم والشروط والتوافر تختلف.", "תוכניות נפרדות ל־CFD ולחוזים עתידיים. בחרו קודם מוצר: העמלות, הכללים והזמינות שונים."),
    accountModel: t("CFD accounts are simulated. Futures has simulated stages and separate live-account eligibility.", "حسابات CFD بالمحاكاة. العقود المستقبلية لها مراحل محاكاة وأهلية منفصلة لحساب Live.", "חשבונות CFD מדומים. בחוזים עתידיים יש שלבי סימולציה וזכאות נפרדת לחשבון Live."),
    compare: t("Compare the selected product's evaluation, loss limits and reward conditions. Do not mix CFD and Futures terms.", "قارن التقييم وحدود الخسارة وشروط المكافآت للمنتج المختار. لا تخلط شروط CFD مع Futures.", "השוו מבחן, מגבלות הפסד ותנאי תגמול של המוצר שנבחר. אל תערבבו תנאי CFD ו־Futures."),
    note: t("A Futures affiliate code tracks a referral and does not reduce the price. Any official discount is separate.", "كود شراكة Futures لتسجيل الإحالة ولا يخفّض السعر. أي خصم رسمي منفصل عنه.", "קוד שותף ב־Futures משייך הפניה ואינו מפחית את המחיר. הנחה רשמית, אם קיימת, נפרדת ממנו."),
    officialUrl: "https://ftmo.com/en/",
    sources: [
      { label: eligibility, url: "https://ftmo.com/en/faq/who-can-join-ftmo/" },
      { label: t("Futures live eligibility", "أهلية Futures Live", "זכאות ל־Futures Live"), url: "https://ftmo.com/en/futures/faq/who-is-eligible-for-a-live-funded-account/" },
      { label: t("Referral-code explanation", "شرح كود الإحالة", "הסבר קוד הפניה"), url: "https://ftmo.com/en/faq/what-is-my-affiliate-code-and-how-do-traders-use-it/" },
    ], sourcesCheckedOn: DIRECTORY_SOURCES_CHECKED_ON,
  },
  {
    ...pending, id: "fundednext", name: "FundedNext", initials: "FN", markets: ["cfds", "futures"],
    summary: t("CFD and Futures programmes have their own terms. Compare the exact model and trading product you intend to buy.", "برامج CFD وFutures لها شروطها الخاصة. قارن نموذج الحساب والمنتج الذي تنوي شراءه بالضبط.", "לתוכניות CFD ו־Futures תנאים משלהן. השוו את הדגם והמוצר המדויקים שאתם מתכוונים לקנות."),
    accountModel: t("Check the selected programme's simulated stages and any separate live transition requirements.", "افحص مراحل المحاكاة في البرنامج المختار وأي شروط منفصلة للانتقال إلى Live.", "בדקו את שלבי הסימולציה בתוכנית שנבחרה ואת הדרישות הנפרדות למעבר ל־Live, אם קיים."),
    compare: t("Read the product-specific country list, evaluation stages, drawdown rules and full purchase cost.", "اقرأ قائمة الدول الخاصة بالمنتج، ومراحل التقييم، وقواعد الخسارة، وتكلفة الشراء الكاملة.", "קראו את רשימת המדינות למוצר, שלבי המבחן, כללי ההפסד והעלות המלאה."),
    note: t("Approval for a simulated account does not itself confirm eligibility for a live account.", "الموافقة على حساب محاكاة لا تعني بحد ذاتها الأهلية لحساب Live.", "אישור לחשבון מדומה אינו מאשר כשלעצמו זכאות לחשבון Live."),
    officialUrl: "https://fundednext.com/",
    sources: [
      { label: t("CFD country rules", "دول CFD وشروطها", "כללי מדינות ל־CFD"), url: "https://help.fundednext.com/en/articles/8020080-are-any-countries-restricted-on-fundednext-cfds" },
      { label: t("Futures country rules", "دول Futures وشروطها", "כללי מדינות ל־Futures"), url: "https://helpfutures.fundednext.com/en/articles/17228971-are-any-countries-restricted-on-fundednext-futures" },
      { label: t("Official programme", "البرنامج الرسمي", "התוכנית הרשמית"), url: "https://fundednext.com/partners" },
    ], sourcesCheckedOn: DIRECTORY_SOURCES_CHECKED_ON,
  },
  {
    ...pending, id: "earn2trade", name: "Earn2Trade", initials: "E2T", markets: ["futures"],
    summary: t("Futures evaluations followed by a funding offer from a partner firm after the required checks.", "تقييمات للعقود المستقبلية، وبعد اجتيازها واستكمال الفحص يصدر عرض التمويل من شركة شريكة.", "מבחני חוזים עתידיים שלאחריהם מוצעת תוכנית מימון מחברת שותפה, בכפוף לבדיקות הנדרשות."),
    accountModel: t("Evaluation is simulated. Partner firms offer LiveSim or Live accounts under their applicable terms.", "التقييم بالمحاكاة. الشركات الشريكة تقدم LiveSim أو Live بحسب شروطها المطبقة.", "המבחן מדומה. חברות שותפות מציעות חשבונות LiveSim או Live לפי התנאים החלים."),
    compare: t("Compare evaluation costs with the later partner's funded-account rules, data costs and withdrawal requirements.", "قارن تكلفة التقييم مع شروط الحساب الممول لدى الشريك لاحقاً، ورسوم البيانات ومتطلبات السحب.", "השוו עלויות מבחן מול כללי החשבון הממומן אצל השותף, עלויות נתונים ודרישות משיכה."),
    note: t("Check the purchase date: new and legacy subscriptions can follow different rules.", "افحص تاريخ الشراء؛ الاشتراكات الجديدة والقديمة قد تتبع شروطاً مختلفة.", "בדקו את תאריך הרכישה: מנויים חדשים וותיקים עשויים לפעול לפי כללים שונים."),
    officialUrl: "https://www.earn2trade.com/",
    sources: [
      { label: rules, url: "https://help.earn2trade.com/en/articles/5941958-what-are-the-evaluation-rules" },
      { label: t("After the evaluation", "بعد التقييم", "לאחר המבחן"), url: "https://help.earn2trade.com/en/articles/6877364-what-happens-when-i-complete-my-evaluation" },
      { label: t("November rule update", "تحديث شروط نوفمبر", "עדכון הכללים בנובמבר"), url: "https://www.earn2trade.com/blog/earn2trade-rule-updates-november-2026" },
    ], sourcesCheckedOn: DIRECTORY_SOURCES_CHECKED_ON,
  },
  {
    ...pending, id: "alpha-capital-group", name: "Alpha Capital Group", initials: "AC", markets: ["cfds"],
    summary: t("CFD assessments with several programme choices. Check the selected plan and any paid options as one package.", "تقييمات CFD بخيارات برامج متعددة. افحص البرنامج المختار وكل إضافة مدفوعة كحزمة واحدة.", "מבחני CFD עם כמה מסלולים. בדקו יחד את התוכנית שנבחרה וכל תוספת בתשלום."),
    accountModel: t("Assessment and Qualified Accounts use simulated funds; eligible performance fees follow the programme terms.", "التقييم والحساب المؤهل يستخدمان أموالاً محاكاة؛ مكافآت الأداء المستحقة بحسب شروط البرنامج.", "חשבונות המבחן והחשבונות המוסמכים משתמשים בכספים מדומים; דמי ביצוע זכאים כפופים לתנאי התוכנית."),
    compare: t("Compare the assessment path, loss limits, payout schedule and add-ons before confirming the final price.", "قارن مراحل التقييم وحدود الخسارة وجدول السحب والإضافات قبل تأكيد السعر النهائي.", "השוו שלבי מבחן, מגבלות הפסד, מועדי תגמול ותוספות לפני אישור המחיר הסופי."),
    note: t("The published country guide lists Israel; confirm the current signup options and complete the required checks.", "دليل الدول المنشور يذكر إسرائيل؛ تأكد من خيارات التسجيل الحالية وأكمل الفحوص المطلوبة.", "מדריך המדינות שפורסם כולל את ישראל; אשרו את אפשרויות ההרשמה העדכניות והשלימו את הבדיקות הנדרשות."),
    officialUrl: "https://alphacapitalgroup.uk/",
    sources: [
      { label: eligibility, url: "https://alphacapitalgroup.uk/resources/alpha-capital-country-availability-2026" },
      { label: t("Official help centre", "مركز المساعدة الرسمي", "מרכז העזרה הרשמי"), url: "https://help.alphacapitalgroup.uk/" },
    ], sourcesCheckedOn: DIRECTORY_SOURCES_CHECKED_ON,
  },
  {
    ...pending, id: "fundingpips", name: "FundingPips", initials: "FP", markets: ["cfds"],
    summary: t("CFD programmes with model-specific evaluation and reward conditions. Select the exact plan before comparing.", "برامج CFD بشروط تقييم ومكافآت خاصة بكل نموذج. اختَر الخطة الدقيقة قبل المقارنة.", "תוכניות CFD עם תנאי מבחן ותגמול לפי דגם. בחרו את התוכנית המדויקת לפני השוואה."),
    accountModel: t("Check the simulated account terms for the selected evaluation and Master model.", "افحص شروط حساب المحاكاة لنموذج التقييم وMaster المختار.", "בדקו את תנאי החשבון המדומה של דגם המבחן וה־Master שנבחרו."),
    compare: t("Compare loss limits, news and holding rules, reward cycles and optional features for your purchased model.", "قارن حدود الخسارة وقواعد الأخبار والتبييت ودورات المكافآت والإضافات لنموذجك المشتَرى.", "השוו מגבלות הפסד, כללי חדשות והחזקת עסקאות, מחזורי תגמול ותוספות של הדגם הנרכש."),
    note: t("A similar account size does not mean the same rules across FundingPips models.", "تشابه حجم الحساب لا يعني أن شروط نماذج FundingPips متطابقة.", "גודל חשבון דומה אינו אומר שהכללים זהים בין דגמי FundingPips."),
    officialUrl: "https://fundingpips.com/",
    sources: [
      { label: rules, url: "https://help.fundingpips.com/hc/en-us/articles/44390730743825-Get-Started" },
      { label: t("Official help centre", "مركز المساعدة الرسمي", "מרכז העזרה הרשמי"), url: "https://help.fundingpips.com/" },
    ], sourcesCheckedOn: DIRECTORY_SOURCES_CHECKED_ON,
  },
];

/** Exact hosts only; add a provider-issued tracking host only after verification. */
export const PARTNER_URL_POLICY: Record<PartnerId, { affiliate: readonly string[]; source: readonly string[] }> = {
  apex: { affiliate: ["apextraderfunding.com", "www.apextraderfunding.com"], source: ["apextraderfunding.com", "www.apextraderfunding.com", "support.apextraderfunding.com"] },
  topstep: { affiliate: ["topstep.com", "www.topstep.com", "dashboard.topstep.com"], source: ["topstep.com", "www.topstep.com", "help.topstep.com"] },
  ftmo: { affiliate: ["ftmo.com", "www.ftmo.com", "trader.ftmo.com", "futures.ftmo.com"], source: ["ftmo.com", "www.ftmo.com"] },
  fundednext: { affiliate: ["fundednext.com", "www.fundednext.com"], source: ["fundednext.com", "www.fundednext.com", "help.fundednext.com", "helpfutures.fundednext.com"] },
  earn2trade: { affiliate: ["earn2trade.com", "www.earn2trade.com"], source: ["earn2trade.com", "www.earn2trade.com", "help.earn2trade.com"] },
  "alpha-capital-group": { affiliate: ["alphacapitalgroup.uk", "www.alphacapitalgroup.uk", "app.alphacapitalgroup.uk"], source: ["alphacapitalgroup.uk", "www.alphacapitalgroup.uk", "help.alphacapitalgroup.uk"] },
  fundingpips: { affiliate: ["fundingpips.com", "www.fundingpips.com"], source: ["fundingpips.com", "www.fundingpips.com", "help.fundingpips.com"] },
};

export function getPropFirmPartner(id: string): PropFirmPartner | undefined {
  return propFirmPartners.find(partner => partner.id === id);
}

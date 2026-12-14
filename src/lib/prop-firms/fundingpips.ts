import { text as t, type AccountTier, type FirmProgram, type Localized, type PropFirm } from "./types";

const help = "https://help.fundingpips.com/hc/en-us/articles/";
const legacy = { title: "Rules for purchases before 28 September 2026", url: help + "51307058233361-FundingPips-Legacy-Rules" };
const payoutMethods = { title: "Reward requests, methods, minimums and processing", url: help + "34504564970385-Reward-Methods" };
const overview = { title: "FundingPips model selection and fees", url: help + "44390730743825-Get-Started" };
const commonSizes = [5000, 10000, 25000, 50000, 100000];
const liteSizes = [25000, 50000, 100000];
const noDays = t("There is no minimum trading-day count or evaluation deadline.", "لا يوجد حد أدنى لأيام التداول أو مهلة لإنهاء الامتحان.");
const onDemand = t("On Demand pays 100% once the best day is at most 35% of total profit and seven days have each earned at least 0.5% of starting capital. Both counters reset after payment. A 1% loss on one trade idea triggers a strike. A second strike halves the split, a third reduces it to 20%, and a fourth closes the account.", "تدفع دورة On Demand حصة 100% عندما لا يتجاوز أفضل يوم 35% من إجمالي الربح، مع سبعة أيام ربح كل منها 0.5% على الأقل من رأس المال الابتدائي. يُعاد الحساب بعد كل دفعة. خسارة 1% في فكرة تداول واحدة تعطي إنذاراً. الثاني ينصّف الحصة، والثالث يخفضها إلى 20%، والرابع يغلق الحساب.");
const dailyLite = t("Request 80% of eligible gross profit as often as the dashboard permits within a day. Each request requires at least 1% of the starting Master account size.", "يمكن طلب حصة 80% عدة مرات خلال اليوم عند توافر المبلغ في اللوحة. كل طلب يحتاج 1% من حجم حساب Master الابتدائي على الأقل.");
const marketEvents = t("On Master, an affected instrument’s profits can be deducted for opening or closing within five minutes either side of a restricted release, or from five minutes before a speech to five minutes after it ends. An order opened at least five hours earlier is exempt. Check the dashboard calendar. Deliberately targeting news is prohibited.", "في Master قد تُحذف أرباح الأداة المتأثرة عند الفتح أو الإغلاق خلال خمس دقائق قبل الخبر المقيّد أو بعده، أو من خمس دقائق قبل الخطاب إلى خمس بعد نهايته. الصفقة المفتوحة قبل الحدث بخمس ساعات على الأقل مستثناة. راجع تقويم اللوحة؛ يُمنع استهداف الأخبار عمداً.");
const swing = t("Evaluation permits overnight and weekend holding. On Master the Swing add-on enables holding through scheduled closures. Without it, automatic flattening applies.", "يمكن حمل الصفقة ليلاً وخلال العطلة أثناء الامتحان. في Master تسمح إضافة Swing بالاحتفاظ بها خلال الإغلاق المجدول، وتُغلق الصفقات آلياً من دونها.");
const labsHolding = t("Overnight and weekend holding is permitted during evaluation. Labs Master closes positions automatically before daily and weekend breaks and has no Swing add-on.", "يمكن الاحتفاظ بالصفقات ليلاً وخلال العطلة أثناء الامتحان. يُغلق Labs Master الصفقات آلياً قبل الإغلاق اليومي والعطلة ولا تتوفر له إضافة Swing.");
const inactivity = t("Complete a trade within each 30-day window to keep the account active. A position left open does not restart that clock.", "أكمل فتح وإغلاق صفقة ضمن كل فترة 30 يوماً لاستمرار الحساب. ترك الصفقة مفتوحة لا يُعيد عدّاد النشاط.");
const staticFloor = t("The overall loss floor stays fixed. Daily loss is measured from the higher of opening balance and opening equity and includes floating P/L. The displayed allowance is for the initial day. Check the dashboard timer for midnight platform time (UTC+2 in winter, UTC+3 in summer).", "يبقى حد الخسارة الكلي ثابتاً. يُقاس الحد اليومي من الأعلى بين الرصيد وقيمة الحساب عند افتتاح اليوم ويشمل الربح والخسارة المفتوحة. الرقم المعروض لليوم الأول. راجع عدّاد منتصف ليل المنصة (UTC+2 شتاءً وUTC+3 صيفاً).");
const modelFees = t("Check the one-time fee for your size, platform, daily limit and add-ons in the official checkout. A reset has separate terms and restarts the evaluation on applicable models.", "راجِع الرسم لمرة واحدة لحجم الحساب والمنصة وحد الخسارة والإضافات في الدفع الرسمي. لإعادة المحاولة رسوم وشروط مستقلة ويبدأ الامتحان من جديد في النماذج المشمولة.");
const masterActivation = t("Pass with positions closed, complete identity verification and sign the customer agreement. FundingPips reviews the account and connects it to risk management before issuing Master credentials.", "أغلق الصفقات وحقق هدف النجاح، ثم أكمل التحقق ووقّع اتفاقية العميل. تراجع FundingPips الحساب وتربطه بنظام المخاطر قبل إصدار بيانات Master.");
const master = t("After passing, the new Master account trades simulated capital and can earn real rewards. Evaluation profits do not move to the reward balance.", "بعد النجاح يبدأ حساب Master جديد برأس مال محاكاة ويمكنه كسب مكافآت فعلية. أرباح الامتحان لا تنتقل إلى رصيد المكافأة.");
const evaluation = t("Meet the profit target for each required phase with trades closed. Master payout conditions begin on the Master account. For earlier purchases, use the linked legacy rules and your dashboard.", "حقّق هدف كل مرحلة مطلوبة بعد إغلاق الصفقات. تبدأ شروط المكافأة على حساب Master. للطلبات الأقدم راجع القواعد التاريخية المرتبطة ولوحة حسابك.");

type Model = {
  id: string; name: string; article: string; sizes: number[]; targets: number[]; loss: number; daily: number;
  tagline: Localized; days: Localized; rewards: Localized[]; share: number;
  shares?: number[]; drawdown?: Localized; calendarDays?: number; cautions?: Localized[];
  buffer?: number; cap?: number; direct?: boolean; legacy?: boolean; activation?: Localized; pricing?: Localized;
};

const standard: Model = {
  id: "two-step", name: "2 Step Standard · 5% DLL", article: "34501809112081-2-Step-Standard",
  sizes: commonSizes, targets: [.08, .05], loss: .10, daily: .05,
  tagline: t("8% then 5% target, with weekly, bi-weekly or on-demand rewards", "هدف 8% ثم 5% ومكافآت أسبوعية أو كل أسبوعين أو عند الطلب"),
  days: t("Complete three trading days in each phase on the 5% daily-loss configuration.", "أكمل ثلاثة أيام تداول في كل مرحلة عند اختيار حد خسارة يومي 5%."),
  rewards: [t("Weekly pays 60% after seven days from the first Master trade. Bi-weekly pays 80% after 14 days. The minimum gross request is 1% of account size.", "الأسبوعي يدفع 60% بعد سبعة أيام من أول صفقة على Master، ودورة الأسبوعين تدفع 80% بعد 14 يوماً. الحد الأدنى للطلب الإجمالي 1% من حجم الحساب."), onDemand],
  share: 80, shares: [60, 80, 100, 50, 20], calendarDays: 14,
  activation: t("Complete identity verification and the Master agreement. FundingPips returns the original registration fee with the fourth Master reward on 2 Step Standard.", "أكمل التحقق واتفاقية Master. تُعيد FundingPips رسوم التسجيل الأصلية مع المكافأة الرابعة لحساب 2 Step Standard."),
};
const flex: Model = {
  id: "one-step-flex", name: "1 Step Flex · 3% DLL", article: "34501697434385-1-Step-Flex",
  sizes: commonSizes, targets: [.12], loss: .12, daily: .03,
  tagline: t("12% target in one phase, with the purchased daily-loss configuration", "هدف 12% في مرحلة واحدة وحد خسارة يومي حسب إعداد الشراء"),
  days: noDays, share: 80, shares: [80, 100, 50, 20], calendarDays: 14,
  rewards: [t("Bi-weekly pays 80% after 14 calendar days from the first Master trade, with a 1% minimum gross request.", "تدفع دورة الأسبوعين حصة 80% بعد 14 يوماً تقويمياً من أول صفقة Master، بحد أدنى للطلب الإجمالي 1%."), onDemand],
};
const lite: Model = {
  id: "one-step-lite", name: "1 Step Lite", article: "53459210586769-1-Step-Lite",
  sizes: liteSizes, targets: [.06], loss: .02, daily: .01,
  tagline: t("6% in one phase with daily Master rewards", "هدف 6% بمرحلة واحدة ومكافآت Master يومية"),
  days: noDays, rewards: [dailyLite], share: 80,
  pricing: t("MT5 and Match-Trader are included in the size-specific purchase price. cTrader adds $20.", "يشمل سعر الحساب حسب الحجم منصّتَي MT5 وMatch-Trader. اختيار cTrader يضيف 20 دولاراً."),
};
const legacyFlex: Model = {
  ...flex, id: "one-step-flex-legacy", name: "1 Step Flex · Legacy (pre-28 Sep 2026)", article: "51307058233361-FundingPips-Legacy-Rules",
  legacy: true, share: 85, shares: [85, 100, 50, 42.5, 20],
  tagline: t("For accounts purchased before 28 September 2026 under the earlier Flex terms", "لحسابات Flex المشتراة قبل 28 سبتمبر 2026 والخاضعة للشروط السابقة"),
  pricing: t("Use the registration or reset invoice for this earlier purchase.", "راجع فاتورة التسجيل أو الإعادة الأصلية لهذا الحساب السابق."),
  rewards: [t("The bi-weekly cycle pays 85% after 14 days. The minimum gross request is 1%. Check the dashboard for the split after any strikes.", "تدفع دورة الأسبوعين حصة 85% بعد 14 يوماً. الحد الأدنى للطلب الإجمالي 1%. تحقّق من الحصة في اللوحة بعد أي إنذار."), onDemand],
  cautions: [
    t("For evaluation accounts created from 27 June 2026, one trade idea earning over 60% of the phase target adds four 0.5%-profit Master days before each reward. This applies at every 1 Step Flex size.", "لحسابات الامتحان المنشأة من 27 يونيو 2026، إذا حققت فكرة واحدة أكثر من 60% من هدف المرحلة يلزم أربعة أيام Master بربح 0.5% لكل يوم قبل كل مكافأة. يشمل ذلك كل أحجام 1 Step Flex."),
    t("Earlier Master accounts have distinct strike and news rules. The published legacy terms require weekend flattening on Master.", "للحسابات السابقة قواعد خاصة للإنذارات والأخبار. تنص الشروط التاريخية على إغلاق صفقات Master قبل عطلة نهاية الأسبوع."), inactivity,
  ],
};

const models: Model[] = [
  standard,
  { ...standard, id: "two-step-3-dll", name: "2 Step Standard · 3% DLL", daily: .03,
    days: t("The purchased 3% daily-loss option removes the minimum trading-day requirement in both phases.", "اختيار حد الخسارة اليومي 3% عند الشراء يلغي الحد الأدنى لأيام التداول بالمرحلتين.") },
  flex,
  { ...flex, id: "one-step-flex-2-dll", name: "1 Step Flex · 2% DLL", daily: .02 },
  {
    id: "two-step-pro", name: "2 Step Pro", article: "34502027344017-2-Step-Pro",
    sizes: [...commonSizes, 200000], targets: [.06, .06], loss: .06, daily: .03,
    tagline: t("Two 6% targets with a 6% overall loss limit", "هدف 6% في كل مرحلة وحد خسارة كلي 6%"),
    days: t("No minimum days per phase for new or reset accounts from 26 August 2026. Already-existing phases under the earlier terms retain the one-day requirement.", "لا حد أدنى للأيام في كل مرحلة للحسابات الجديدة أو المعادة من 26 أغسطس 2026. المراحل السابقة الباقية وفق الشروط القديمة تتطلب يوماً واحداً."),
    share: 80, shares: [80, 100, 50, 20], calendarDays: 7,
    rewards: [t("The weekly cycle pays 80% from the seventh calendar day after the first Master trade. Minimum gross request is 1%.", "يدفع الأسبوعي حصة 80% من اليوم السابع بعد أول صفقة Master. أقل طلب إجمالي 1%."), onDemand],
  },
  {
    id: "two-step-flex", name: "2 Step Flex", article: "47835196271249-2-Step-Flex",
    sizes: commonSizes, targets: [.10, .08], loss: .12, daily: .04,
    tagline: t("10% then 8%, with a choice of bi-weekly splits", "هدف 10% ثم 8% مع اختيار الحصة لدورة الأسبوعين"),
    days: t("For each phase, the 80% split requires one trading day. The 95% split requires three days with at least 0.5% profit each.", "في كل مرحلة، تتطلب حصة 80% يوم تداول واحد، وتتطلب حصة 95% ثلاثة أيام بربح 0.5% على الأقل لكل يوم."),
    share: 80, shares: [80, 95, 100, 50, 20], calendarDays: 14,
    rewards: [t("On the 14-day cycle, the purchased 80% or 95% split stays fixed. The 95% option requires three 0.5%-profit days in each cycle. Neither bi-weekly option uses a consistency score. Minimum gross request is 1%.", "في دورة 14 يوماً تبقى حصة 80% أو 95% المختارة عند الشراء ثابتة. تتطلب حصة 95% ثلاثة أيام بربح 0.5% لكل يوم في كل دورة. لا يوجد شرط اتساق لدورة الأسبوعين. أقل طلب إجمالي 1%."), onDemand],
  },
  {
    id: "zero", name: "Zero", article: "34502157694865-FundingPips-Zero",
    sizes: [...commonSizes, 200000], targets: [], loss: .05, daily: .03, buffer: .03, direct: true,
    tagline: t("Enter a simulated Master account directly with a 95% reward split", "ابدأ مباشرة بحساب Master محاكاة وحصة مكافأة 95%"),
    days: t("Direct entry. Master trading and reward conditions apply from the first trade.", "دخول مباشر. تسري شروط التداول والمكافآت في Master من أول صفقة."),
    share: 95, calendarDays: 14,
    activation: t("Complete the direct account setup and identity checks in your dashboard. There is no evaluation stage.", "أكمل إعداد الحساب المباشر والتحقق من الهوية في لوحتك. لا توجد مرحلة امتحان."),
    drawdown: t("The loss floor trails peak equity by 5% of starting capital and locks at the initial balance once equity gains 5%. It persists after payout. Daily loss is 3% of the higher opening balance or equity.", "يتبع حد الخسارة أعلى قيمة لحظية بفارق 5% من رأس المال الابتدائي ويثبت عند الرصيد الأول بعد ربح 5%. يبقى الحد بعد الدفع. اليومية 3% من الأعلى بين الرصيد وقيمة الحساب عند الافتتاح."),
    rewards: [
      t("Every 14 calendar days after the first trade, request at least 1% above the protected first 3% of profit. The best day can supply at most 15% of cumulative profit. The largest single loss must be no larger than the largest single win.", "كل 14 يوماً تقويمياً من أول صفقة يمكن طلب 1% على الأقل بعد إبقاء أول 3% من الربح كهامش أمان. يجب ألا يتجاوز أفضل يوم 15% من الربح التراكمي وألا تتجاوز أكبر صفقة خاسرة أكبر صفقة رابحة."),
      t("Each rolling 30-day period requires seven days with closed profit of at least 0.25% of starting capital per day. This is both a reward and an account-activity condition.", "تتطلب كل فترة 30 يوماً متحركة سبعة أيام يبلغ ربح كل منها المحقّق 0.25% على الأقل من رأس المال الابتدائي. هذا شرط للمكافأة ولاستمرار الحساب."),
    ],
    cautions: [t("Combined floating losses reaching 1% of starting capital breach the account. On affected instruments, opening, closing or holding in the ten minutes before or after a restricted release is a hard breach. For restricted speeches the window extends through ten minutes after the end. Close all positions before the weekend.", "بلوغ مجموع الخسارة العائمة 1% من رأس المال الابتدائي يخرق الحساب. في الأداة المتأثرة يُمنع فتح أو إغلاق أو حمل صفقة خلال عشر دقائق قبل الخبر المقيّد أو بعده، وللخطابات يستمر الحظر حتى عشر دقائق بعد انتهائها. أغلق جميع المراكز قبل نهاية الأسبوع."), inactivity],
  },
  {
    id: "one-step-labs", name: "1 Step Labs 001", article: "53187088949777-1-Step-Labs",
    sizes: [100000], targets: [.05], loss: .03, daily: .01, cap: 1000,
    tagline: t("Permanent $100K Labs account for purchases from 19 November 2026", "حساب Labs الدائم بحجم 100 ألف دولار للطلبات من 19 نوفمبر 2026"),
    days: noDays, share: 85,
    drawdown: t("The 3% trailing allowance follows the higher of balance and equity at each day’s close, locking at starting capital once it reaches that level. The daily limit is 1% of the higher opening balance or equity.", "يتحرك هامش 3% حسب الأعلى بين الرصيد وقيمة الحساب في نهاية اليوم، ويتثبت حد الخسارة عند رأس المال الابتدائي عندما يصل إليه. الحد اليومي 1% من الأعلى عند الافتتاح."),
    rewards: [t("Request daily with at least $3,000 total profit and at least $200 profit on the request day. The gross request is $1,000 per payout at an 85% split ($850 before transfer fees). Meet the 3% threshold again for each request.", "اطلب يومياً عند ربح إجمالي 3,000 دولار على الأقل وربح 200 دولار في يوم الطلب نفسه. مبلغ الطلب الإجمالي 1,000 دولار بحصة 85%، أي 850 دولاراً قبل الرسوم. يلزم تحقيق حد 3% لكل طلب.")],
    cautions: [marketEvents, labsHolding, inactivity],
  },
  legacyFlex,
  {
    ...legacyFlex, id: "two-step-flex-legacy", name: "2 Step Flex · Legacy (pre-28 Sep 2026)",
    targets: [.10, .06], daily: .04, share: 85, shares: [85, 95, 100, 50, 20],
    days: t("At the 85% split, earlier phases before 26 August 2026 retain zero minimum days. New or reset phases from that date require one day. The 95% path requires three 0.5%-profit days per phase.", "لحصة 85%، تحتفظ المراحل القائمة قبل 26 أغسطس 2026 بعدم وجود حد أدنى للأيام. المراحل الجديدة أو المعادة من ذلك التاريخ تتطلب يوماً واحداً. يتطلب مسار 95% ثلاثة أيام بربح 0.5% لكل يوم في كل مرحلة."),
    rewards: [t("On the 14-day cycle, the split locked at purchase is 85% or 95%. The 95% split also requires three 0.5%-profit days per cycle. Minimum gross request is 1%.", "في دورة 14 يوماً تكون الحصة المثبتة عند الشراء 85% أو 95%. تحتاج حصة 95% أيضاً ثلاثة أيام بربح 0.5% لكل يوم في كل دورة. أقل طلب إجمالي 1%."), onDemand],
    cautions: [t("For evaluations of $25K and above created from 27 June 2026, one trade idea earning over 60% of the phase target adds four 0.5%-profit Master days before each reward. Review the archived Master trade-idea limits and weekend rules for this model.", "للامتحانات من حجم 25 ألف دولار المنشأة من 27 يونيو 2026، إذا حققت فكرة واحدة أكثر من 60% من هدف المرحلة يلزم أربعة أيام Master بربح 0.5% لكل يوم قبل كل مكافأة. راجع حدود خسارة فكرة التداول وقواعد نهاية الأسبوع الخاصة بهذا البرنامج في الشروط التاريخية."), inactivity],
  },
  lite,
  { ...lite, id: "two-step-lite", name: "2 Step Lite", article: "53459248360721-2-Step-Lite", targets: [.06, .03],
    tagline: t("Two phases at 6% then 3%, with daily Master rewards", "مرحلتان بهدف 6% ثم 3%، ومكافآت Master يومية") },
];

const programs: FirmProgram[] = models.map(model => ({
  id: model.id, name: model.name, tagline: model.tagline, legacy: model.legacy,
  tiers: model.sizes.map((size): AccountTier => ({
    size, targets: model.targets.map(target => Math.round(size * target)), maxLoss: Math.round(size * model.loss),
    dailyLoss: Math.round(size * model.daily), minPayout: size * .01, buffer: size * (model.buffer ?? 0),
    caps: model.cap ? [model.cap] : undefined,
  })),
  evaluationDays: model.days, evaluationConsistency: model.direct ? t("Master risk and reward conditions apply immediately.", "تُطبّق شروط مخاطر ومكافآت Master مباشرة.") : evaluation,
  drawdown: model.drawdown ?? staticFloor, pricing: model.pricing ?? modelFees, activation: model.activation ?? masterActivation,
  funded: [model.direct ? t("Zero starts on a simulated Master account. Real rewards depend on its trading and eligibility rules.", "يبدأ Zero مباشرة في حساب Master محاكاة. يعتمد استلام مكافآت فعلية على الالتزام بقواعد التداول والأهلية.") : master],
  payoutDetails: model.rewards, cautions: model.cautions ?? [marketEvents, swing, inactivity],
  payout: { mode: "dashboard", share: model.share, shares: model.shares, days: 0, calendarDays: model.calendarDays },
  sources: [{ title: model.name, url: help + model.article }],
}));

export const fundingpips: PropFirm = {
  slug: "fundingpips", name: "FundingPips", short: "FP", accent: "#B3A0F5", market: t("Forex & CFDs", "فوركس وعقود فروقات"), website: "https://fundingpips.com/",
  description: t("Compare eight models, including Labs, both Lite evaluations and direct Zero. Choose your purchased configuration for the correct loss limits and Master reward rules.", "قارن ثمانية برامج تشمل Labs وامتحاني Lite وحساب Zero المباشر. اختر إعداد الشراء الصحيح لمعرفة حدود الخسارة وقواعد مكافآت Master."),
  programs,
  receiving: [
    t("Close trades and pending orders, wait 15 minutes after the last trade, then choose the Master account, gross amount and payout method under Rewards. Trading pauses while the request is processed.", "أغلق الصفقات وألغِ الأوامر المعلقة وانتظر 15 دقيقة من آخر صفقة. من Rewards اختر حساب Master والمبلغ الإجمالي وطريقة الاستلام. يتوقف التداول خلال المعالجة."),
    t("Processing takes one to three working days. Allow another one to two for delivery, or up to five working days after approval on standard cards. The recipient account must be in your name.", "تستغرق المعالجة من يوم إلى ثلاثة أيام عمل، ثم عادةً يوماً إلى يومين للوصول، وقد تستغرق البطاقة العادية خمسة أيام عمل بعد الموافقة. يجب أن يكون حساب الاستلام باسمك."),
    t("Supported methods include cards, USDT or USDC over ERC20, Rise and bank transfer. Rise and bank transfer each require at least $500 in addition to the model minimum. Fees and currency conversion can affect the final payment.", "الطرق المتاحة حسب البلد تشمل البطاقات وUSDT أو USDC على ERC20 وRise والحوالة البنكية. الحد الأدنى لـRise والحوالة 500 دولار إضافةً إلى شرط البرنامج. قد تؤثر الرسوم وفروق الصرف في المبلغ الصافي."),
  ],
  important: [t("Check the model, configuration, reward cycle and purchase/reset date in your dashboard. FundingPips publishes separate historical rules for earlier purchases. EXP 001 and the permanent Labs model also have separate terms.", "تحقّق في لوحة حسابك من البرنامج والإعداد ودورة المكافأة وتاريخ الشراء أو الإعادة. تنشر FundingPips قواعد تاريخية للطلبات السابقة. ولحساب EXP 001 الأصلي وبرنامج Labs الدائم شروط منفصلة.")],
  faqs: [
    { question: t("Can I withdraw an evaluation profit after passing?", "هل يمكنني سحب ربح الامتحان بعد النجاح؟"), answer: t("Evaluation profits count toward passing. Rewards come from eligible simulated profits on the Master account. Zero starts directly at that stage.", "يُحتسب ربح الامتحان للنجاح. تأتي المكافأة من الأرباح المؤهلة على حساب Master بعد إصداره، ويبدأ Zero مباشرة بهذه المرحلة.") },
    { question: t("Why is a Zero reward unavailable after 14 days?", "لماذا قد لا تتوفر مكافأة Zero بعد 14 يوماً؟"), answer: t("Check the 15% best-day limit, seven qualifying days in the 30-day window, the 3% safety cushion and the largest loss versus largest win. The request itself must also meet the minimum.", "تحقّق من حد أفضل يوم 15% وسبعة أيام مؤهلة خلال 30 يوماً وهامش الأمان 3% وأكبر خسارة مقارنة بأكبر ربح. يجب أيضاً استيفاء أقل مبلغ للطلب.") },
    { question: t("Does a daily Labs payout work like Lite?", "هل تعمل المكافأة اليومية في Labs مثل Lite؟"), answer: t("Lite activates each request at 1% profit and pays 80%. Permanent Labs requires 3% total profit and $200 profit that day. Its $1,000 gross request pays 85% before transfer fees.", "يتاح كل طلب في Lite عند ربح 1% وتبلغ الحصة 80%. في Labs الدائم يلزم 3% ربحاً إجمالياً و200 دولار في ذلك اليوم. تُدفع حصة 85% من طلب إجمالي 1,000 دولار قبل رسوم التحويل.") },
  ],
  sources: [overview, payoutMethods, legacy, { title: "Earlier EXP 001 terms", url: help + "49557904174865-EXP-001-Legacy" }],
};

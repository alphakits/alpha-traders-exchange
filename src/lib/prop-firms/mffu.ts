import { text as t, type AccountTier, type FirmProgram, type PropFirm } from "./types";

const article = (title: string, slug: string) => ({
  title,
  url: `https://help.myfundedfutures.com/en/articles/${slug}`,
});
const evaluation = article("Evaluation rules by size", "11802636-traders-evaluation-simplified");
const payout = article("Payout policy by plan", "13745661-payout-policy-overview-best-and-fastest-prop-firm-payouts");
const rapidLiveSource = article("Rapid Live and reserves", "13134718-understanding-rapid-live");
const eodOptions = article("Rapid EOD with and without a DLL", "18337038-rapid-eod-with-dll-a-detailed-look");
const builder50 = article("Builder 50K and its add-on", "14290805-builder-plan-50k-a-comprehensive-guide");
const proSource = article("Redesigned Pro rules", "17573707-comprehensive-look-into-redesigned-pro-plan");
const signatureSource = article("Signature rules", "18543937-signature-plans-a-comprehensive-guide");
const liveFaq = article("Live account FAQ", "12109396-comprehensive-faq-live-accounts-at-myfunded-futures");

const common = {
  pricing: t("New evaluations purchased from August 25, 2026 use a one-time fee. Older subscriptions keep their billing terms. Check the final price for your size, platform and add-ons.", "رسوم الامتحانات المشتراة من 25 أغسطس 2026 تُدفع مرة واحدة. الاشتراكات الأقدم تحتفظ بشروطها. راجع السعر النهائي حسب الحجم والمنصة والإضافات."),
  activation: t("Activation costs $0. Once eligible, choose Upgrade on the account’s Stats page and complete the funded setup.", "التفعيل مجاني. عند استيفاء الشروط، اختر Upgrade من صفحة Stats للحساب وأكمل إعداد الحساب المموّل."),
  cautions: [t("A new evaluation or Sim Funded account can close after seven consecutive calendar days without a trade. A Sim Funded inactivity breach forfeits its profits.", "قد يُغلق حساب الامتحان الجديد أو الحساب المموّل بالمحاكاة بعد سبعة أيام تقويمية متتالية من دون صفقة. وفي المموّل بالمحاكاة، مخالفة شرط النشاط تؤدي لخسارة الأرباح.")],
};

const rapidLive = t(
  "Rapid moves to Live at $10,000 net profit in one session, or after a risk-team performance review. Profit above $10,000 on the triggering day is forfeited. Up to $5,000 goes into a reserve. Live starts at $0, trails at end of day until the floor reaches $0, and pays 90% daily without a buffer.",
  "ينتقل Rapid إلى Live عند تحقيق صافي ربح $10,000 في جلسة واحدة أو بعد مراجعة فريق المخاطر. يُفقد ما يزيد عن $10,000 في يوم الانتقال ويُحجز حتى $5,000 كاحتياطي. يبدأ Live من $0 ويتحرك حد الخسارة بنهاية اليوم حتى يثبت عند $0. السحب يومي بحصة 90% وبدون هامش أرباح.",
);
const newsWindow = t(
  "Rapid and Pro allow Tier 1 news in evaluation. In Sim Funded, close positions and cancel pending orders at least two minutes before a Tier 1 release. Trading can resume after the two-minute window following it.",
  "في امتحانات Rapid وPro يُسمح بتداول أخبار الفئة الأولى. في المموّل بالمحاكاة أغلق المراكز وألغِ الأوامر المعلّقة قبل الخبر بدقيقتين على الأقل. يمكن استئناف التداول بعد مرور دقيقتين من صدوره.",
);

const baseTiers: AccountTier[] = [
  { size: 25000, targets: [1500], maxLoss: 1000, buffer: 1100, minPayout: 500 },
  { size: 50000, targets: [3000], maxLoss: 2000, buffer: 2100, minPayout: 500 },
  { size: 100000, targets: [6000], maxLoss: 3000, buffer: 3100, minPayout: 500 },
  { size: 150000, targets: [9000], maxLoss: 4500, buffer: 4600, minPayout: 500 },
];

const rapid: FirmProgram = {
  ...common, id: "rapid", name: "Rapid · Intraday",
  tagline: t("Daily requests · 90% trader share", "طلبات سحب يومية · حصة المتداول 90%"),
  tiers: baseTiers.map((tier, i) => ({ ...tier, contracts: [3, 5, 8, 10][i], price: [145, 209, 356, 463][i] })),
  evaluationDays: t("2 trading days", "يومان تداول"),
  evaluationConsistency: t("Your best day may supply up to 50% of evaluation profit.", "يمكن لأفضل يوم أن يشكّل حتى 50% من أرباح الامتحان."),
  drawdown: t("The evaluation loss floor moves at end of day. Sim Funded trails intraday equity, including open profits, until the floor locks at +$100.", "يتحرك حد خسارة الامتحان بنهاية اليوم. في المموّل بالمحاكاة يتتبع أعلى قيمة للحساب أثناء الجلسة بما فيها الأرباح المفتوحة، حتى يثبت عند ‎+$100."),
  funded: [t("Sim Funded starts at $0, with no daily loss limit or consistency test.", "يبدأ المموّل بالمحاكاة من $0، بدون حد خسارة يومي أو شرط اتساق."), rapidLive],
  payoutDetails: [
    t("Request at least $500 every 24 hours, starting 24 hours after the first funded trade once the required buffer and withdrawable profit are available. You receive 90% before provider fees.", "يمكن طلب $500 على الأقل كل 24 ساعة، ابتداءً من مرور 24 ساعة على أول صفقة مموّلة بعد توفر الهامش المطلوب والربح القابل للسحب. تحصل على 90% قبل رسوم مزوّد الدفع."),
    t("Buffers for 25K, 50K, 100K and 150K are $1,100, $2,100, $3,100 and $4,600 respectively. Enter the currently available amount from your dashboard for later requests.", "هوامش حسابات 25K و50K و100K و150K هي $1,100 و$2,100 و$3,100 و$4,600 بالترتيب. في السحوبات اللاحقة أدخل المبلغ المتاح حالياً في لوحة الشركة."),
  ],
  cautions: [...common.cautions, newsWindow],
  payout: { mode: "dashboard", share: 90, days: 0, calendarDays: 1 },
  sources: [
    evaluation, article("Rapid 25K", "14116402-rapid-plan-25k-a-comprehensive-look"),
    article("Rapid 50K", "13134709-rapid-plan-50k-a-comprehensive-look"),
    article("Rapid 100K", "13286542-rapid-plan-100k-a-comprehensive-look"),
    article("Rapid 150K", "13286582-rapid-plan-150k-a-comprehensive-look"), rapidLiveSource,
    { title: "Rapid prices by size", url: "https://myfundedfutures.com/plans/rapid" },
  ],
};

const rapidEod: FirmProgram = {
  ...common, id: "rapid-eod", name: "Rapid · EOD",
  tagline: t("Daily requests · end-of-day loss limit", "سحب يومي · حد خسارة بنهاية اليوم"),
  tiers: [{ ...baseTiers[0], contracts: 2, price: 162 }, { ...baseTiers[1], contracts: 3, price: 275 }],
  evaluationDays: t("4 trading days", "4 أيام تداول"),
  evaluationConsistency: t("30% in evaluation. No consistency rule in Sim Funded.", "30% في الامتحان. لا يوجد شرط اتساق في المموّل بالمحاكاة."),
  drawdown: t("The loss floor trails at end of day in both stages. The Sim Funded floor eventually locks at +$100. The standard option has no daily loss limit.", "يتحرك حد الخسارة بنهاية اليوم في المرحلتين. يثبت حد المموّل بالمحاكاة لاحقاً عند ‎+$100. الخيار الأساسي بدون حد خسارة يومي."),
  funded: [t("Sim Funded starts at $0. Up to three Rapid EOD accounts of a given size can be active, subject to the overall account limits.", "يبدأ المموّل بالمحاكاة من $0. يمكن تفعيل حتى ثلاثة حسابات Rapid EOD من الحجم نفسه، ضمن الحد الإجمالي للحسابات."), rapidLive],
  payoutDetails: [
    t("Clear $1,100 on 25K or $2,100 on 50K for the first request. The next cycle unlocks with $250 new net profit on 25K or $500 on 50K. Both sizes require a gross request of at least $500.", "لأول طلب تجاوز هامش $1,100 في 25K أو $2,100 في 50K. تفتح الدورة التالية عند ربح صافٍ جديد قدره $250 في 25K أو $500 في 50K. أقل طلب إجمالي للحجمين هو $500."),
    t("Daily requests start 24 hours after the first funded trade once eligible. The trader receives 90% with no per-cycle cap.", "يمكن تقديم طلب يومي ابتداءً من مرور 24 ساعة على أول صفقة مموّلة بعد استيفاء الشروط. حصة المتداول 90% ودون سقف خاص بالدورة."),
  ],
  cautions: [...common.cautions, newsWindow],
  payout: { mode: "dashboard", share: 90, days: 0, calendarDays: 1 },
  sources: [
    eodOptions, article("Rapid EOD 25K", "16727601-rapid-eod-25k-a-comprehensive-look"),
    article("Rapid EOD 50K", "16158363-rapid-eod-50k-a-comprehensive-look"), rapidLiveSource,
    { title: "Rapid EOD prices by size", url: "https://myfundedfutures.com/plans/rapid-eod" },
  ],
};

const rapidEodDll: FirmProgram = {
  ...rapidEod, id: "rapid-eod-dll", name: "Rapid · EOD with DLL",
  tagline: t("End-of-day drawdown with a daily pause", "تراجع بنهاية اليوم مع إيقاف يومي مؤقت"),
  tiers: [{ ...baseTiers[0], contracts: 2, dailyLoss: 500 }, { ...baseTiers[1], contracts: 3, dailyLoss: 1000 }],
  drawdown: t("In evaluation and Sim Funded, the end-of-day maximum loss is separate from the daily pause. A $500 loss on 25K or $1,000 on 50K pauses trading until 6 p.m. ET. The Sim Funded trailing floor locks at +$100.", "في الامتحان والمموّل بالمحاكاة، حد الخسارة بنهاية اليوم منفصل عن الإيقاف اليومي. خسارة $500 في 25K أو $1,000 في 50K توقف التداول حتى السادسة مساءً بتوقيت نيويورك. يثبت حد المموّل المتحرك عند ‎+$100."),
};

const builderLive = t(
  "After five approved Sim Funded payouts, you become eligible for one Live account. It allows daily requests from $250, pays 80% to the trader and has no consistency test. The size-specific daily loss limit continues in Live.",
  "بعد خمسة سحوبات محاكاة معتمدة، تصبح مؤهلاً لحساب Live واحد. يسمح بطلب يومي يبدأ من $250، وحصة المتداول 80% وبدون شرط اتساق. يستمر حد الخسارة اليومي الخاص بالحجم في Live.",
);
const builder: FirmProgram = {
  ...common, id: "builder", name: "Builder", tagline: t("One-day evaluation · 80% share", "امتحان في يوم واحد · حصة 80%"),
  tiers: baseTiers.map((tier, i) => ({
    ...tier, contracts: [2, 4, 6, 9][i], dailyLoss: [600, 1000, 1750, 2500][i], price: [105, 153, 282, 398][i],
    minPayout: [250, 500, 1000, 1500][i], caps: [[1000], [2000], [3000], undefined][i],
  })),
  evaluationDays: t("1 trading day", "يوم تداول واحد"),
  evaluationConsistency: t("No evaluation consistency test.", "لا يوجد شرط اتساق في الامتحان."),
  drawdown: t("The maximum loss trails at end of day. Reaching the separate daily loss limit pauses trading for the session.", "يتحرك حد الخسارة الكلي بنهاية اليوم. بلوغ حد الخسارة اليومي المنفصل يوقف التداول لبقية الجلسة."),
  funded: [t("Sim Funded starts at $0. News trading is allowed. The 25K plan allows two active Builder 25K accounts. Each larger plan lists one active Builder account.", "يبدأ المموّل بالمحاكاة من $0 ويسمح بتداول الأخبار. خطة 25K تسمح بحسابين نشطين من نوع Builder 25K. وتذكر الخطط الأكبر حساب Builder نشطاً واحداً."), builderLive],
  payoutDetails: [
    t("Trade on at least two days each cycle. Your best day can supply up to half of cycle profits. For payout one, earn the minimum request above the buffer. For later requests, earn at least that minimum again since the last approved payout. The 50K first request also requires 48 hours after the first trade.", "تداول يومين على الأقل في كل دورة. يمكن لأفضل يوم أن يشكّل حتى نصف ربح الدورة. لأول سحب، حقق الحد الأدنى للطلب فوق الهامش. وفي السحوبات اللاحقة حقق هذا الحد كربح جديد بعد آخر سحب معتمد. في 50K يبدأ أول طلب بعد 48 ساعة من أول صفقة أيضاً."),
    t("For Builder 150K the dedicated rulebook lists $4,500 per cycle, while the comparison table lists $3,500. Use the approved gross amount in your account for this size.", "لحساب Builder 150K يذكر دليل الحساب سقف $4,500 للدورة، بينما يذكر جدول المقارنة $3,500. استخدم المبلغ الإجمالي المعتمد بلوحة حسابك لهذا الحجم."),
  ],
  payout: { mode: "dashboard", share: 80, days: 2, consistency: 50, maxPayouts: 5 },
  sources: [
    article("Builder 25K", "17036130-builder-plan-25k-a-comprehensive-look"), builder50,
    article("Builder 100K", "17005296-builder-plan-100k-comprehensive-guide"),
    article("Builder 150K", "17035331-builder-plan-150k-comprehensive-guide"),
    { title: "Builder comparison by size", url: "https://myfundedfutures.com/plans/builder" },
  ],
};

const builder1500: FirmProgram = {
  ...builder, id: "builder-1500", name: "Builder 50K · $1,500 MLL",
  tagline: t("50K with a smaller loss allowance", "حساب 50K بهامش خسارة أقل"),
  tiers: [{ ...baseTiers[1], maxLoss: 1500, dailyLoss: 1000, contracts: 4, price: 125, buffer: 1600, caps: [2000] }],
  funded: [t("The $1,500 maximum loss carries into Sim Funded and Live. Sim Funded starts at $0, allows news trading and pauses at a $1,000 daily loss.", "يستمر حد الخسارة $1,500 في المموّل بالمحاكاة وLive. يبدأ المموّل بالمحاكاة من $0، ويسمح بتداول الأخبار ويتوقف عند خسارة يومية $1,000."), builderLive],
  payoutDetails: [t("Earn $2,100 for a first $500 request ($1,600 buffer plus $500). Wait 48 hours from the first trade. Every cycle requires at least two trading days and a best day at or below 50% of cycle profits. Later cycles need $500 in new net profit. The gross cap is $2,000 and your share is 80%.", "حقق ربح $2,100 لطلب أول $500 (هامش $1,600 زائد $500). انتظر 48 ساعة من أول صفقة. تتطلب كل دورة يومي تداول وألّا يتجاوز أفضل يوم 50% من ربح الدورة. بعدها تحتاج $500 ربحاً صافياً جديداً للدورة. سقف الطلب الإجمالي $2,000 وحصتك 80%.")],
  sources: [builder50],
};

const pro: FirmProgram = {
  ...common, id: "pro", name: "Pro", tagline: t("14-day payout cycle · 80% share", "دورة سحب 14 يوماً · حصة 80%"),
  tiers: baseTiers.slice(1).map((tier, i) => ({ ...tier, contracts: [3, 6, 9][i], price: [265, 401, 557][i], minPayout: 1000 })),
  evaluationDays: t("2 trading days", "يومان تداول"), evaluationConsistency: t("50% in evaluation. No funded consistency test.", "50% في الامتحان، ولا يوجد شرط اتساق في المموّل."),
  drawdown: t("End-of-day trailing loss limit. After the first Sim Funded payout, the floor fixes at the starting account size plus $100.", "يتحرك حد الخسارة بنهاية اليوم. بعد أول سحب مموّل بالمحاكاة يثبت الحد عند حجم الحساب الابتدائي زائد $100."),
  funded: [
    t("Since November 23, 2026, one Sim Funded Pro per size (50K, 100K and 150K) can be active. Existing duplicates may continue, but another of that size must wait until all are closed or paid out.", "منذ 23 نوفمبر 2026 يُسمح بحساب Pro مموّل بالمحاكاة لكل حجم (50K و100K و150K). تستمر الحسابات المتعددة السابقة، ويُؤجّل أي حساب إضافي من الحجم نفسه حتى إغلاقها أو تصفيتها."),
    t("Live review can follow three consecutive payouts on one Pro, $20,000 profit, the $100,000 payout ceiling, or a risk-team invitation. Live starts at $0 with end-of-day trailing loss, 2/3/4 contracts by size, $250 minimum payouts and an 80% share. The redesigned plan can hold up to $5,000 of sim profit in reserve.", "يمكن أن تبدأ مراجعة الانتقال إلى Live بعد ثلاثة سحوبات متتالية من حساب Pro واحد، أو ربح $20,000، أو بلوغ سقف السحوبات $100,000، أو دعوة فريق المخاطر. يبدأ Live من $0 بحد خسارة متحرك بنهاية اليوم، و2 أو 3 أو 4 عقود حسب الحجم. الحد الأدنى للسحب $250 والحصة 80%. يمكن حجز حتى $5,000 من ربح المحاكاة كاحتياطي في الخطة الجديدة."),
  ],
  payoutDetails: [
    t("The first 14-day cycle starts with your first funded trade. Clear the $2,100 / $3,100 / $4,600 buffer for 50K / 100K / 150K. Ordinary Sim Funded withdrawals from inside this buffer are ineligible.", "تبدأ دورة الـ14 يوماً الأولى من أول صفقة مموّلة. تجاوز هامش $2,100 أو $3,100 أو $4,600 لحسابات 50K و100K و150K بالترتيب. السحب العادي من داخل هذا الهامش غير مؤهل في المموّل بالمحاكاة."),
    t("Each request must reach $1,000 before the 80/20 split. The $100,000 ceiling is cumulative per user across Sim Funded payouts.", "كل طلب يبدأ من $1,000 قبل تقسيم الأرباح 80/20. سقف $100,000 تراكمي لكل مستخدم على سحوبات المموّل بالمحاكاة."),
  ],
  cautions: [...common.cautions, newsWindow],
  payout: { mode: "dashboard", share: 80, days: 0, calendarDays: 14 }, sources: [proSource, payout, { title: "Pro prices by size", url: "https://myfundedfutures.com/plans/pro" }],
};

const proOneDay: FirmProgram = {
  ...pro, id: "pro-one-day", name: "Pro 50K · One Day",
  tagline: t("One evaluation day · $4,000 target", "يوم امتحان واحد · هدف $4,000"),
  tiers: [{ ...baseTiers[1], targets: [4000], contracts: 3, minPayout: 1000 }],
  evaluationDays: t("1 trading day", "يوم تداول واحد"),
  evaluationConsistency: t("No evaluation consistency test. Funded and Live follow redesigned Pro 50K rules.", "لا يوجد شرط اتساق في الامتحان. المموّل وLive يتبعان قواعد Pro 50K الجديدة."),
};

const signature: FirmProgram = {
  ...common, id: "signature", name: "Signature (formerly Studio)",
  tagline: t("Static loss floor · on-demand sim payouts", "حد خسارة ثابت · سحب محاكاة عند الطلب"),
  tiers: [
    { size: 5000, targets: [500], maxLoss: 250, buffer: 0, minPayout: 100, price: 125 },
    { size: 10000, targets: [1000], maxLoss: 500, buffer: 0, minPayout: 250, price: 233 },
    { size: 20000, targets: [2000], maxLoss: 1000, buffer: 0, minPayout: 250, price: 467 },
  ],
  evaluationDays: t("Can pass on your first trading day", "يمكن النجاح في أول يوم تداول"),
  evaluationConsistency: t("No consistency test. Position limits are 5, 10 and 20 micro contracts by size. Minis are unavailable during evaluation and Sim Funded.", "لا يوجد شرط اتساق. الحد الأقصى 5 أو 10 أو 20 عقد ميكرو حسب الحجم. لا تُتاح عقود الميني في الامتحان والمموّل بالمحاكاة."),
  drawdown: t("The loss floor stays fixed in evaluation and Sim Funded. Both stages allow news trading.", "يبقى حد الخسارة ثابتاً في الامتحان والمموّل بالمحاكاة. يُسمح بتداول الأخبار في المرحلتين."),
  pricing: t("Base fees are from the Signature product page. Its help article lists different fees. Confirm the final amount for your platform at checkout.", "الرسوم الأساسية من صفحة Signature الرسمية. تعرض مقالة المساعدة أسعاراً مختلفة. راجع المبلغ النهائي لمنصتك في صفحة الدفع."),
  funded: [
    t("Sim Funded starts at $0. Daily realized gains above $2,500 / $5,000 / $10,000 for 5K / 10K / 20K are forfeited. One Signature evaluation or Sim Funded account may be active at a time.", "يبدأ حساب المحاكاة من $0. يُفقد ما يزيد من الربح اليومي المحقّق عن $2,500 أو $5,000 أو $10,000 لحسابات 5K و10K و20K بالترتيب. يسمح بحساب Signature نشط واحد في الامتحان أو المحاكاة."),
    t("Live eligibility begins at five approved payouts or $5,000 total requested. Live opens with 40% of the requested total, capped at $2,000. It uses end-of-day trailing loss and allows one daily request of at least $250 at a 90% trader share.", "تبدأ أهلية Live بعد خمسة سحوبات معتمدة أو وصول إجمالي الطلبات إلى $5,000. رصيد البداية 40% من إجمالي الطلبات بسقف $2,000. يتحرك حد الخسارة بنهاية اليوم، والسحب مرة يومياً من $250 بحصة 90%."),
  ],
  payoutDetails: [t("Close all positions. You may request any available net profit without a buffer or waiting period. The gross minimum is $100 on 5K and $250 on 10K/20K. You keep 80%. Wait until the request is deducted before trading again.", "أغلق كل المراكز. يمكن طلب الربح الصافي المتاح بدون هامش أو فترة انتظار. أقل طلب قبل التقسيم هو $100 في 5K و$250 في 10K و20K. حصتك 80%. انتظر خصم الطلب قبل استئناف التداول.")],
  payout: { mode: "dashboard", share: 80, days: 0 },
  sources: [signatureSource, { title: "Signature account selector", url: "https://myfundedfutures.com/plans/signature" }],
};

export const mffu: PropFirm = {
  slug: "my-funded-futures", name: "My Funded Futures", short: "MFFU", accent: "#75BFFA",
  market: t("Futures", "عقود مستقبلية"), website: "https://myfundedfutures.com/",
  description: t("Compare Rapid, Rapid EOD, Builder, Pro and Signature from evaluation through Sim Funded payouts and Live.", "قارن Rapid وRapid EOD وBuilder وPro وSignature من الامتحان إلى سحوبات الحساب المموّل بالمحاكاة والانتقال إلى Live."),
  programs: [rapid, rapidEod, rapidEodDll, builder, builder1500, pro, proOneDay, signature],
  receiving: [
    t("Complete KYC in Personal Settings and request the payout in your MFFU dashboard. Rise sends first-time payout agreements by email. US traders may also have Plaid/ACH.", "أكمل التحقق من الهوية في Personal Settings واطلب السحب من لوحة MFFU. ترسل Rise اتفاقيات السحب الأولى بالبريد. قد يُتاح Plaid/ACH أيضاً لمتداولي الولايات المتحدة."),
    t("Many requests receive instant approval. MFFU’s payout policy quotes 6–12 business hours for manual reviews on weekdays. After funds reach Rise, a bank transfer or crypto withdrawal has its own delivery time and fees.", "تحصل طلبات كثيرة على موافقة فورية. تذكر سياسة السحب 6–12 ساعة عمل للمراجعة اليدوية خلال أيام الدوام. بعد وصول المبلغ إلى Rise، للتحويل البنكي أو السحب بالكريبتو مدة ورسوم منفصلة."),
  ],
  important: [t("Existing Legacy Pro, Flex and no-DLL Builder accounts retain the terms of their specific version. Use the linked legacy collection to match your account.", "تحتفظ حسابات Legacy Pro وFlex وBuilder القديمة بدون DLL بشروط نسختها. اختر المقال المطابق لحسابك من مجموعة الخطط القديمة المرتبطة أدناه.")],
  faqs: [
    { question: t("Can I withdraw evaluation profits?", "هل يمكنني سحب أرباح الامتحان؟"), answer: t("Evaluation profit counts toward passing. Withdrawals begin with eligible Sim Funded profits under the payout schedule for your plan.", "تُحتسب أرباح الامتحان لتحقيق هدف النجاح. يبدأ السحب من أرباح المموّل بالمحاكاة المؤهلة ووفق مواعيد خطتك.") },
    { question: t("Which Rapid loss limit did I buy?", "أي حد خسارة ينطبق على حساب Rapid عندي؟"), answer: t("Check the full plan name in your account. Rapid Intraday trails open equity in Sim Funded. Rapid EOD trails session closes. Only the EOD DLL version has the daily soft pause. Existing EOD accounts keep the option purchased.", "راجع الاسم الكامل للخطة في حسابك. يتتبع Rapid Intraday قيمة الحساب أثناء الجلسة في المموّل بالمحاكاة، أما Rapid EOD فيتتبع الإغلاق. الإيقاف اليومي المؤقت يخص نسخة EOD مع DLL. يبقى خيار الحساب القديم كما تم شراؤه.") },
    { question: t("What happens while a Live payout is pending?", "ماذا يحدث أثناء انتظار سحب Live؟"), answer: t("MFFU processes one Live request per day, from $250. Your available contracts drop to zero until the request is approved and paid. Requests before 11 a.m. Eastern are eligible for same-day processing.", "تعالج MFFU طلب Live واحداً يومياً بدءاً من $250. يصبح عدد العقود المتاحة صفراً حتى الموافقة والدفع. الطلبات قبل الساعة 11 صباحاً بتوقيت نيويورك مؤهلة للمعالجة في اليوم نفسه.") },
  ],
  sources: [
    evaluation, payout, article("How to receive a payout", "11542406-guide-to-your-first-payout-quick-and-easy-process"), liveFaq,
    article("One-time billing and inactivity", "16596524-inactivity-rule-one-time-payment-model"),
    article("Evaluation and Sim Funded account limits", "16498635-moving-from-evaluation-to-sim-funded-account"),
    article("Tier 1 news restrictions", "8230009-news-trading-policy"),
    { title: "Legacy plan rules", url: "https://help.myfundedfutures.com/en/collections/16162798-legacy-plans" },
    { title: "Current plan prices", url: "https://myfundedfutures.com/" },
  ],
};

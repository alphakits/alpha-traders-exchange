import { text as t, type FirmProgram, type PropFirm } from "./types";

const cfdSources = [
  { title: "CFD fees and account sizes", url: "https://ftmo.com/en/1-step-challenge/" },
  { title: "CFD trading objectives and October 2026 rule change", url: "https://ftmo.com/en/trading-objectives/" },
  { title: "CFD account comparison", url: "https://ftmo.com/en/comparison-table/" },
  { title: "CFD reward timing, methods and limits", url: "https://ftmo.com/en/faq/how-do-i-withdraw-my-profits/" },
];
const futuresSources = [
  { title: "Growth 100K and 150K change effective 5 November", url: "https://ftmo.com/en/futures/blog/trading-updates/futures-trading-update-5-nov-2026/" },
  { title: "Futures Growth and Pro by account size", url: "https://ftmo.com/en/futures/comparison-table/" },
  { title: "Futures objectives, payout limits and live safety net", url: "https://ftmo.com/en/futures/trading-objectives-and-rules/?plan=pro" },
  { title: "From futures evaluation to live funding", url: "https://ftmo.com/en/futures/how-it-works/" },
  { title: "Sim-funded futures payout instructions", url: "https://ftmo.com/en/futures/faq/how-do-i-withdraw-my-payout-from-a-sim-funded-account/" },
  { title: "Live futures payout instructions", url: "https://ftmo.com/en/futures/faq/how-do-i-withdraw-my-payout-from-a-live-funded-account" },
];
const cfdReward = [
  t("From day 14 after the first trade on this FTMO Account, close positions and cancel pending orders before requesting a reward in Account MetriX.", "يمكن طلب المكافأة في Account MetriX من اليوم 14 بعد أول صفقة على حساب FTMO هذا. أغلق الصفقات وألغِ الأوامر المعلّقة قبل الطلب."),
  t("Minimum closed profit is $20 for bank wires and supported card transfers, or $50 for crypto. Enter the gross amount confirmed in Account MetriX when estimating your share.", "الحد الأدنى للربح المحقّق هو 20 دولاراً للحوالة البنكية والتحويل إلى البطاقات المدعومة، و50 دولاراً للعملات الرقمية. استخدم المبلغ الإجمالي المؤكد في Account MetriX لحساب حصتك."),
];
const cfdFees = t("One purchase fee applies. The checkout shows the price in your chosen currency for the selected size.", "تُدفع الرسوم مرة واحدة. يعرض الدفع الرسمي السعر بعملتك ولحجم الحساب المختار.");
const cfdTrading = t("Standard FTMO Accounts restrict selected news events and require positions closed before weekend breaks or market breaks longer than two hours. During evaluation these restrictions are lifted. Swing accounts allow these positions.", "في حساب FTMO من نوع Standard توجد قيود على أخبار محددة، ويجب إغلاق الصفقات قبل عطلة نهاية الأسبوع أو توقف السوق لأكثر من ساعتين. أثناء الامتحان لا تُطبّق هذه القيود، ويسمح حساب Swing بالاحتفاظ بهذه الصفقات.");
const simulated = t("FTMO supplies simulated capital. After approval, your reward is paid in real money under the account agreement.", "يقدّم FTMO رأس مال محاكاة، ويدفع المكافأة المعتمدة بأموال حقيقية وفقاً لاتفاقية الحساب.");
const cfdPrograms: FirmProgram[] = [false, true].map(one => ({
  id: one ? "one-step" : "two-step",
  name: one ? "CFD · 1-Step" : "CFD · 2-Step",
  tagline: one ? t("One evaluation and a 90% reward share", "امتحان واحد وحصة 90%") : t("Challenge and Verification with an 80% base share", "مرحلتان Challenge وVerification وحصة أساسية 80%"),
  tiers: [10000, 25000, 50000, 100000, 200000].map((size, i) => ({
    price: (one ? [79, 199, 319, 499, 999] : [89, 250, 345, 540, 1080])[i],
    size, targets: one ? [size * .1] : [size * .1, size * .05], maxLoss: size * .1,
    dailyLoss: size * (one ? .03 : .05), minPayout: 20, buffer: 0,
  })),
  evaluationDays: one ? t("No separate minimum. Meet the consistency objective.", "لا يوجد حد مستقل للأيام. يجب تحقيق شرط الاتساق.") : t("Open a position on at least four distinct days in each phase.", "افتح صفقة في أربعة أيام مختلفة على الأقل في كل مرحلة."),
  evaluationConsistency: one ? t("For orders created on or after 12 October 2026, and any accounts merged from that date, the best closed day must be at most 50% of total net closed profit including losses. On accounts directly issued from earlier orders, use the sum of the profitable days only. This applies both to passing and to rewards.", "للطلبات المنشأة من 12 أكتوبر 2026 وللحسابات المدمجة من ذلك اليوم، حد أفضل يوم هو 50% من صافي الربح المحقّق بعد احتساب الأيام الخاسرة. للحسابات الصادرة مباشرة من طلبات أقدم يُحسب الحد من مجموع أرباح الأيام الرابحة وحدها. يسري الشرط للنجاح وطلب المكافأة.") : t("There is no best-day condition. Close all positions to meet each phase’s profit target.", "لا يوجد شرط لأفضل يوم. أغلق الصفقات لتحقيق هدف الربح في كل مرحلة."),
  drawdown: one ? t("The loss floor trails the highest midnight balance by 10% of starting capital. The daily floor uses the current midnight balance minus 3% of starting capital. FTMO measures equity including open P/L and resets the day at midnight Prague time.", "يتبع حد الخسارة أعلى رصيد مسجّل عند منتصف الليل، بفارق 10% من رأس المال الابتدائي. الحد اليومي يساوي رصيد منتصف الليل ناقص 3% من رأس المال الابتدائي. تُحتسب الصفقات المفتوحة ويتغيّر اليوم عند منتصف الليل بتوقيت براغ.") : t("The overall floor stays 10% below starting capital. Equity, including open P/L, swaps and commission, must stay above the daily floor, set each midnight in Prague at that day’s opening balance minus 5% of starting capital.", "حد الخسارة الكلي ثابت عند 10% دون الرصيد الابتدائي. يتحدد الحد اليومي عند منتصف الليل بتوقيت براغ بطرح 5% من رأس المال الابتدائي من رصيد افتتاح اليوم، ويشمل حسابه الأرباح والخسائر المفتوحة والسواب والعمولات."),
  priceCurrency: "EUR", pricing: cfdFees,
  activation: one ? t("FTMO reviews your results, verifies identity and requires the account agreement. The 1-Step purchase fee is non-refundable.", "يراجع FTMO نتيجتك ويتحقق من هويتك ويطلب اتفاقية الحساب. رسوم شراء 1-Step غير مستردّة.") : t("After both phases, complete identity verification and sign the agreement. The original 2-Step fee is refundable with the first reward under the account terms.", "بعد المرحلتين، أكمل التحقق ووقّع الاتفاقية. تُرد رسوم 2-Step الأصلية مع أول مكافأة وفق شروط الحساب."),
  funded: [simulated, one ? t("Standard only. The 90% share applies from the first reward. Rewards cannot roll over.", "يتوفر Standard فقط. حصتك 90% من أول مكافأة ولا يمكن ترحيل المكافآت.") : t("Choose Standard or Swing. The base share is 80% and can rise to 90% through FTMO’s scaling or premium programmes. Eligible rewards can roll over.", "يتوفر Standard وSwing. الحصة الأساسية 80% ويمكن أن تصل إلى 90% مع شروط التوسّع أو البرنامج المميز. يمكن ترحيل المكافأة المؤهلة.")],
  payoutDetails: cfdReward,
  cautions: [cfdTrading],
  payout: { mode: "dashboard", share: one ? 90 : 80, shares: one ? [90] : [80, 90], days: 0, calendarDays: 14 },
  sources: cfdSources,
}));

const instant: FirmProgram = {
  id: "instant", name: "CFD · Instant",
  tagline: t("Direct simulated account with 90% rewards", "حساب محاكاة مباشر بحصة مكافأة 90%"),
  tiers: [5000, 10000, 25000, 50000, 100000].map((size, i) => ({ size, price: [169, 339, 749, 1499, 2999][i], targets: [], maxLoss: size * .1, dailyLoss: size * .03, minPayout: 20, buffer: 0 })),
  evaluationDays: t("Direct entry with no evaluation.", "دخول مباشر دون امتحان."),
  evaluationConsistency: t("For a reward, the best closed day may contribute up to 30% of total net closed profit. Measurement starts again after a withdrawal.", "للمكافأة، يجب ألا يزيد أفضل يوم عن 30% من صافي الربح المحقق بما فيه خسائر الأيام الأخرى. يبدأ قياس الاتساق من جديد بعد السحب."),
  drawdown: t("The overall floor trails the highest closed balance intraday by 10% of starting capital. It only rises and persists after withdrawal. The daily allowance is 3% of starting capital measured from the midnight Prague balance.", "يتبع الحد الكلي أعلى رصيد محقق خلال اليوم بفارق 10% من رأس المال الابتدائي، ويرتفع فقط ويبقى بعد السحب. الهامش اليومي 3% من رأس المال الابتدائي ويُقاس من رصيد منتصف الليل بتوقيت براغ."),
  priceCurrency: "EUR", pricing: cfdFees,
  activation: t("The one-time fee is non-refundable. Trading starts after purchase. FTMO must approve your identity before processing the first reward.", "الرسوم تُدفع مرة واحدة ولا تُسترد. يبدأ التداول بعد الشراء، ويجب اعتماد الهوية قبل صرف أول مكافأة."),
  funded: [simulated, t("Standard account rules apply from your first trade.", "تُطبّق شروط Standard من أول صفقة.")],
  payoutDetails: [...cfdReward, t("Check the loss floor before withdrawing. FTMO states that once the balance exceeds 110% of initial capital, a reward withdrawal would breach the limit.", "افحص حد الخسارة قبل السحب. يوضح FTMO أنه عندما يتجاوز الرصيد 110% من رأس المال الابتدائي، فإن سحب مكافأة سيخرق الحد.")],
  cautions: [cfdTrading], payout: { mode: "dashboard", share: 90, days: 0, calendarDays: 14 },
  sources: [...cfdSources, { title: "FTMO Instant terms and sizes", url: "https://ftmo.com/en/instant-account/" }],
};

const futuresPrograms: FirmProgram[] = ["growth", "pro", "growth-legacy"].map(plan => {
  const pro = plan === "pro";
  const legacy = plan === "growth-legacy";
  return {
    id: `futures-${plan}`, legacy,
    name: legacy ? "Futures · Growth (pre-5 Nov 2026)" : pro ? "Futures · Pro" : "Futures · Growth",
    tagline: t("One evaluation, a Sim-Funded Account and possible invitation to live trading", "امتحان واحد، ثم حساب Sim-Funded وإمكانية دعوة إلى التداول الحقيقي"),
    tiers: [50000, 100000, 150000].map((size, i) => ({
      size, targets: [size * .06], maxLoss: (pro ? [3000, 4500, 6000] : legacy ? [2000, 3500, 5000] : [2000, 3000, 4500])[i],
      price: legacy ? undefined : (pro ? [139, 199, 269] : [119, 169, 229])[i],
      dailyLoss: pro ? [1000, 1500, 2000][i] : undefined, contracts: [5, 10, 15][i],
      dailyProfit: (pro ? [200, 300, 500] : legacy ? [150, 250, 300] : [150, 300, 450])[i],
      minPayout: 20, buffer: 0, caps: [(pro ? [5000, 6000, 8000] : [2500, 3000, 4000])[i]],
    })),
    evaluationDays: t("Unlimited time. Complete the profit target and consistency rule. FTMO assesses results at the trading-day close (4:10 pm ET).", "الوقت مفتوح. حقّق هدف الربح وشرط الاتساق، وتُراجع النتيجة في نهاية يوم التداول عند 4:10 مساءً بتوقيت نيويورك."),
    evaluationConsistency: pro ? t("Best day at most 50% of total profit in evaluation.", "أقصى مساهمة لأفضل يوم 50% من إجمالي الربح في الامتحان.") : t("Best day at most 40% of total profit in evaluation.", "أقصى مساهمة لأفضل يوم 40% من إجمالي الربح في الامتحان."),
    drawdown: pro ? t("End-of-day trailing drawdown and hard daily loss limits apply during evaluation and Sim-Funded trading.", "يسري حد خسارة متحرك في نهاية اليوم وحد يومي صارم أثناء الامتحان وفي حساب Sim-Funded.") : t("End-of-day trailing drawdown. Evaluation has no daily loss limit. On Sim-Funded accounts the daily limit pauses trading for the day ($1,000 / $2,000 / $3,000 at 50K / 100K / 150K).", "حد خسارة متحرك في نهاية اليوم. لا يوجد حد يومي في الامتحان. في Sim-Funded يُوقف التداول لبقية اليوم عند خسارة 1,000 أو 2,000 أو 3,000 دولار لأحجام 50 أو 100 أو 150 ألفاً."),
    pricePeriod: "monthly",
    pricing: legacy ? t("This version applies to evaluations created before 04:30 ET on 5 November 2026 and the Sim-Funded and Live accounts originating from them. Use your original subscription or reset invoice for fees.", "تنطبق هذه النسخة على الامتحانات المنشأة قبل 04:30 صباحاً بتوقيت نيويورك في 5 نوفمبر 2026 وحسابات المحاكاة والحسابات الحقيقية الناتجة عنها. راجع فاتورة الاشتراك أو الإعادة الأصلية لمعرفة الرسوم.") : pro ? t("Monthly USD subscription at 50K / 100K / 150K: $139 / $199 / $269. Reset fees: $129 / $189 / $259.", "الاشتراك الشهري لأحجام 50 و100 و150 ألفاً هو 139 و199 و269 دولاراً. رسوم الإعادة 129 و189 و259 دولاراً بالترتيب.") : t("Monthly USD subscription at 50K / 100K / 150K: $119 / $169 / $229. Reset fees: $109 / $159 / $219.", "الاشتراك الشهري لأحجام 50 و100 و150 ألفاً هو 119 و169 و229 دولاراً. رسوم الإعادة 109 و159 و219 دولاراً بالترتيب."),
    activation: t("After passing, verify your identity and sign the Sim-Funded terms. There is no activation fee.", "بعد النجاح تحقّق من الهوية ووقّع شروط Sim-Funded. لا تُفرض رسوم تفعيل."),
    funded: [t("Sim-Funded accounts earn real payouts on simulated trading. The evaluation consistency and target end at this stage. FTMO may invite consistently profitable traders with a record of approved payouts to trade real capital.", "يحصل المتداول على دفعات حقيقية من تداول محاكاة في Sim-Funded. ينتهي هدف الامتحان وشرط اتساقه هنا. يمكن أن يدعو FTMO أصحاب سجل الدفعات المعتمدة والأداء المستمر للتداول برأس مال حقيقي.")],
    payoutDetails: [
      pro ? t("At 50K / 100K / 150K, earn at least $200 / $300 / $500 on each of five days per cycle. The request may cover 100% of available profit up to $5,000 / $6,000 / $8,000 respectively.", "لأحجام 50 و100 و150 ألفاً، حقّق 200 و300 و500 دولار على الترتيب في كل يوم من خمسة أيام بالدورة. يمكن طلب 100% من الربح المتاح بسقف 5,000 و6,000 و8,000 دولار بالترتيب.") : legacy ? t("At 50K / 100K / 150K, four qualifying days per cycle require $150 / $250 / $300 each. The 50% withdrawal limit and $2,500 / $3,000 / $4,000 caps apply.", "لأحجام 50 و100 و150 ألفاً، يلزم ربح 150 و250 و300 دولار بالترتيب في كل يوم من أربعة أيام للدورة. سقف الطلب نصف الربح المتاح، بحد أقصى 2,500 و3,000 و4,000 دولار على الترتيب.") : t("At 50K / 100K / 150K, earn at least $150 / $300 / $450 on each of four days per cycle. Request up to half of available profit, capped at $2,500 / $3,000 / $4,000 respectively.", "لأحجام 50 و100 و150 ألفاً، حقّق 150 و300 و450 دولار على الترتيب في كل يوم من أربعة أيام بالدورة. يمكن طلب نصف الربح المتاح بسقف 2,500 و3,000 و4,000 دولار بالترتيب."),
      t("Sim-Funded requests start at $20. At least half the request must come from new profit in this cycle. Your share of the accepted request is 90%.", "يبدأ طلب Sim-Funded من 20 دولاراً، ويجب توليد نصف مبلغ الطلب على الأقل كربح جديد خلال الدورة. حصتك من الطلب المقبول 90%."),
      t("Live has a separate one-time safety net equal to the initial maximum drawdown. After clearing it, eligible profits above initial capital can be requested daily at 90%, without a payout cap. A full withdrawal can still breach your floor.", "في الحساب الحقيقي هامش أمان لمرة واحدة يساوي الخسارة القصوى الابتدائية. بعد تجاوزه يمكن طلب الربح المؤهل فوق رأس المال الابتدائي يومياً بحصة 90% ودون سقف للدفعة. سحب الرصيد المتاح كاملاً قد يخرق حد الخسارة."),
    ],
    cautions: [...(pro ? [] : [t("Growth evaluations created before 04:30 ET on 5 November 2026 keep their original drawdown and daily qualifying-profit thresholds, including any resulting funded accounts. Select the matching date in this guide.", "تبقى حدود الخسارة وأرباح اليوم المؤهل للامتحانات Growth المنشأة قبل 04:30 صباحاً بتوقيت نيويورك في 5 نوفمبر 2026 على قيمها الأصلية، وكذلك للحسابات المموّلة الناتجة عنها. اختر النسخة المناسبة لتاريخك.")]), t("Use the Futures Client Area calculator to confirm the amount for this cycle. Sim-Funded caps shown here apply before any invitation to live funding.", "استخدم حاسبة منطقة عملاء Futures لتأكيد المبلغ المتاح لهذه الدورة. سقوف Sim-Funded المعروضة تخص مرحلة ما قبل الدعوة إلى الحساب الحقيقي.")],
    payout: { mode: "dashboard", share: 90, days: pro ? 5 : 4 }, sources: futuresSources,
  };
});

export const ftmo: PropFirm = {
  slug: "ftmo", name: "FTMO", short: "FTMO", accent: "#77A8FF", market: t("CFDs & futures", "عقود فروقات وعقود آجلة"), website: "https://ftmo.com/en/",
  description: t("Check CFD 1-Step, 2-Step and Instant terms, or follow Futures Growth and Pro from evaluation through simulated and live payouts.", "راجع شروط CFD بنظام 1-Step و2-Step وInstant، أو تتبّع حسابات Futures Growth وPro من الامتحان حتى الدفعات في المحاكاة والحساب الحقيقي."),
  programs: [...cfdPrograms, instant, ...futuresPrograms],
  receiving: [
    t("CFD: request in Account MetriX, submit payment details and confirm the invoice. FTMO usually completes the account review in 1–2 business days and sends payment within 1–2 business days of invoice approval.", "لعقود الفروقات: اطلب من Account MetriX وأدخل بيانات الدفع واعتمد الفاتورة. تراجع FTMO الحساب عادةً خلال يوم إلى يومَي عمل وترسل الدفعة خلال يوم إلى يومَي عمل بعد اعتماد الفاتورة."),
    t("CFD methods include bank wire, crypto, eligible Visa Direct or Mastercard Send transfers up to $20,000, and Skrill up to $3,000. FTMO charges no extra withdrawal commission.", "تشمل طرق CFD حوالة بنكية أو عملات رقمية أو Visa Direct وMastercard Send للبطاقات المؤهلة حتى 20,000 دولار، وSkrill حتى 3,000 دولار. لا تفرض FTMO عمولة سحب إضافية."),
    t("Futures: request in the Futures Client Area and confirm the invoice after approval. Methods include Wise, Revolut bank wire, supported card transfers and crypto. The live team supplies live-account request instructions.", "للعقود الآجلة: قدّم الطلب من منطقة عملاء Futures وأكّد الفاتورة بعد الموافقة. تشمل طرق الاستلام Wise وحوالة Revolut وبطاقات مدعومة وعملات رقمية. يزوّد فريق الحساب الحقيقي المتداول بتعليمات الطلب الخاصة به."),
  ],
  important: [t("All sizes shown are USD. Follow the limits attached to the product and account shown in your client area.", "الأحجام المعروضة بالدولار. اعتمد حدود المنتج والحساب الظاهرة في منطقة العميل الخاصة بك.")],
  faqs: [
    { question: t("Do losing days count in the CFD 1-Step consistency calculation?", "هل تدخل الأيام الخاسرة في حساب اتساق CFD 1-Step؟"), answer: t("Yes for orders created or accounts merged from 12 October 2026. Older directly issued accounts use only profitable days. In both cases the ceiling is 50%.", "نعم للطلبات المنشأة أو الحسابات المدمجة من 12 أكتوبر 2026. الحسابات الصادرة مباشرة من طلبات أقدم تعتمد الأيام الرابحة فقط. السقف في الحالتين 50%.") },
    { question: t("Which FTMO account can lead to trading real capital?", "أي حساب من FTMO قد يؤدي للتداول برأس مال حقيقي؟"), answer: t("The CFD accounts pay rewards on simulated trading. FTMO Futures can invite a trader from Sim-Funded to Live after reviewing the trader’s record.", "تدفع حسابات CFD مكافآت على تداول المحاكاة. في Futures يمكن أن تدعو FTMO المتداول من Sim-Funded إلى Live بعد مراجعة سجله.") },
    { question: t("Does an Instant reward reset my trailing loss limit?", "هل تُعاد تهيئة حد الخسارة المتحرك بعد مكافأة Instant؟"), answer: t("The high-water loss floor carries forward after payment. Check that the post-withdrawal balance can still support it.", "يبقى حد الخسارة المرتبط بأعلى رصيد سارياً بعد الدفعة. تأكّد من أن الرصيد المتبقي يكفي للبقاء فوقه.") },
  ],
  sources: cfdSources,
};

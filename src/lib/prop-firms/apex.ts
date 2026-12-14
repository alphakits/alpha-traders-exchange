import { text as t, type FirmProgram, type PropFirm } from "./types";
const base = "https://apextraderfunding.com/help-center/";
const eodSource = { title: "EOD evaluation", url: base + "eod-trailing-drawdown-accounts/eod-evaluations/" };
const eodPay = { title: "EOD payout tables", url: base + "eod-trailing-drawdown-accounts/eod-payouts/" };
const intraSource = { title: "Intraday evaluation", url: base + "evaluation-accounts-ea/intraday-trailing-drawdown-evaluations/" };
const intraPay = { title: "Intraday payout tables", url: base + "uncategorized/intraday-trailing-drawdown-payouts/" };
const legacyPay = { title: "Legacy PA payouts", url: base + "legacy-payouts/legacy-pa-payout-parameters/" };
const programs: FirmProgram[] = [false, true].map(intraday => ({
  id: intraday ? "intraday" : "eod", name: intraday ? "Intraday Trailing" : "EOD Drawdown",
  tagline: intraday ? t("Loss floor follows intraday equity highs", "حد الخسارة يتبع أعلى قيمة أثناء الجلسة") : t("Loss floor updates at the end of the day", "حد الخسارة يتحدّث بنهاية اليوم"),
  tiers: [25000, 50000, 100000, 150000].map((size, i) => ({
    size, targets: [[1500, 3000, 6000, 9000][i]], maxLoss: [1000, 2000, 3000, 4000][i], dailyLoss: intraday ? undefined : [500, 1000, 1500, 2000][i], contracts: [4, 6, 8, 12][i],
    minPayout: 500, buffer: [1100, 2100, 3100, 4100][i], dailyProfit: (intraday ? [100, 200, 250, 300] : [100, 250, 300, 350])[i],
    caps: (intraday ? [[1000,1000,1000,1000,1000,1000],[1500,2000,2500,2500,3000,3000],[2000,2500,3000,3000,4000,4000],[2500,3000,3000,4000,4000,5000]] : [[1000,1000,1000,1000,1000,1000],[1500,1500,2000,2500,2500,3000],[2000,2500,2500,3000,4000,4000],[2500,3000,3000,3000,4000,5000]])[i],
  })),
  evaluationDays: t("Can pass in 1 day; 30 calendar days of access", "ممكن النجاح بيوم واحد؛ صلاحية الامتحان 30 يوماً تقويمياً"),
  evaluationConsistency: t("No evaluation consistency requirement", "لا يوجد شرط اتساق بالامتحان"),
  drawdown: intraday ? t("Trailing intraday, including unrealized profits. Giving back an open profit can still hit the raised floor.", "متحرك أثناء الجلسة ويشمل الأرباح المفتوحة. تراجع ربح صفقة مفتوحة ممكن يلمس حد الخسارة الذي ارتفع.") : t("Calculated at the daily close, then enforced throughout the next session. EOD does not mean losses are checked only at closing.", "يُحسب عند الإغلاق اليومي ثم يُطبّق خلال الجلسة التالية. EOD لا يعني أن الخسائر تُفحص عند الإغلاق فقط."),
  pricing: t("EOD and Intraday evaluations are one-time 30-calendar-day purchases. They do not rebill or offer resets. If one expires or fails, a new attempt requires another purchase. Select your account size, platform and fee option in Apex’s configurator for the actual price.", "تُشترى امتحانات EOD وIntraday مرة واحدة لمدة 30 يوماً تقويمياً. لا تتجدد تلقائياً ولا تتوفر إعادة ضبط. إذا انتهت المدة أو فشل الحساب، يلزم شراء امتحان جديد. اختر حجم الحساب ومنصة التداول وخيار الرسوم في موقع Apex لمعرفة السعر الفعلي."),
  activation: t("Activate the same size and type of PA within seven calendar days of the dashboard marking the evaluation Passed. This window also applies to a pass on day 30. Standard and no-activation-fee purchase options have different upfront costs.", "فعّل PA من نفس الحجم والنوع خلال سبعة أيام تقويمية من ظهور Passed في اللوحة، حتى عند النجاح في اليوم الثلاثين. تختلف تكلفة الشراء الأولية بين خيار Standard وخيار الإعفاء من رسم التفعيل."),
  funded: [
    t("A Performance Account (PA) is simulated. Its maximum position scales with the previous day’s closing balance. The highest PA limits are 2 / 4 / 6 / 10 mini contracts for 25K / 50K / 100K / 150K respectively. Your starting limit can be lower.", "حساب الأداء PA يعمل بالمحاكاة. يتدرج حد العقود حسب رصيد إغلاق اليوم السابق. أعلى حد هو 2 / 4 / 6 / 10 عقود ميني لأحجام 25K / 50K / 100K / 150K على الترتيب. قد تبدأ بحد أقل."),
    t("A PA’s daily loss limit follows its scaling level. Hitting the DLL stops trading for the session. Touching the drawdown floor, including open P&L, closes the PA.", "يتغير حد الخسارة اليومية في PA حسب مستوى التدرّج. بلوغ حد DLL يوقف التداول لبقية الجلسة. أما لمس حد التراجع، بما يشمل ربح وخسارة الصفقات المفتوحة، فيغلق الحساب."),
    t("To keep a current PA active, record at least two separate days with $50 or more in net profit in every rolling 30-calendar-day period. Each household may have up to 20 active PAs across EOD, Intraday and Legacy combined.", "للحفاظ على PA الحالي نشطاً، حقق ربحاً صافياً لا يقل عن $50 في يومين منفصلين خلال كل فترة متحركة من 30 يوماً تقويمياً. الحد لكل أسرة هو 20 حساب PA نشطاً إجمالاً عبر EOD وIntraday وLegacy."),
  ],
  payoutDetails: [
    t("Every payout needs 5 qualifying trading days. Only days reaching your size-specific daily net profit count; days need not be consecutive.", "كل سحب يحتاج 5 أيام تداول مؤهلة. يُحسب فقط اليوم الذي يحقق حد الربح اليومي الصافي لحجمك؛ مش شرط تكون متتالية."),
    t("Best day must be strictly below 50% of cycle profit. Exactly 50% does not satisfy the wording of the payout policy.", "أفضل يوم لازم يكون أقل من 50% من ربح الدورة. نسبة 50% بالضبط لا تستوفي النص الرسمي لسياسة السحب."),
    t("Keep the full safety net (drawdown + $100) throughout the PA lifetime. Only profits above it can be requested, with a $500 minimum.", "لازم يظل كامل هامش الأمان (حد الخسارة + $100) طوال عمر PA. تسحب الأرباح فوقه فقط، وبحد أدنى $500."),
    t("The cap changes with payout number. The trader keeps 100% of an approved sim payout. A PA ends after its sixth payout.", "السقف يتغير حسب رقم السحب. حصتك 100% من سحب المحاكاة الموافق عليه. تنتهي PA بعد السحب السادس."),
  ],
  cautions: [
    t("After requesting, treat the money as already deducted. Falling below the required threshold can cause denial.", "بعد تقديم الطلب اعتبر المبلغ مخصوماً. النزول تحت الرصيد المطلوب ممكن يسبب رفض السحب."),
    t("Cross-account hedging and prohibited conduct can close accounts. A later live invitation has separate terms.", "التحوّط المتعاكس بين الحسابات والسلوك المحظور ممكن يغلق الحساب. الدعوة لاحقاً إلى Live لها شروط منفصلة."),
  ],
  payout: { mode: "above-buffer", share: 100, days: 5, consistency: 50, strictConsistency: true, maxPayouts: 6 },
  sources: [intraday ? intraSource : eodSource, intraday ? intraPay : eodPay],
}));

export const apex: PropFirm = {
  slug: "apex", name: "Apex Trader Funding", short: "AP", accent: "#F08268", market: t("Futures", "عقود مستقبلية"), website: "https://apextraderfunding.com/",
  description: t("Choose EOD or Intraday. See the exact safety net and all six payout caps.", "اختار EOD أو Intraday، وشوف هامش الأمان وسقف كل واحدة من السحوبات الستة."),
  programs,
  receiving: [
    t("Dashboard → Account Details → choose PA → Payout → Request Payout. Add your method under payout settings, enter the amount and confirm the agreement.", "لوحة الشركة ← Account Details ← اختار PA ← Payout ← Request Payout. أضف طريقة الاستلام بالإعدادات، اكتب المبلغ وأكّد الاتفاقية."),
    t("US users receive ACH deposits. International users use Plane: the first approved payout triggers an invitation to connect a local bank. Method availability depends on country and verification.", "داخل أمريكا الاستلام عبر ACH. خارج أمريكا عبر Plane: بعد أول موافقة تصلك دعوة لربط بنكك المحلي. التوافر حسب البلد والتحقق."),
    t("The payment-method article estimates review within 2 business days and 5–11 business days overall. Check Payout History and your provider; these are estimates, not the qualifying trading-day count.", "صفحة طرق الدفع تقدّر المراجعة خلال يومي عمل ووصول الدفعة خلال 5–11 يوم عمل إجمالاً. تابع Payout History ومزوّد الدفع؛ هذه تقديرات وليست عدد أيام التداول المؤهلة."),
  ],
  important: [
    t("Legacy evaluations sold before March 1, 2026 keep their original terms and lead to a Legacy PA. Confirm the account label, including for later promotional Legacy accounts. Legacy payouts require eight trading days, including five with $50 or more net profit. The 30% best-day limit ends at payout six or a transfer to Live. The Legacy safety-net rule applies to the first three payouts.", "تحتفظ امتحانات Legacy المبيعة قبل 1 مارس 2026 بشروطها الأصلية وتؤدي إلى PA من نوع Legacy. تحقّق من نوع حسابك، بما في ذلك حسابات Legacy الترويجية اللاحقة. يتطلب السحب ثمانية أيام تداول منها خمسة أيام بربح صافٍ $50 أو أكثر. ينتهي حد اتساق أفضل يوم البالغ 30% عند السحب السادس أو الانتقال إلى Live. يسري هامش أمان Legacy على أول ثلاثة سحوبات."),
    t("Legacy: first-five caps are $1,500 / $2,000 / $2,500 / $2,750 for 25K / 50K / 100K / 150K. First $25,000 paid per account uses a 100% split, then 90%. Read Legacy rules for its $500 safety-net exception and other sizes.", "Legacy: سقف أول خمسة سحوبات هو $1,500 / $2,000 / $2,500 / $2,750 لأحجام 25K / 50K / 100K / 150K. أول $25,000 مدفوعة لكل حساب حصتها 100% وبعدها 90%. راجع Legacy لاستثناء $500 من هامش الأمان والأحجام الأخرى."),
  ],
  faqs: [
    {
      question: t("Does passing my evaluation put me in the live market?", "هل أنتقل للسوق الحقيقي عند اجتياز الامتحان؟"),
      answer: t("Passing earns a simulated PA. Apex decides when to invite traders into Live. On selection, evaluations close and PAs are deactivated. Apex may track eligible simulated gains for future Bonus Vault rewards. These amounts do not become a cash balance.", "بعد النجاح تتأهل لـPA بالمحاكاة. تختار Apex المتداولين الذين تنتقل بهم إلى Live. عند اختيارك تُغلق الامتحانات وتتوقف حسابات PA. قد تُسجّل الأرباح المؤهلة من المحاكاة لمكافآت Bonus Vault اللاحقة، ولا تصبح رصيداً نقدياً."),
    },
    {
      question: t("How do losses and payouts work after a Live invitation?", "ما حدود الخسارة والسحب بعد الدعوة إلى Live؟"),
      answer: t("The first live account starts at $0, with three mini contracts (or 30 micros) and a $3,000 end-of-day drawdown. At $3,100 profit the loss floor locks at +$100. You may request at least $500 from profits above the $3,100 cushion daily, with 90% of live profits going to the trader.", "يبدأ أول حساب Live برصيد $0 وحد ثلاثة عقود ميني أو 30 مايكرو، وحد تراجع $3,000 بنهاية اليوم. عند ربح $3,100 يثبت حد الخسارة عند موجب $100. يمكن طلب سحب يومي بحد أدنى $500 من الأرباح فوق هامش $3,100، وحصة المتداول من أرباح Live هي 90%."),
    },
    {
      question: t("Why can my $50K account have five winning days but still show no payout?", "لماذا لا يظهر السحب في حساب $50,000 رغم تحقيق خمسة أيام رابحة؟"),
      answer: t("Check the type. Each qualifying day needs $250 net on EOD or $200 on Intraday. For a $500 request, the balance must reach $52,600, and your largest profitable day must be strictly under half the cycle’s total profit. The account must also remain in good standing.", "تحقق من النوع. يحتاج اليوم المؤهل إلى صافي $250 في EOD أو $200 في Intraday. لطلب $500 يجب أن يصل الرصيد إلى $52,600، وأن يكون ربح أفضل يوم أقل من نصف إجمالي ربح الدورة، مع بقاء الحساب مستوفياً قواعد الشركة."),
    },
    {
      question: t("What happens after my sixth EOD or Intraday payout?", "ماذا يحدث بعد السحب السادس من EOD أو Intraday؟"),
      answer: t("Apex closes that PA after six approved payouts. A new PA requires another passed evaluation. A Live invitation is a separate decision.", "تغلق Apex حساب PA بعد ستة سحوبات معتمدة. يتطلب الحصول على PA جديد اجتياز امتحان آخر. الدعوة إلى Live قرار منفصل."),
    },
  ],
  sources: [
    eodSource, eodPay, intraSource, intraPay, legacyPay,
    { title: "Performance Account scaling levels", url: base + "additional-helpful-items/scaling-levels-pa-explained/" },
    { title: "EOD Performance Accounts", url: base + "eod-trailing-drawdown-accounts/eod-performance-accounts-pa/" },
    { title: "Intraday Performance Accounts", url: base + "intraday-trailing-drawdown-accounts/intraday-trailing-drawdown-performance-accounts-pa/" },
    { title: "Evaluation fees and access", url: base + "billing/evaluation-plan-fees-and-access-explained/" },
    { title: "Activation deadline", url: base + "billing/pa-activation-process-deadline-explained/" },
    { title: "Inactivity rules", url: base + "billing/inactivity-policy-on-performance-accounts-pa/" },
    { title: "Legacy account rules and transition", url: base + "legacy-products/legacy-products-overview/" },
    { title: "Live trading, withdrawals and Bonus Vault", url: base + "getting-started/apex-live-prop-trading-program-faq/" },
    { title: "Payout request steps", url: base + "additional-helpful-items/how-to-request-a-payout/" },
    { title: "Payment methods and delivery estimates", url: base + "additional-helpful-items/payout-method-information/" },
    { title: "Current configured prices", url: "https://apextraderfunding.com/" },
  ],
};

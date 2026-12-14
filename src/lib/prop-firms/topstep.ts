import { text as t, type FirmProgram, type PropFirm } from "./types";
const base = "https://help.topstep.com/en/articles/";
const sources = [
  { title: "Trading Combine rules", url: base + "8284197-trading-combine-parameters" },
  { title: "Pricing & resets", url: base + "14289835-topstep-pricing-and-payment-questions" },
  { title: "Payout policy & methods", url: base + "8284233-topstep-payout-policy" },
  { title: "Daily Loss Limit (DLL)", url: base + "10490293-daily-loss-limit-in-the-trading-combine-and-express-funded-account" },
  { title: "Maximum Loss Limit", url: base + "8284204-what-is-the-maximum-loss-limit" },
  { title: "Evaluation consistency", url: base + "8284208-consistency-at-topstep" },
];
const programs: FirmProgram[] = [false, true].map(consistency => ({
  id: consistency ? "xfa-consistency" : "xfa-standard",
  name: consistency ? "XFA Consistency" : "XFA Standard",
  tagline: consistency ? t("3 trading days + 40% consistency", "3 أيام تداول + اتساق 40%") : t("5 winning days, $150+ each", "5 أيام رابحة، $150 أو أكثر لكل يوم"),
  tiers: [50000, 100000, 150000].map((size, i) => ({
    size, targets: [[3000, 6000, 9000][i]], maxLoss: [2000, 3000, 4500][i], dailyLoss: [1000, 2000, 3000][i], contracts: [5, 10, 15][i],
    price: [49, 99, 199][i], noActivationPrice: [95, 149, 229][i], minPayout: 125, buffer: 0, dailyProfit: consistency ? undefined : 150,
    caps: [consistency ? [3000, 4000, 6000][i] : [2000, 3000, 5000][i]],
  })),
  evaluationDays: t("As few as 2 trading days", "ممكن خلال يومي تداول"),
  evaluationConsistency: t("Best day ≤55% of total net profit; a larger day raises the profit needed to pass.", "أفضل يوم ≤55% من صافي الربح الكلي؛ اليوم الأكبر يرفع الربح المطلوب للنجاح."),
  drawdown: t("EOD trailing MLL, enforced intraday. Touching the loss floor fails the account.", "حد خسارة متحرك حسب نهاية اليوم، يُراقب أثناء الجلسة. لمس حد الخسارة يفشل الحساب."),
  pricing: t("Prices shown are the base monthly subscription and reset prices. A rebill adds a reset credit. On the No Activation Fee path, adding a fixed DLL at purchase currently reduces the monthly price by $10 / $20 / $30 for 50K / 100K / 150K. Taxes and optional Level 2 data cost extra.", "الأسعار المعروضة هي الأسعار الأساسية للاشتراك الشهري وإعادة المحاولة. عند التجديد تضاف محاولة إعادة للحساب. في مسار No Activation Fee، اختيار حد خسارة يومي ثابت عند الشراء يخفض الاشتراك حالياً بمقدار $10 / $20 / $30 لأحجام 50K / 100K / 150K. قد تُضاف ضرائب ورسوم بيانات Level 2 الاختيارية."),
  activation: t("Activate the passed Combine from its Trade Report. Standard billing has a $149 base activation fee per XFA. No Activation Fee billing includes activation. At activation, choose Standard or Consistency for payouts. The choice is final.", "فعّل الامتحان الناجح من Trade Report. رسم التفعيل الأساسي في مسار الدفع Standard هو $149 لكل XFA، ويشمل مسار No Activation Fee التفعيل. عند التفعيل اختر Standard أو Consistency للسحوبات. الاختيار نهائي."),
  funded: [
    t("Pass → subscription ends → activate XFA from the dashboard. Evaluation profits do not transfer. XFA is simulated and starts at $0; 50K/100K/150K describes buying power.", "تنجح ← ينتهي الاشتراك ← تفعّل XFA من لوحة الشركة. أرباح الامتحان لا تنتقل. XFA حساب محاكاة يبدأ من $0؛ و50K/100K/150K قوة شرائية."),
    t("The XFA scaling plan sets the contracts you may trade. You may hold up to five active XFAs. An XFA can close after more than 30 days without trading.", "عدد العقود المسموح بها يتبع خطة التدرّج في XFA. يمكن الاحتفاظ بما يصل إلى خمسة حسابات XFA نشطة. قد يُغلق الحساب بعد أكثر من 30 يوماً دون تداول."),
    t("Topstep’s risk team reviews your trading before calling you up to a Live Funded Account. At call-up, your XFAs close. For regular tiers, Topstep caps transferable XFA balances at the assigned Live size. Part is available to trade and the remainder is held in reserve, released in stages at profit milestones.", "يراجع فريق المخاطر أداءك قبل دعوتك إلى حساب Live للتداول بأموال حقيقية. عند الانتقال تُغلق حسابات XFA. في الأحجام المعتادة، الحد الأعلى لما يُنقل من أرصدتها هو حجم حساب Live المخصص لك. يُتاح جزء للتداول ويُفرج عن الاحتياطي على مراحل عند بلوغ أهداف الربح."),
  ],
  payoutDetails: [
    consistency ? t("Each cycle: at least 3 days with a trade; best day's net profit must be ≤40% of total net profit. Day count and consistency reset after a payout.", "كل دورة: 3 أيام فيها تداول على الأقل؛ صافي أفضل يوم لا يتجاوز 40% من صافي الربح. عدّ الأيام والاتساق يبدأ من جديد بعد السحب.") : t("Each cycle: 5 non-consecutive winning days of at least $150 net each. After your first payout, you also need positive net profit of at least $0.01 since your last payout.", "كل دورة: 5 أيام رابحة، مش شرط متتالية، بصافي $150 على الأقل لليوم. بعد أول سحب، لازم أيضاً يكون صافي الربح منذ آخر سحب $0.01 أو أكثر."),
    t("Request at most 50% of the XFA balance, within the size-specific cap. You receive 90% before transfer fees. Minimum request: $125.", "تطلب حتى 50% من رصيد XFA، ضمن سقف حجم حسابك. حصتك 90% قبل رسوم التحويل. أقل طلب $125."),
    t("DLL promotion: doubled caps apply only when DLL was purchased with a qualifying NEW Combine from June 2, 2026, 3:30 PM CT, while the offer is active. Adding DLL at XFA activation or a personal limit does not qualify.", "عرض DLL: السقف المضاعف فقط عند شراء Combine جديد مؤهل مع DLL، من 2 يونيو 2026 الساعة 3:30 مساءً CT وخلال سريان العرض. إضافته عند تفعيل XFA أو كحد شخصي لا تؤهّل للمضاعفة."),
    t("After the first payout, MLL becomes $0 permanently. The remaining XFA balance is your loss cushion. The payout-request trading day does not count toward the next cycle.", "بعد أول سحب يصبح حد MLL هو $0 نهائياً. الرصيد المتبقي في XFA هو هامش الخسارة المتاح. يوم طلب السحب لا يُحسب ضمن الدورة التالية."),
  ],
  cautions: [
    t("A purchase-set DLL cannot be changed later. Reaching DLL pauses the session; reaching MLL closes the account. Removing DLL never removes MLL.", "DLL المضاف عند الشراء لا يتغير لاحقاً. بلوغ DLL يوقف الجلسة؛ بلوغ MLL يغلق الحساب. عدم وجود DLL لا يلغي MLL."),
    t("Trading sessions use Chicago time (CT), including daylight saving: 5 PM to 3:10 PM next day. A winning day locks at 4 PM CT.", "الجلسة حسب توقيت شيكاغو CT مع التوقيت الصيفي: من 5 مساءً إلى 3:10 مساء اليوم التالي. يُثبّت اليوم الرابح عند 4 مساءً CT."),
    t("The estimate uses the regular XFA 90/10 split. Traders who joined the new Topstep dashboard before January 12, 2026 keep the first $10,000 in lifetime profits, then receive 90%. Legacy dashboard payouts are excluded from that $10,000.", "الحاسبة تطبق حصة XFA المعتادة، وهي 90%. من انضم إلى لوحة Topstep الجديدة قبل 12 يناير 2026 يحتفظ بأول $10,000 من الأرباح التراكمية ثم يحصل على 90%. سحوبات لوحة Legacy لا تدخل ضمن أول $10,000."),
  ],
  payout: { mode: "topstep", share: 90, days: consistency ? 3 : 5, consistency: consistency ? 40 : undefined, positiveCycleRequired: !consistency },
  sources,
}));

export const topstep: PropFirm = {
  slug: "topstep", name: "Topstep", short: "TS", accent: "#E8B85B", market: t("Futures", "عقود مستقبلية"), website: "https://www.topstep.com/",
  description: t("Trading Combine → Express Funded → Live. Understand both payout paths and the DLL option.", "Trading Combine ثم Express Funded ثم Live. افهم مسارات السحب وخيار DLL."), programs,
  receiving: [
    t("Open Topstep Dashboard → Payouts. Submit in CME market hours and complete the agreement and identity/payment details in your own name.", "افتح لوحة Topstep ثم Payouts. قدّم خلال ساعات سوق CME وأكمل الاتفاقية والتحقق وبيانات الاستلام باسمك."),
    t("International Wire/SWIFT: $30, estimated 5–10 business days. Internal approval can take 1–3 business days separately. Receiving-bank fees may also apply.", "الحوالة الدولية Wire/SWIFT: رسوم $30 ومدة تقديرية 5–10 أيام عمل. الموافقة الداخلية قد تستغرق 1–3 أيام عمل إضافية. ممكن رسوم من البنك المستلم."),
    t("Topstep suspended Wise payouts in November 2026. Eligible international traders can use wire. US traders can use ACH ($30), Aeropay (no Topstep fee), or an eligible transfer to their Topstep Brokerage account (no fee, generally same day for requests by noon CT).", "علّقت Topstep السحب عبر Wise في نوفمبر 2026. يمكن للمؤهلين خارج أمريكا استخدام الحوالة البنكية الدولية. داخل أمريكا تتوفر ACH برسوم $30، وAeropay دون رسم من Topstep، والتحويل المؤهل إلى حساب Topstep Brokerage دون رسم، وعادةً في اليوم نفسه للطلبات المقدمة بحلول الظهر بتوقيت شيكاغو."),
  ],
  important: [
    t("In a regular Live account, five separate days with at least $150 net each unlock a request for up to half of the tradable balance with no dollar cap. After 30 such days in Live, daily requests are available up to the full unlocked balance, with a $125 minimum. Withdrawing all of it closes the account.", "في حساب Live المعتاد، بعد خمسة أيام بربح صافٍ لا يقل عن $150 في كل يوم يمكنك طلب حتى نصف الرصيد المتاح للتداول دون سقف بالدولار. بعد 30 يوماً بهذه الشروط في Live يمكن تقديم طلب يومي يصل إلى كامل الرصيد المتاح، بحد أدنى $125. سحب الرصيد كله يغلق الحساب."),
    t("Verify your citizenship and residence in Topstep’s eligibility list before purchase. In the 13 countries added on November 17, 2026, new purchases stopped. Existing Combines end at the earlier of the paid-through date or December 31 at 5 PM Chicago time. Already funded accounts can continue under their usual rules.", "راجع قائمة الأهلية بحسب الجنسية والإقامة قبل الشراء. توقفت المشتريات الجديدة في الدول الـ13 المضافة في 17 نوفمبر 2026. ينتهي الامتحان القائم عند انتهاء المدة المدفوعة أو 31 ديسمبر الساعة الخامسة مساءً بتوقيت شيكاغو، أيهما أسبق. يمكن للحسابات المموّلة القائمة الاستمرار بالشروط المعتادة."),
  ],
  faqs: [
    {
      question: t("Does passing the Combine give me the advertised account balance?", "هل أحصل على الرصيد المعلن للحساب عند النجاح؟"),
      answer: t("Your XFA starts at $0. The advertised account size sets your buying power. Your XFA balance grows from trading profits, and your eligible withdrawal is based on that balance.", "يبدأ رصيد XFA من $0. الحجم المعلن يحدد قوتك الشرائية. يتكون رصيد XFA من أرباح تداولك وتُحسب أهلية السحب على أساس هذا الرصيد."),
    },
    {
      question: t("Do five XFA payouts guarantee a Live account?", "هل تضمن خمسة سحوبات من XFA حساب Live؟"),
      answer: t("Topstep reviews each trader individually. There is no fixed payout count for a call-up. Residence can also limit you to simulated funded accounts or a Pro Account.", "تراجع Topstep كل متداول على حدة. لا يوجد عدد محدد من السحوبات يضمن الانتقال. وقد يقتصر المسار في بعض البلدان على الحسابات المموّلة بالمحاكاة أو حساب Pro."),
    },
    {
      question: t("Do the XFA estimates apply to Topstep Challenges?", "هل تنطبق حاسبة XFA على Topstep Challenges؟"),
      answer: t("The regular Challenge pays a fixed reward. Reach the specified target in each of two rounds, then request the one-time payout. The trader receives 100% and the account closes. A Labs purchase follows its original drop’s rules.", "للتحدي المعتاد مكافأة ثابتة. حقق الهدف المحدد في كلٍّ من جولتين ثم اطلب الدفعة لمرة واحدة. تحصل على 100% ويُغلق الحساب. أما التحدي المشترى ضمن Labs فيتبع شروط إصداره الأصلي."),
    },
    {
      question: t("How does the December $500K limited Combine differ?", "ما شروط امتحان $500K المحدود في ديسمبر؟"),
      answer: t("The limited account costs $1,499 once and expires after 90 days. Its evaluation target is $50,000, its static maximum loss is $20,000 and its required DLL is $10,000. Its XFA needs five $2,000 winning days per request, caps each request at half the eligible balance or $50,000 (whichever is lower), and closes at $150,000 in total requests. It has no Live stage. See the limited-product rules for availability and trading restrictions.", "يكلف الحساب المحدود $1,499 مرة واحدة وينتهي الامتحان بعد 90 يوماً. هدفه $50,000، وحد خسارته الثابت $20,000، وحدّه اليومي الإلزامي $10,000. يتطلب السحب من XFA خمسة أيام بربح $2,000 لكل يوم. أعلى طلب هو نصف الرصيد المؤهل أو $50,000، أيهما أقل، ويُغلق الحساب عند بلوغ مجموع الطلبات $150,000. لا توجد مرحلة Live. راجع شروط الإصدار المحدود للتوافر وقيود التداول."),
    },
  ],
  sources: [
    ...sources,
    { title: "Express Funded Account rules", url: base + "8284215-express-funded-account-parameters" },
    { title: "Live account parameters", url: base + "10657969-live-funded-account-parameters" },
    { title: "Live account selection", url: base + "13747178-live-funded-account-call-up-and-call-down-process" },
    { title: "Country eligibility and transition dates", url: base + "8284116-am-i-eligible-to-trade-with-topstep" },
    { title: "Evaluation challenge rules", url: base + "18466040-topstep-challenges" },
    { title: "Limited products and $500K terms", url: base + "18515544-topstep-limited-products" },
    { title: "Subscription and rebill credits", url: base + "8284121-trading-combine-subscriptions" },
  ],
};

import type { SmartTradeGuidance } from "./smart-trade-guidance";
import type { TradeRoomLocale } from "./trade-room-copy";

export type TradeRoomNextStep = { title: string; instruction: string; actionLabel?: string };
type StepCopy = Record<TradeRoomLocale, TradeRoomNextStep>;

const steps = {
  bankDetails: {
    en: { title: "Check where to pay", instruction: "Open the seller's bank details. Check the account and full total before making one payment." },
    ar: { title: "تأكد وين تدفع", instruction: "افتح تفاصيل حساب البائع. تأكد من الحساب والمبلغ الكامل قبل ما تدفع مرة واحدة." },
    he: { title: "בדקו לאן לשלם", instruction: "פתחו את פרטי הבנק של המוכר. בדקו את החשבון ואת הסכום המלא לפני ביצוע תשלום אחד." },
  },
  bankPay: {
    en: { title: "Pay once, then add your receipt", instruction: "Pay the full total using these bank details. After paying, choose your receipt and confirm the upload." },
    ar: { title: "ادفع مرة واحدة، وبعدها ارفع الإيصال", instruction: "ادفع المبلغ الكامل حسب تفاصيل الحساب. بعد الدفع، اختار الإيصال وأكد رفعه." },
    he: { title: "שלמו פעם אחת, ואז צרפו קבלה", instruction: "שלמו את הסכום המלא לפי פרטי הבנק. לאחר התשלום, בחרו את הקבלה ואשרו את ההעלאה." },
  },
  bankWait: {
    en: { title: "Waiting for the buyer to pay", instruction: "The receipt will appear here when submitted. Then check your bank account before confirming money received." },
    ar: { title: "بانتظار دفع المشتري", instruction: "الإيصال رح يظهر هون بعد إرساله. بعدها افحص حسابك البنكي قبل تأكيد استلام المبلغ." },
    he: { title: "ממתינים לתשלום מהקונה", instruction: "הקבלה תופיע כאן לאחר שליחתה. לאחר מכן בדקו את חשבון הבנק לפני אישור קבלת הכסף." },
  },
  bankCheck: {
    en: { title: "Check the payment in your bank", instruction: "Review the receipt, then check that the full amount actually arrived. Confirm receipt to see the buyer's wallet." },
    ar: { title: "افحص وصول الدفعة بحسابك البنكي", instruction: "راجع الإيصال وتأكد إن المبلغ الكامل وصل فعلياً. أكد الاستلام لتظهر محفظة المشتري." },
    he: { title: "בדקו את התשלום בבנק", instruction: "עברו על הקבלה ובדקו שהסכום המלא הגיע בפועל. אשרו קבלה כדי לראות את ארנק הקונה." },
  },
  bankBuyerWait: {
    en: { title: "Receipt sent — seller is checking", instruction: "Do not pay again. The seller checks the actual bank credit, then sends your USDT." },
    ar: { title: "تم إرسال الإيصال — البائع بيفحص", instruction: "لا تدفع مرة ثانية. البائع بيتأكد من وصول المبلغ للبنك، وبعدها بيرسل لك USDT." },
    he: { title: "הקבלה נשלחה — המוכר בודק", instruction: "אל תשלמו שוב. המוכר בודק את הזיכוי בפועל בבנק, ואז שולח את ה-USDT." },
  },
  bankPrepare: {
    en: { title: "Buyer wallet ready — start delivery", instruction: "Check the wallet, network and amount below. Start the delivery step before sending USDT; the button itself does not transfer funds.", actionLabel: "Start the sending step" },
    ar: { title: "محفظة المشتري جاهزة — ابدأ الإرسال", instruction: "تأكد من المحفظة والشبكة والمبلغ تحت. ابدأ خطوة الإرسال قبل تحويل USDT؛ الزر نفسه ما بيحوّل أموال.", actionLabel: "ابدأ خطوة الإرسال" },
    he: { title: "ארנק הקונה מוכן — התחילו העברה", instruction: "בדקו למטה את הארנק, הרשת והסכום. התחילו את שלב ההעברה לפני שליחת USDT; הכפתור עצמו לא מעביר כספים.", actionLabel: "התחילו את שלב השליחה" },
  },
  sellerSend: {
    en: { title: "Send USDT to the buyer", instruction: "After verifying full payment, send the exact USDT amount to this wallet on the shown network. Record delivery only after sending." },
    ar: { title: "أرسل USDT للمشتري", instruction: "بعد التأكد من استلام المبلغ كامل، أرسل كمية USDT المحددة لهالمحفظة على الشبكة الظاهرة. سجل الإرسال بعد التحويل فقط." },
    he: { title: "שלחו USDT לקונה", instruction: "לאחר אימות קבלת התשלום המלא, שלחו את כמות ה-USDT המדויקת לארנק הזה ברשת המוצגת. תעדו את ההעברה רק אחרי השליחה." },
  },
  sellerSendProof: {
    en: { title: "Send USDT, then add the transfer proof", instruction: "After verifying full payment, send the exact USDT amount to this wallet on the shown network. This trade requires proof: choose it and confirm the upload after sending." },
    ar: { title: "أرسل USDT، وبعدها ارفع إثبات التحويل", instruction: "بعد التأكد من استلام المبلغ كامل، أرسل كمية USDT المحددة لهالمحفظة على الشبكة الظاهرة. هالصفقة بتحتاج إثبات: اختاره وأكد رفعه بعد الإرسال." },
    he: { title: "שלחו USDT, ואז צרפו הוכחת העברה", instruction: "לאחר אימות קבלת התשלום המלא, שלחו את כמות ה-USDT המדויקת לארנק הזה ברשת המוצגת. העסקה דורשת הוכחה: בחרו אותה ואשרו העלאה לאחר השליחה." },
  },
  faceSellerSend: {
    en: { title: "Send USDT, then complete the trade", instruction: "Check that you received all the cash. Send the exact USDT amount to this wallet on the shown network, then confirm completion." },
    ar: { title: "أرسل USDT، وبعدها أكمل الصفقة", instruction: "تأكد إنك استلمت كل المبلغ نقداً. أرسل كمية USDT المحددة لهالمحفظة على الشبكة الظاهرة، وبعدها أكد إكمال الصفقة." },
    he: { title: "שלחו USDT, ואז השלימו את העסקה", instruction: "בדקו שקיבלתם את כל המזומן. שלחו את כמות ה-USDT המדויקת לארנק הזה ברשת המוצגת, ואז אשרו השלמה." },
  },
  buyerDelivery: {
    en: { title: "Waiting for your USDT", instruction: "Payment is recorded. Do not pay again or send another withdrawal code. The seller has the next step." },
    ar: { title: "بانتظار وصول USDT", instruction: "تم تسجيل الدفع. لا تدفع مرة ثانية ولا ترسل رمز سحب جديد. الخطوة الجاية عند البائع." },
    he: { title: "ממתינים ל-USDT שלכם", instruction: "התשלום נרשם. אל תשלמו שוב ואל תשלחו קוד משיכה נוסף. השלב הבא אצל המוכר." },
  },
  buyerWallet: {
    en: { title: "Seller marked USDT sent — check your wallet", instruction: "Check that the USDT arrived on the agreed network. The seller completes the trade; use chat or help if funds are missing." },
    ar: { title: "البائع سجل إرسال USDT — افحص محفظتك", instruction: "تأكد إن USDT وصل على الشبكة المتفق عليها. البائع بيكمل الصفقة؛ استخدم المحادثة أو المساعدة إذا المبلغ ما وصل." },
    he: { title: "המוכר סימן שה-USDT נשלח — בדקו את הארנק", instruction: "בדקו שה-USDT הגיע ברשת שסוכמה. המוכר משלים את העסקה; פנו בצ'אט או לעזרה אם הכספים חסרים." },
  },
  sellerFinish: {
    en: { title: "Finish the trade", instruction: "Confirm completion only after receiving full payment and actually sending all USDT. Do not send a second transfer." },
    ar: { title: "أكمل الصفقة", instruction: "أكد الإكمال فقط بعد استلام المبلغ كامل وإرسال كل USDT فعلياً. لا تعمل تحويل ثاني." },
    he: { title: "השלימו את העסקה", instruction: "אשרו השלמה רק לאחר קבלת התשלום המלא ושליחת כל ה-USDT בפועל. אל תשלחו העברה נוספת." },
  },
  atmCode: {
    en: { title: "Add the withdrawal details", instruction: "Create a code for the displayed cash total at the selected bank. Fill both protected fields below, then confirm sending them." },
    ar: { title: "أدخل تفاصيل السحب", instruction: "أنشئ رمز للمبلغ النقدي الظاهر من البنك المحدد. عبّي الحقلين المحميين تحت، وبعدها أكد إرسال التفاصيل." },
    he: { title: "הזינו את פרטי המשיכה", instruction: "צרו קוד לסכום המזומן המוצג בבנק שנבחר. מלאו את שני השדות המוגנים למטה, ואז אשרו את שליחתם." },
  },
  atmPrepared: {
    en: { title: "Send your saved withdrawal details", instruction: "Your saved code is still private. Check the cash total, then confirm sending it to the seller. Do not create another code." },
    ar: { title: "أرسل تفاصيل السحب المحفوظة", instruction: "رمزك المحفوظ لسه خاص. تأكد من المبلغ النقدي، وبعدها أكد إرساله للبائع. لا تنشئ رمز جديد." },
    he: { title: "שלחו את פרטי המשיכה השמורים", instruction: "הקוד השמור עדיין פרטי. בדקו את סכום המזומן, ואז אשרו את שליחתו למוכר. אל תצרו קוד נוסף." },
  },
  atmWait: {
    en: { title: "Waiting for the withdrawal code", instruction: "The buyer must confirm sending the protected details first. Do not collect cash or send USDT yet." },
    ar: { title: "بانتظار رمز السحب", instruction: "المشتري لازم يأكد إرسال التفاصيل المحمية أولاً. لا تسحب نقد ولا ترسل USDT بعد." },
    he: { title: "ממתינים לקוד המשיכה", instruction: "הקונה צריך לאשר תחילה את שליחת הפרטים המוגנים. עדיין אין למשוך מזומן או לשלוח USDT." },
  },
  atmCollect: {
    en: { title: "Withdraw the cash, then confirm", instruction: "Use the protected details below to collect the full amount at the selected bank. Confirm only when the cash is in your hands." },
    ar: { title: "اسحب النقد، وبعدها أكد", instruction: "استخدم بيانات السحب المحمية أدناه واسحب المبلغ كامل من البنك المحدد. أكد فقط لما يكون النقد بإيدك." },
    he: { title: "משכו את המזומן, ואז אשרו", instruction: "השתמשו בפרטי המשיכה המוגנים למטה ומשכו את הסכום המלא בבנק שנבחר. אשרו רק כשהמזומן בידיכם." },
  },
  atmBuyerWait: {
    en: { title: "Code sent — waiting for cash collection", instruction: "The seller has your withdrawal details. Do not create another code. The seller confirms collection before sending USDT." },
    ar: { title: "تم إرسال الرمز — بانتظار سحب النقد", instruction: "تفاصيل السحب وصلت للبائع. لا تنشئ رمز جديد. البائع بيأكد سحب النقد قبل إرسال USDT." },
    he: { title: "הקוד נשלח — ממתינים לאיסוף המזומן", instruction: "פרטי המשיכה אצל המוכר. אל תצרו קוד נוסף. המוכר מאשר איסוף לפני שליחת USDT." },
  },
  faceBuyer: {
    en: { title: "Meet and hand over the cash", instruction: "Agree on a public meeting place in chat. Confirm only after the seller receives the full cash total." },
    ar: { title: "التقوا وسلم المبلغ نقداً", instruction: "اتفقوا بالمحادثة على مكان عام للقاء. أكد فقط بعد ما يستلم البائع المبلغ النقدي كامل." },
    he: { title: "היפגשו ומסרו את המזומן", instruction: "תאמו מקום מפגש ציבורי בצ'אט. אשרו רק לאחר שהמוכר קיבל את מלוא סכום המזומן." },
  },
  faceBuyerReported: {
    en: { title: "Check the reported cash handover", instruction: "Do not hand over cash again. Confirm only if the seller actually received the full total; otherwise use chat or help." },
    ar: { title: "تأكد من تسليم النقد المسجل", instruction: "لا تسلم النقد مرة ثانية. أكد فقط إذا البائع استلم المبلغ كامل فعلياً؛ غير هيك استخدم المحادثة أو المساعدة." },
    he: { title: "בדקו את מסירת המזומן שדווחה", instruction: "אל תמסרו מזומן שוב. אשרו רק אם המוכר קיבל בפועל את הסכום המלא; אחרת השתמשו בצ'אט או בעזרה." },
  },
  faceSeller: {
    en: { title: "Count the cash, then confirm", instruction: "Meet at the agreed public place. Count the full cash total before confirming receipt and sending USDT." },
    ar: { title: "عد النقد، وبعدها أكد", instruction: "التقوا بالمكان العام المتفق عليه. عد المبلغ النقدي كامل قبل تأكيد الاستلام وإرسال USDT." },
    he: { title: "ספרו את המזומן, ואז אשרו", instruction: "היפגשו במקום הציבורי שסוכם. ספרו את מלוא סכום המזומן לפני אישור קבלה ושליחת USDT." },
  },
} satisfies Record<string, StepCopy>;

/** Short presentation copy only. Never authorizes, reveals or advances a trade. */
export function getTradeRoomNextStep({ guidance, locale, bankDetailsRevealed = false, hasPreparedCardlessDetails = false, sellerEvidenceRequired = false, sellerEvidencePresent = false }: {
  guidance: SmartTradeGuidance;
  locale: TradeRoomLocale;
  bankDetailsRevealed?: boolean;
  hasPreparedCardlessDetails?: boolean;
  sellerEvidenceRequired?: boolean;
  sellerEvidencePresent?: boolean;
}): TradeRoomNextStep | null {
  if (guidance.block !== null || guidance.blocksProgress || guidance.actor === "observer" || guidance.terminal) return null;
  const seller = guidance.actor === "seller";
  const bank = guidance.method === "Bank Transfer";
  const atm = guidance.method === "Cardless ATM Withdrawal";
  const face = guidance.method === "Face-to-Face (Meet in Person)";
  if (!bank && !atm && !face) return null;
  // A saved, still-private ATM code can be submitted deliberately. Any other
  // recorded payment at an early stage needs the existing recovery guidance.
  if (guidance.hasRecordedPayment && !(atm && guidance.status === "accepted" && hasPreparedCardlessDetails)) return null;
  let key: keyof typeof steps;
  switch (guidance.status) {
    case "accepted":
      key = bank ? seller ? "bankWait" : bankDetailsRevealed ? "bankPay" : "bankDetails"
        : atm ? seller ? "atmWait" : hasPreparedCardlessDetails ? "atmPrepared" : "atmCode"
          : seller ? "faceSeller" : "faceBuyer";
      break;
    case "payment_sent":
      key = bank ? seller ? "bankCheck" : "bankBuyerWait"
        : atm ? seller ? "atmCollect" : "atmBuyerWait"
          : seller ? "faceSeller" : "faceBuyerReported";
      break;
    case "funds_received":
      key = !seller ? "buyerDelivery" : bank ? "bankPrepare" : face ? "faceSellerSend" : "sellerSend";
      break;
    case "usdt_release_pending":
      key = !seller ? "buyerDelivery" : face ? "faceSellerSend"
        : bank && sellerEvidenceRequired && !sellerEvidencePresent ? "sellerSendProof" : "sellerSend";
      break;
    case "usdt_sent":
      key = seller ? "sellerFinish" : "buyerWallet";
      break;
    default:
      return null;
  }
  return steps[key][locale];
}

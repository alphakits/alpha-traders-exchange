import type { BriefItem, BriefTopic } from "@/lib/intelligence/brief";

export type Language = "en" | "ar" | "he";

export const hebrew: Record<BriefTopic, [string,string]> = {
  social:["רשתות חברתיות","פוסט יכול להשפיע על הציפיות. כדאי לבדוק את המקור ולהמתין לאישור עצמאי."],
  world:["בעולם","אירועים בעולם עשויים להשפיע על סחר, מחירי אנרגיה וביקוש לנכסים בטוחים."],
  crypto:["קריפטו","שינויים בשוק עשויים להשפיע על הנזילות ועל הביקוש בבורסות השונות."],
  whale:["העברה גדולה","העברה גדולה עשויה להשפיע על הנזילות. היעד לבדו אינו מעיד על קנייה או מכירה."],
  flows:["תנועות בבורסה","שיוך הכתובת לבורסה משוער. ייתכן שמדובר בהעברה פנימית."],
  supply:["היצע מטבעות","הנפקה או שריפה משנות את ההיצע ברשת זו. מנפיקים יכולים להעביר היצע בין רשתות."],
  volume:["מחזור מסחר","עלייה במחזור עשויה להאיץ שינויים במחיר. המחזור לבדו אינו מעיד על הכיוון."],
  price:["תנועת מחיר","תנועה חדה בבורסה אחת עשויה להיות זמנית. המחיר בבורסות אחרות עשוי להיות שונה."],
  derivatives:["חוזים עתידיים","שינוי בעלות או בהיקף של פוזיציות ממונפות עלול להגביר תנודתיות."],
  peg:["מטבעות יציבים","סטייה מדולר אחד עשויה להשפיע על ערך הביטחונות. הנתון מגיע מבורסה אחת."],
  liquidation:["חיסול פוזיציה","הבורסה סגרה פוזיציה ממונפת. הסכום מציין את שווי הפוזיציה, וההפסד עשוי להיות שונה."],
  rates:["ריבית","ציפיות לגבי עלויות המימון עשויות להשפיע על מטבעות, מניות וקריפטו."],
  economy:["כלכלה","נתונים חדשים עשויים לשנות ציפיות לצמיחה ולהחלטת הריבית הבאה."],
  politics:["מדיניות","שינויי מדיניות עשויים להשפיע על עלויות סחר, אנרגיה וביקוש לנכסים בטוחים."],
  regulation:["רגולציה","כללים חדשים או החלטות אכיפה עשויים לשנות את הגישה לשירותים פיננסיים."],
  security:["אבטחה","תקלה עלולה להקשות על גישה לכספים או על מסחר."],
};

export function marketLabel(item: BriefItem, language: Language) {
  if (item.symbol) return item.symbol;
  const n = language === "he" ? 2 : language === "ar" ? 1 : 0;
  if (item.topic === "rates" || item.topic === "economy")
    return ["FX · Equities · Bonds", "العملات · الأسهم · السندات", "מט״ח · מניות · אג״ח"][n];
  if (item.topic === "politics" || item.topic === "world")
    return ["Global markets", "الأسواق العالمية", "שווקים עולמיים"][n];
  if (item.topic === "crypto" || /^(Coinbase|Kraken)/.test(item.source)) return ["Crypto","عملات رقمية","קריפטו"][n];
  return ["Multiple markets", "أسواق متعددة", "מספר שווקים"][n];
}

export function pegHeadline(item: BriefItem, language: Language) {
  const {symbol,value} = item;
  if (item.topic !== "peg" || item.source !== "Kraken" || (symbol !== "USDT" && symbol !== "USDC")) return item.title;
  if (item.pegRecovered) {
    if (language === "he") return `המחיר של ${symbol} ב־Kraken חזר לטווח של 0.1% מדולר אחד`;
    if (language === "ar") return `عاد سعر ${symbol} على كراكن إلى نطاق 0.1% من دولار واحد`;
    return `${symbol} returned to within 0.1% of one dollar on Kraken`;
  }
  if (value == null || !Number.isFinite(value) || value === 0) return item.title;
  const amount = Math.abs(value) + "%";
  if (language === "he") return `המחיר של ${symbol} ב־Kraken ${value > 0 ? "גבוה" : "נמוך"} ב־${amount} מדולר אחד`;
  if (language === "ar") return `سعر ${symbol} على كراكن ${value > 0 ? "أعلى" : "أقل"} من دولار واحد بنسبة ${amount}`;
  return `${symbol} traded ${amount} ${value > 0 ? "above" : "below"} one dollar on Kraken`;
}

export function hebrewHeadline(item: BriefItem) {
  if (item.topic === "peg") return pegHeadline(item,"he");
  const {symbol,value,seconds} = item;
  if (value == null || !symbol) return item.title;
  if (item.topic === "volume") return `מחזור המסחר בדקה אחת ב־${symbol} הגיע לפי ${value} מהממוצע האחרון`;
  if (item.topic === "price") return `${symbol} ${value>0?"עלה":"ירד"} ב־${Math.abs(value)}% בתוך ${seconds} שניות`;
  if (item.topic === "liquidation") return `בורסת Bybit סגרה פוזיציית ${item.side==="long"?"לונג":"שורט"} ב־${symbol} בשווי של כ־${value.toLocaleString("en-US")} USDT`;
  return item.title;
}

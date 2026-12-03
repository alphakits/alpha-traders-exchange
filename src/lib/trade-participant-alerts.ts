// Fixed copy for participant notices. Lock screens use only these public strings.
export const tradeParticipantAlerts = {
  "New trade request": {
    title: { en: "New trade request 🤝", ar: "طلب صفقة جديد 🤝" },
    prompt: {
      en: "You received a trade request. Open the Trade Room to review it.",
      ar: "وصلك طلب صفقة. افتح غرفة الصفقة للاطلاع عليه.",
    },
  },
  "New price offer": {
    title: { en: "A price offer for your listing 🤝", ar: "عرض سعر جديد لإعلانك 🤝" },
    prompt: {
      en: "A buyer made an offer. You can review it in the Trade Room.",
      ar: "قدّم مشترٍ عرض سعر. يمكنك الاطلاع عليه في غرفة الصفقة.",
    },
  },
  "New Trade Room message": {
    title: { en: "New Trade Room message 💬", ar: "رسالة جديدة في غرفة الصفقة 💬" },
    prompt: {
      en: "There’s a message for you in the Trade Room. Open the chat to read it.",
      ar: "وصلتك رسالة في غرفة الصفقة. افتح المحادثة لقراءتها.",
    },
  },
  "Trade proposal — your response needed": {
    title: { en: "New terms to review 🤝", ar: "شروط جديدة للاطلاع عليها 🤝" },
    prompt: {
      en: "Your seller proposed new terms. Open the Trade Room to respond.",
      ar: "اقترح البائع شروطًا جديدة. افتح غرفة الصفقة للرد.",
    },
  },
  "Counter-offer accepted": {
    title: { en: "Your counteroffer was accepted 🤝", ar: "وافق المشتري على عرضك المقابل 🤝" },
    prompt: {
      en: "The buyer accepted your counteroffer. You can continue in the Trade Room.",
      ar: "وافق المشتري على عرضك المقابل. يمكنك المتابعة في غرفة الصفقة.",
    },
  },
  "Trade proposal updated": {
    title: { en: "Your trade terms were updated", ar: "تحديث على شروط صفقتك" },
    prompt: {
      en: "Open the Trade Room to see the response and the current terms.",
      ar: "افتح غرفة الصفقة للاطلاع على الرد والشروط الحالية.",
    },
  },
} as const;

const alertsByTitle = new Map(
  Object.entries(tradeParticipantAlerts).map(([title, copy]) => [title.toLowerCase(), copy] as const),
);

export function participantPushAlert(title: string, locale: "en" | "ar") {
  const copy = alertsByTitle.get(title.trim().toLowerCase());
  if (copy) return { title: copy.title[locale], body: copy.prompt[locale] };
}

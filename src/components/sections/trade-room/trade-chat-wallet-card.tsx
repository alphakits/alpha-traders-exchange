import { useState } from "react";
import { useTradeRoomLocale } from "./trade-room-locale";
import { Check, Copy } from "lucide-react";
import { isTradeWalletMessage, chatWalletNetwork } from "@alpha-traders/contracts";
import type { SupportedNetwork } from "@/types/alpha-exchange";

export function readChatWallet(message: string, settlement: SupportedNetwork) {
  const text = message.trim();
  const network = chatWalletNetwork(text, settlement, true);
  if (!text.toUpperCase().startsWith(network + ":") || !isTradeWalletMessage(text, network)) return null;
  return { network, address: text.slice(network.length + 1).trim() };
}

export function TradeChatWalletCard({ wallet, settlement, isAr, messageId }: {
  wallet: { network: SupportedNetwork; address: string };
  settlement: SupportedNetwork;
  isAr: boolean;
  messageId: string;
}) {
  const isHe = useTradeRoomLocale(isAr ? "ar" : "en") === "he";
  const [copyState, setCopyState] = useState<"idle" | "copied" | "failed">("idle");
  async function copyAddress() {
    try {
      await navigator.clipboard.writeText(wallet.address);
      setCopyState("copied");
    } catch {
      setCopyState("failed");
    }
  }

  return <section data-trade-message-id={messageId} className="mt-1 space-y-2 rounded-xl border border-emerald-400/25 bg-emerald-900/10 p-3">
    <p className="flex flex-wrap items-center gap-2 font-semibold"><span aria-hidden="true">👛</span>
      {isHe ? "כתובת ארנק ששותפה" : isAr ? "عنوان محفظة مشترك" : "Shared wallet address"}
      <bdi dir="ltr" className="rounded-full bg-emerald-400/10 px-2 py-0.5 text-xs text-emerald-200">{wallet.network}</bdi>
    </p>
    <p dir="ltr" className="select-all break-all text-start font-mono text-sm text-white">{wallet.address}</p>
    <p className="text-xs leading-relaxed text-gray-300">{isHe ? `רשת העסקה היא ${settlement}. שיתוף כתובת בצ׳אט אינו משנה את פרטי הקבלה השמורים בעסקה.` : isAr
      ? `شبكة الصفقة المسجّلة هي ${settlement}. عنوان الدردشة لا يغيّر بيانات الاستلام المسجّلة.`
      : `This trade uses ${settlement}. Sharing an address in chat does not update its saved receiving details.`}</p>
    <button type="button" className="inline-flex min-h-11 items-center gap-2 text-sm text-emerald-200" onClick={() => void copyAddress()}>
      {copyState === "copied" ? <Check size={16} aria-hidden="true" /> : <Copy size={16} aria-hidden="true" />}
      <span aria-live="polite">{copyState === "copied" ? (isHe ? "הועתק" : isAr ? "تم النسخ" : "Copied") : (isHe ? "העתקת הכתובת" : isAr ? "نسخ العنوان" : "Copy address")}</span>
    </button>
    {copyState === "failed" && <p role="status" className="text-xs text-amber-200">{isHe ? "לחצו לחיצה ארוכה על הכתובת כדי להעתיק אותה." : isAr ? "اضغط مطوّلًا على العنوان لنسخه." : "Press and hold the address to copy it."}</p>}
  </section>;
}

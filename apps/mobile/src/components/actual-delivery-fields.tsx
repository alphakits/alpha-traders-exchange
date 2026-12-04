import { useState } from "react";
import { useRouter } from "expo-router";
import { Text, View } from "react-native";
import { actualDeliveryPreview, canonicalizeTradeAmount, deliveryCopy, type MobileTradeSummary } from "@alpha-traders/contracts";
import { MoneyInput } from "./money-input";
import { GoldButton } from "./gold-button";

export function ActualDeliveryFields({ trade, locale, canReport, disabled, completing, label, onComplete, onAction }: {
  trade: MobileTradeSummary; locale: string; canReport: boolean; disabled: boolean; completing: boolean; label: string;
  onComplete: (amount: string) => void; onAction: (action: string, value: string, cash: string) => void;
}) {
  const router = useRouter();
  const [entry, setEntry] = useState(trade.usdtAmount);
  const [cash, setCash] = useState("");
  const copy = deliveryCopy(locale);
  const proposal = trade.termsProposal?.partialDelivery && trade.termsProposal.status === "pending" ? trade.termsProposal : undefined;
  const actual = actualDeliveryPreview(trade, proposal?.usdtAmount ?? entry);
  const expectedCash = proposal?.fiatAmount ?? actual.breakdown?.fiatAmount;
  const cashMatches = Boolean(expectedCash && canonicalizeTradeAmount(cash) === canonicalizeTradeAmount(expectedCash));
  const seller = trade.side === "seller";
  const reportable = canReport && actual.partial;
  const color = "#F5F5F5";
  return <View style={{ gap: 8 }}>
    {proposal ? <Text style={{ color }}>{seller ? copy.pending : copy.review} · {proposal.usdtAmount} USDT · {trade.currency} {proposal.fiatAmount}</Text>
      : <><Text style={{ color }}>{copy.amount}</Text>
        <MoneyInput accessibilityLabel={copy.amount} keyboardType="decimal-pad" maxLength={24} editable={!disabled} value={entry}
          onChangeText={value => { setEntry(value); setCash(""); }} />
      </>}
    {actual.breakdown && <Text style={{ color }}>{copy.total} · {trade.currency} {actual.breakdown.fiatAmount}{"\n"}
      {copy.buyerFee} · {actual.breakdown.buyerFeeUsdt} USDT{seller ? `\n${copy.sellerFee} · ${actual.breakdown.sellerFeeUsdt} USDT` : ""}</Text>}
    {((proposal && !seller) || (!proposal && reportable)) && <>
      <Text style={{ color }}>{seller ? copy.cash : copy.paid} ({trade.currency})</Text>
      <MoneyInput accessibilityLabel={seller ? copy.cash : copy.paid} keyboardType="decimal-pad" maxLength={24} editable={!disabled} value={cash} onChangeText={setCash} />
    </>}
    {proposal ? <>
      {seller ? <GoldButton variant="outline" disabled={disabled} onPress={() => onAction("withdraw_terms", "", "")}>{copy.withdraw}</GoldButton> : <>
        <GoldButton disabled={disabled || !cashMatches} onPress={() => onAction("confirm_partial_delivery", proposal.usdtAmount, cash)}>{copy.accept}</GoldButton>
        <GoldButton variant="outline" disabled={disabled} onPress={() => onAction("decline_terms", "", "")}>{copy.decline}</GoldButton>
      </>}
    </> : actual.matches ? <GoldButton loading={completing} disabled={disabled} onPress={() => onComplete(actual.amount!)}>✅ {label}</GoldButton> : <>
      {reportable && <GoldButton disabled={disabled || !cashMatches} onPress={() => onAction("report_partial_delivery", actual.amount!, cash)}>{copy.report}</GoldButton>}
      {(actual.amount && (!reportable || (cash && !cashMatches))) ? <Text accessibilityRole="link" onPress={() => router.push("/support")} style={{ color: "#A9D8F3", textDecorationLine: "underline" }}>{copy.support}</Text> : null}
      <GoldButton variant="outline" disabled={disabled} onPress={() => { setEntry(trade.usdtAmount); setCash(""); }}>{copy.useAgreed}</GoldButton>
    </>}
  </View>;
}

// Fixed-point inputs for the public examples only. This module has no effect on
// orders, exchange rounding, fees or settlement.
const SCALE = BigInt(1_000_000);
// millionths USDT × millionths ILS/USDT = trillionths ILS, 10^10 per agora.
const PER_AGORA = BigInt(10_000_000_000);

export function parseQuoteNumber(value: string, unit: "usdt" | "rate" | "cost" | "ils") {
  const normalized = value.trim().replace(/[٠-٩۰-۹]/g, digit => String(digit.charCodeAt(0) & 15)).replace("٫", ".");
  // Reject ambiguous grouping so a pasted “1,000” cannot silently become 1.
  if (!/^\d{1,12}(?:\.\d{0,6})?$/.test(normalized)) return null;
  const [whole, fraction = ""] = normalized.split(".");
  const places = unit === "cost" || unit === "ils" ? 2 : 6;
  if (fraction.length > places) return null;
  const units = BigInt(whole + fraction.padEnd(places, "0"));
  return unit === "cost" || units > 0 ? units : null;
}

export function estimateQuote(side: "buy" | "sell", input: "usdt" | "ils", amount: bigint, rate: bigint, cost: bigint) {
  if (input === "usdt") {
    const gross = (amount * rate + PER_AGORA / BigInt(2)) / PER_AGORA;
    return side === "buy" ? gross + cost : gross - cost;
  }
  // Estimate against the exact quote before cash rounding. Never exceed a
  // buyer's budget or undershoot a seller's target by rounding the USDT amount.
  if (side === "buy") {
    return amount > cost ? (amount - cost) * PER_AGORA / rate : BigInt(0);
  }
  return ((amount + cost) * PER_AGORA + rate - BigInt(1)) / rate;
}

export function formatUsdt(millionths: bigint) {
  const whole = (millionths / SCALE).toLocaleString("en-US");
  const decimals = String(millionths % SCALE).padStart(6, "0").replace(/0+$/, "");
  return (decimals ? `${whole}.${decimals}` : whole) + " USDT";
}

import type { AuditLogEntry } from "@/types/alpha-exchange";

export const COMPLETED_TRADE_CORRECTION_AUDIT_KIND = "completed_trade_correction_v1";

export function isCompletedTradeCorrectionAudit(entry: Pick<AuditLogEntry, "action" | "newValue">) {
  const value = entry.newValue;
  return entry.action === "admin_override" && typeof value === "object" && value !== null
    && "kind" in value && value.kind === COMPLETED_TRADE_CORRECTION_AUDIT_KIND;
}

export class StaleListingCorrectionError extends Error {
  constructor() {
    super("A completed trade was corrected while preparing the listing. Please try again with the updated balance.");
  }
}

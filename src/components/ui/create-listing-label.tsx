import type { ReactNode } from "react";
import { Plus } from "lucide-react";
import { currencyText } from "@/components/ui/currency-text";

/** Shared presentation only. The caller retains its access gate and action. */
export function CreateListingLabel({ children }: { children: ReactNode }) {
  return (
    <>
      <span className="seller-cta-content">
        <span className="seller-cta-icon" aria-hidden="true"><Plus /></span>
        <span className="seller-cta-label">{currencyText(children)}</span>
      </span>
      <span className="seller-cta-shine" aria-hidden="true" />
    </>
  );
}

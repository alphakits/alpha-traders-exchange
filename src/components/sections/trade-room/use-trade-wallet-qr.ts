"use client";

import { useEffect, useState } from "react";

export function useTradeWalletQr(address: string | null | undefined) {
  const [qr, setQr] = useState<{ address: string; url: string } | null>(null);
  useEffect(() => {
    let cancelled = false;
    setQr(null);
    if (!address) return;
    void import("qrcode")
      .then(QRCode => QRCode.toDataURL(address, {
        width: 176, margin: 1,
        color: { dark: "#000000", light: "#ffffff" },
      }))
      .then(url => { if (!cancelled) setQr({ address, url }); })
      .catch(() => {
        // The visible address and Copy Address action remain usable when the
        // optional QR module or encoding is unavailable.
        if (!cancelled) setQr(null);
      });
    return () => { cancelled = true; };
  }, [address]);

  // Never display a QR for a previous wallet, including the render before the
  // effect runs or when an older asynchronous encoding finishes late.
  return qr && qr.address === address ? qr.url : null;
}

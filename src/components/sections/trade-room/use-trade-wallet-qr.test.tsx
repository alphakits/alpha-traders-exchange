import { act, cleanup, renderHook, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
const encoding = vi.hoisted(() => ({ toDataURL: vi.fn() }));
vi.mock("qrcode", () => encoding);
import { useTradeWalletQr } from "./use-trade-wallet-qr";

beforeEach(() => { encoding.toDataURL.mockReset(); });
afterEach(cleanup);

it.each([undefined, null, ""])("renders without a disclosed wallet: %s", address => {
  const { result } = renderHook(() => useTradeWalletQr(address));
  expect(result.current).toBeNull();
  expect(encoding.toDataURL).not.toHaveBeenCalled();
});

it("tolerates an optional QR encoding failure", async () => {
  encoding.toDataURL.mockRejectedValue(new Error("Encoding unavailable"));
  const { result } = renderHook(() => useTradeWalletQr("wallet-a"));
  await waitFor(() => expect(encoding.toDataURL).toHaveBeenCalledOnce());
  await act(async () => { await Promise.resolve(); });
  expect(result.current).toBeNull();
});

it("never shows an old wallet QR during a wallet change or a late encoding result", async () => {
  let resolveOld!: (url: string) => void;
  encoding.toDataURL.mockImplementation((address: string) => address === "wallet-a"
    ? new Promise<string>(resolve => { resolveOld = resolve; })
    : Promise.resolve("data:new-wallet"));
  const { result, rerender } = renderHook(({ address }) => useTradeWalletQr(address), { initialProps: { address: "wallet-a" } });
  await waitFor(() => expect(encoding.toDataURL).toHaveBeenCalledOnce());
  rerender({ address: "wallet-b" });
  expect(result.current).toBeNull();
  await waitFor(() => expect(result.current).toBe("data:new-wallet"));
  await act(async () => resolveOld("data:old-wallet"));
  expect(result.current).toBe("data:new-wallet");
  rerender({ address: "" });
  expect(result.current).toBeNull();
});

it("hides a previously rendered wallet QR as soon as the address changes", async () => {
  encoding.toDataURL.mockResolvedValueOnce("data:first-wallet").mockReturnValue(new Promise(() => {}));
  const { result, rerender } = renderHook(({ address }) => useTradeWalletQr(address), { initialProps: { address: "wallet-a" } });
  await waitFor(() => expect(result.current).toBe("data:first-wallet"));
  rerender({ address: "wallet-b" });
  expect(result.current).toBeNull();
});

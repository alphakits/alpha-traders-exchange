import { expect, type Page } from "@playwright/test";

export const manualPaymentReason = "Received via Binance internal transfer 410678442518.";

export async function confirmMobileCommissionPayment(page: Page, commissionId: string) {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(`/en/admin/alpha-exchange?section=commissions&commission=${encodeURIComponent(commissionId)}`);
  const card = page.getByTestId(`commission-card-${commissionId}`);
  await expect(card).toBeVisible();
  await expect(card.getByText("QA Seller")).toBeVisible();
  await expect(card.getByText("4.180001 USDT")).toBeVisible();
  const markPaid = card.getByRole("button", { name: "Mark Paid", exact: true });
  await expect(markPaid).toBeVisible();
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(overflow, "Admin commissions must fit the iPhone viewport").toBeLessThanOrEqual(1);
  await markPaid.click();
  const dialog = page.getByRole("dialog", { name: "Confirm commission payment" });
  await expect(dialog.getByText("QA Seller")).toBeVisible();
  await dialog.getByLabel("Payment reference or reason").fill(manualPaymentReason);
  const path = `/api/alpha-exchange/admin/commissions/${commissionId}`;
  const [response] = await Promise.all([
    page.waitForResponse(item => new URL(item.url()).pathname === path && item.request().method() === "PATCH"),
    dialog.getByRole("button", { name: "Confirm & Mark Paid" }).click(),
  ]);
  return { card, dialog, path, response };
}

// @vitest-environment node
import { afterEach, expect, it, vi } from "vitest";
const pool = vi.hoisted(() => vi.fn(() => { throw new Error("This policy check must not touch storage."); }));
vi.mock("@/lib/postgres-runtime", () => ({ getRuntimePostgresPool: pool }));
import { isWhatsAppChannelAvailable, scheduleWhatsAppNotificationDelivery } from "@/lib/whatsapp-notifications";
import { getWhatsAppCloudReadiness } from "@/lib/whatsapp-platform";
import type { AlphaExchangeNotification } from "@/types/alpha-exchange";

afterEach(() => { vi.unstubAllEnvs(); vi.restoreAllMocks(); pool.mockClear(); });

it("keeps trade consent unavailable even when the UI and approval flags are enabled", () => {
  vi.stubEnv("ALPHA_EXCHANGE_WHATSAPP_CONSENT_UI_ENABLED", "true");
  vi.stubEnv("ALPHA_EXCHANGE_WHATSAPP_SEND_ENABLED", "true");
  vi.stubEnv("ALPHA_EXCHANGE_WHATSAPP_POLICY_APPROVED", "true");
  vi.stubEnv("ALPHA_EXCHANGE_WHATSAPP_POLICY_APPROVAL_REFERENCE", "local-test-only");
  const fetcher = vi.spyOn(globalThis, "fetch").mockRejectedValue(new Error("Unexpected transport"));
  expect(getWhatsAppCloudReadiness().state).toBe("blocked_by_policy");
  expect(isWhatsAppChannelAvailable()).toBe(false);
  expect(scheduleWhatsAppNotificationDelivery({ id: "notice", userId: "user" } as AlphaExchangeNotification)).toBe(false);
  expect(pool).not.toHaveBeenCalled();
  expect(fetcher).not.toHaveBeenCalled();
});

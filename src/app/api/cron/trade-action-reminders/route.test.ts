// @vitest-environment node

import { readFileSync } from "node:fs";
import { join } from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const mocks = vi.hoisted(() => ({
  runAlphaExchangeMaintenance: vi.fn(),
  runTradeActionReminders: vi.fn(),
  runOwnerFollowUpAlerts: vi.fn(),
}));

vi.mock("@/lib/alpha-exchange-store", () => ({
  runAlphaExchangeMaintenance: mocks.runAlphaExchangeMaintenance,
  runTradeActionReminders: mocks.runTradeActionReminders,
  runOwnerFollowUpAlerts: mocks.runOwnerFollowUpAlerts,
}));

import { GET } from "@/app/api/cron/trade-action-reminders/route";

const SECRET = "test-cron-secret-that-is-at-least-32-characters";

function request(authorization?: string) {
  return new NextRequest("https://www.alphatraders.co.il/api/cron/trade-action-reminders", {
    headers: authorization ? { authorization } : undefined,
  });
}

describe("hourly trade action reminder cron", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.unstubAllEnvs();
    mocks.runAlphaExchangeMaintenance.mockResolvedValue({ changed: false });
    mocks.runOwnerFollowUpAlerts.mockResolvedValue({ created: 1, archived: 2 });
    mocks.runTradeActionReminders.mockResolvedValue({
      activeTradesChecked: 2,
      notificationsCreated: 1,
      emailsSent: 1,
      emailFailures: 0,
    });
  });

  it("fails closed when the server secret is absent or too short", async () => {
    vi.stubEnv("CRON_SECRET", "short");

    const response = await GET(request("Bearer short"));

    expect(response.status).toBe(503);
    expect(mocks.runTradeActionReminders).not.toHaveBeenCalled();
    expect(mocks.runOwnerFollowUpAlerts).not.toHaveBeenCalled();
  });

  it("rejects a request with the wrong bearer secret", async () => {
    vi.stubEnv("CRON_SECRET", SECRET);

    const response = await GET(request("Bearer wrong-secret"));

    expect(response.status).toBe(401);
    expect(mocks.runTradeActionReminders).not.toHaveBeenCalled();
    expect(mocks.runOwnerFollowUpAlerts).not.toHaveBeenCalled();
  });

  it("runs the sweep for Vercel's authenticated request without caching", async () => {
    vi.stubEnv("CRON_SECRET", SECRET);

    const response = await GET(request(`Bearer ${SECRET}`));
    const body = await response.json();

    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(body).toEqual({
      ok: true,
      ownerFollowUp: { created: 1, archived: 2 },
      maintenanceChanged: false,
      activeTradesChecked: 2,
      notificationsCreated: 1,
      emailsSent: 1,
      emailFailures: 0,
    });
    expect(mocks.runAlphaExchangeMaintenance).toHaveBeenCalledTimes(1);
    expect(mocks.runTradeActionReminders).toHaveBeenCalledTimes(1);
    expect(mocks.runOwnerFollowUpAlerts).toHaveBeenCalledTimes(1);
  });

  it.each(["maintenance", "reminders", "owner"])("keeps owner failure detection active when %s fails and never reports success", async stage => {
    vi.stubEnv("CRON_SECRET", SECRET);
    const operation = stage === "maintenance" ? mocks.runAlphaExchangeMaintenance
      : stage === "reminders" ? mocks.runTradeActionReminders : mocks.runOwnerFollowUpAlerts;
    operation.mockRejectedValueOnce(new Error("Controlled dependency failure"));
    const response = await GET(request(`Bearer ${SECRET}`));
    expect(response.status).toBe(500);
    expect((await response.json()).ok).not.toBe(true);
    expect(mocks.runOwnerFollowUpAlerts).toHaveBeenCalledTimes(1);
  });

  it("runs from Dublin and staggers five-minute cron checks", () => {
    const config = JSON.parse(readFileSync(join(process.cwd(), "vercel.json"), "utf8"));

    expect(config.fluid).toBe(true);
    expect(config.regions).toEqual(["dub1"]);
    expect(config.crons).toEqual(expect.arrayContaining([
      {
        path: "/api/cron/trade-action-reminders",
        schedule: "1-59/5 * * * *",
      },
      {
        path: "/api/cron/commission-payment-verification",
        schedule: "* * * * *",
      },
      {
        path: "/api/cron/whatsapp-delivery",
        schedule: "3-59/5 * * * *",
      },
    ]));
  });
});

import { timingSafeEqual } from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import { runAlphaExchangeMaintenance, runTradeActionReminders, runOwnerFollowUpAlerts } from "@/lib/alpha-exchange-store";
import { logEvent } from "@/lib/structured-logging";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
export const maxDuration = 60;

function authorizedCronRequest(request: NextRequest, secret: string) {
  const expected = Buffer.from(`Bearer ${secret}`, "utf8");
  const provided = Buffer.from(request.headers.get("authorization") ?? "", "utf8");
  return expected.length === provided.length && timingSafeEqual(expected, provided);
}

export async function GET(request: NextRequest) {
  const secret = process.env.CRON_SECRET?.trim() ?? "";
  if (secret.length < 32) {
    logEvent("error", {
      event: "trade_action_reminder_cron",
      outcome: "failed",
      reason: "cron_secret_not_configured",
    });
    return NextResponse.json(
      { error: "Trade reminder scheduler is not configured." },
      { status: 503, headers: { "Cache-Control": "no-store" } },
    );
  }
  if (!authorizedCronRequest(request, secret)) {
    return NextResponse.json(
      { error: "Unauthorized." },
      { status: 401, headers: { "Cache-Control": "no-store" } },
    );
  }

  let ownerFollowUpAttempted = false;
  try {
    const maintenance = await runAlphaExchangeMaintenance();
    const result = await runTradeActionReminders();
    ownerFollowUpAttempted = true;
    const ownerFollowUp = await runOwnerFollowUpAlerts();
    logEvent("info", {
      event: "trade_action_reminder_cron",
      outcome: "success",
      metadata: { maintenanceChanged: maintenance.changed, ...result, ownerFollowUp },
    });
    return NextResponse.json(
      { ok: true, maintenanceChanged: maintenance.changed, ...result, ownerFollowUp },
      { headers: { "Cache-Control": "no-store" } },
    );
  } catch (error) {
    // A broken recovery task must not suppress the alert about its pending
    // work. Preserve the failing HTTP result even when alert delivery succeeds.
    if (!ownerFollowUpAttempted) {
      try { await runOwnerFollowUpAlerts(); }
      catch (alertError) {
        logEvent("error", { event: "trade_action_reminder_cron", outcome: "failed",
          reason: "failure_alert_sweep_failed", metadata: { errorType: alertError instanceof Error ? alertError.name : typeof alertError } });
      }
    }
    logEvent("error", {
      event: "trade_action_reminder_cron",
      outcome: "failed",
      reason: "reminder_sweep_failed",
      metadata: { errorType: error instanceof Error ? error.name : typeof error },
    });
    return NextResponse.json(
      { error: "Trade reminder sweep failed." },
      { status: 500, headers: { "Cache-Control": "no-store" } },
    );
  }
}

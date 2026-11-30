import { describe, expect, it } from "vitest";
import {
  COUNTDOWN_HIDE_THRESHOLD_MS,
  COUNTDOWN_URGENT_THRESHOLD_MS,
  deriveListingCountdown,
  deriveSellerPresence,
} from "@/lib/seller-presence";

// Use an explicit instant so these calendar-boundary tests do not depend on
// the machine running Vitest (CI workers can be in any timezone).
const NOW = new Date("2026-02-15T10:00:00.000Z").getTime();
const iso = (msFromNow: number) => new Date(NOW + msFromNow).toISOString();

describe("deriveSellerPresence", () => {
  it("requires a recent server heartbeat and genuine activity", () => {
    expect(deriveSellerPresence({ onlineStatus: "online", lastSeenAt: iso(-10_000), lastActiveAt: iso(-60_000) }, NOW).online).toBe(true);
    expect(deriveSellerPresence({ onlineStatus: "online", lastActiveAt: iso(-120_000) }, NOW).online).toBe(false);
    expect(deriveSellerPresence({ onlineStatus: "online", lastSeenAt: iso(0), lastActiveAt: iso(-300_000) }, NOW).online).toBe(false);
  });
  it.each([undefined, null, "invalid", iso(60_000)])("never fabricates activity from %s", lastActiveAt => {
    const presence = deriveSellerPresence({ onlineStatus: "online", lastActiveAt }, NOW);
    expect(presence.online).toBe(false);
    expect(presence.label).toBe("Offline");
    expect(presence.compactLabel).toBe("Offline");
    expect(presence.compactLabelAr).toBe("غير متصل");
    expect(presence.minutesSinceActive).toBeNull();
  });
  it("shows Offline without inventing a last-active time before the first activity", () => {
    const presence = deriveSellerPresence({ onlineStatus: "offline", lastActiveAt: null, lastSeenAt: null }, NOW);
    expect(presence.label).toBe("Offline");
    expect(presence.labelAr).toBe("غير متصل");
    expect(presence.minutesSinceActive).toBeNull();
    expect(presence.compactLabel).toBe("Offline");
  });
  it("honors Offline even when a recent activity timestamp is present", () => {
    const presence = deriveSellerPresence({ onlineStatus: "offline", lastActiveAt: iso(0), lastSeenAt: iso(0) }, NOW);
    expect(presence.online).toBe(false);
    expect(presence.compactLabel).toBe("Offline");
  });
  it("shows real elapsed activity while offline", () => {
    expect(deriveSellerPresence({ onlineStatus: "offline", lastActiveAt: iso(-25 * 60_000) }, NOW).label).toBe("Offline · Active 25 min ago");
    expect(deriveSellerPresence({ onlineStatus: "offline", lastActiveAt: iso(-47 * 86_400_000) }, NOW).label).toBe("Offline · Active 47d ago");
  });
  it("does not reveal hidden timestamps or presence", () => {
    const presence = deriveSellerPresence({ onlineStatus: "online", lastActiveAt: iso(0), presenceHidden: true }, NOW);
    expect(presence.online).toBe(false);
    expect(presence.minutesSinceActive).toBeNull();
    expect(presence.label).toBe("Activity hidden");
    expect(presence.compactLabel).toBe("Activity hidden");
  });
});

describe("deriveListingCountdown", () => {
  it("hides the countdown when more than 12h remain", () => {
    const countdown = deriveListingCountdown(iso(COUNTDOWN_HIDE_THRESHOLD_MS + 60 * 60 * 1000), NOW);
    expect(countdown.tier).toBe("hidden");
    expect(countdown.visible).toBe(false);
  });

  it("shows a neutral countdown between 4h and 12h", () => {
    const countdown = deriveListingCountdown(iso(8 * 60 * 60 * 1000), NOW);
    expect(countdown.tier).toBe("neutral");
    expect(countdown.visible).toBe(true);
    expect(countdown.label).toBe("8h left");
    expect(countdown.labelAr).toBe("متبقٍ 8س");
  });

  it("uses a compact hour and minute label in both languages under 4h", () => {
    const countdown = deriveListingCountdown(iso(3 * 60 * 60 * 1000 + 45 * 60 * 1000), NOW);
    expect(countdown.tier).toBe("urgent");
    expect(countdown.visible).toBe(true);
    expect(countdown.label).toBe("3h 45m left");
    expect(countdown.labelAr).toBe("متبقٍ 3س 45د");
  });

  it("treats exactly 4h as urgent", () => {
    const countdown = deriveListingCountdown(iso(COUNTDOWN_URGENT_THRESHOLD_MS), NOW);
    expect(countdown.tier).toBe("urgent");
  });

  it("marks past-expiry listings expired and not visible (lifecycle owns it)", () => {
    const countdown = deriveListingCountdown(iso(-60 * 1000), NOW);
    expect(countdown.tier).toBe("expired");
    expect(countdown.visible).toBe(false);
  });

  it("hides the countdown when expiresAt is missing", () => {
    const countdown = deriveListingCountdown(undefined, NOW);
    expect(countdown.tier).toBe("hidden");
    expect(countdown.visible).toBe(false);
  });

  it("formats sub-hour remaining without an hours segment", () => {
    const countdown = deriveListingCountdown(iso(40 * 60 * 1000), NOW);
    expect(countdown.remaining).toBe("40m");
    expect(countdown.label).toBe("40m left");
  });

  it("keeps a positive label through the final second and hides it at expiry", () => {
    expect(deriveListingCountdown(iso(1000), NOW).label).toBe("1m left");
    expect(deriveListingCountdown(iso(1000), NOW).labelAr).toBe("متبقٍ 1د");
    expect(deriveListingCountdown(iso(0), NOW).visible).toBe(false);
  });
});

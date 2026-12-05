import { describe, expect, it } from "vitest";
import { ftmo } from "./ftmo";
import { fundingpips } from "./fundingpips";
import { calculatePayout, type PayoutInputs } from "./calculator";

const input: PayoutInputs = {
  profit: 3000, cycleProfit: 0, bestDay: 0, days: 0, elapsedDays: 0,
  payoutNumber: 1, requested: 1000, fee: 0, dashboardAvailable: 3000, dllPromotion: false,
};

describe("FTMO and FundingPips programme-specific terms", () => {
  it("keeps the FTMO Growth account's originating evaluation date when selecting its size", () => {
    const current = ftmo.programs.find(p => p.id === "futures-growth")!;
    const older = ftmo.programs.find(p => p.id === "futures-growth-legacy")!;
    expect(current.tiers.map(t => [t.maxLoss, t.dailyProfit])).toEqual([[2000, 150], [3000, 300], [4500, 450]]);
    expect(older.tiers.map(t => [t.maxLoss, t.dailyProfit])).toEqual([[2000, 150], [3500, 250], [5000, 300]]);
  });

  it("keeps a CFD Instant purchase distinct from an evaluation and from Futures billing", () => {
    const instant = ftmo.programs.find(p => p.id === "instant")!;
    expect(instant.priceCurrency).toBe("EUR");
    expect(instant.tiers.map(t => t.size)).toEqual([5000, 10000, 25000, 50000, 100000]);
    expect(instant.tiers.every(t => !t.targets.length)).toBe(true);
    expect(ftmo.programs.find(p => p.id === "futures-pro")!.pricePeriod).toBe("monthly");
  });

  it("uses the purchased daily-loss option for the same FundingPips account size", () => {
    const lossOn50k = (id: string) => fundingpips.programs.find(p => p.id === id)?.tiers.find(t => t.size === 50000)?.dailyLoss;
    expect([lossOn50k("two-step"), lossOn50k("two-step-3-dll")]).toEqual([2500, 1500]);
    expect([lossOn50k("one-step-flex"), lossOn50k("one-step-flex-2-dll")]).toEqual([1500, 1000]);
  });

  it("preserves the older 2 Step Flex phase-two target and purchased base split", () => {
    const current = fundingpips.programs.find(p => p.id === "two-step-flex")!;
    const older = fundingpips.programs.find(p => p.id === "two-step-flex-legacy")!;
    expect(current.tiers.find(t => t.size === 50000)?.targets).toEqual([5000, 4000]);
    expect(older.tiers.find(t => t.size === 50000)?.targets).toEqual([5000, 3000]);
    expect([current.payout.share, older.payout.share]).toEqual([80, 85]);
  });

  it("caps Labs requests at $1,000 gross and uses the distinct 85% Labs split", () => {
    const labs = fundingpips.programs.find(p => p.id === "one-step-labs")!;
    const accepted = calculatePayout(labs, labs.tiers[0], input);
    expect(accepted.withinNumbers).toBe(true);
    expect(accepted.net).toBe(850);
    expect(calculatePayout(labs, labs.tiers[0], { ...input, requested: 1000.01 }).withinNumbers).toBe(false);
    expect(calculatePayout(labs, labs.tiers[0], { ...input, requested: 999.99 }).withinNumbers).toBe(false);
  });
});

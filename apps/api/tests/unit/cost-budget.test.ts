import { describe, expect, it } from "vitest";
import {
  costBudgetPercentUsed,
  isCostBudgetWarning,
  resolveDailyCostBudgetMicros,
  shouldWarnCostBudgetCrossing,
  usdToMicros,
} from "../../src/modules/ai/cost-budget.js";

describe("usdToMicros", () => {
  it("converts USD to whole micro-USD", () => {
    expect(usdToMicros(1)).toBe(1_000_000);
    expect(usdToMicros(0.5)).toBe(500_000);
    expect(usdToMicros(2.345)).toBe(2_345_000);
  });

  it("rounds sub-micro amounts up to one micro and never returns negatives", () => {
    expect(usdToMicros(0.0000001)).toBe(1);
    expect(usdToMicros(0)).toBe(0);
    expect(usdToMicros(-5)).toBe(0);
    expect(usdToMicros(Number.NaN)).toBe(0);
  });
});

describe("resolveDailyCostBudgetMicros", () => {
  it("returns null when neither platform nor plan budget is set", () => {
    expect(resolveDailyCostBudgetMicros(0, 0)).toBeNull();
    expect(resolveDailyCostBudgetMicros(0, -1)).toBeNull();
  });

  it("uses the platform ceiling alone when the plan has no cap", () => {
    expect(resolveDailyCostBudgetMicros(2, 0)).toBe(2_000_000);
  });

  it("uses the plan cap alone when the platform ceiling is off", () => {
    expect(resolveDailyCostBudgetMicros(0, 750_000)).toBe(750_000);
  });

  it("keeps the smallest positive cap when both are configured", () => {
    expect(resolveDailyCostBudgetMicros(5, 1_500_000)).toBe(1_500_000);
    expect(resolveDailyCostBudgetMicros(0.5, 1_500_000)).toBe(500_000);
  });
});

describe("costBudgetPercentUsed", () => {
  it("returns null for a missing cap", () => {
    expect(costBudgetPercentUsed(100n, 0)).toBeNull();
    expect(costBudgetPercentUsed(100n, -1)).toBeNull();
  });

  it("reports zero and exact percentages", () => {
    expect(costBudgetPercentUsed(0n, 1_000_000)).toBe(0);
    expect(costBudgetPercentUsed(800_000n, 1_000_000)).toBe(80);
  });

  it("keeps one decimal place", () => {
    expect(costBudgetPercentUsed(805_000n, 1_000_000)).toBe(80.5);
    expect(costBudgetPercentUsed(1_000_000n, 3_000_000)).toBe(33.3);
  });

  it("can exceed 100% when a request overshoots the cap", () => {
    expect(costBudgetPercentUsed(1_200_000n, 1_000_000)).toBe(120);
  });
});

describe("isCostBudgetWarning", () => {
  it("is false without a cap", () => {
    expect(isCostBudgetWarning(900_000n, 0, 80)).toBe(false);
  });

  it("triggers exactly at the threshold percent", () => {
    expect(isCostBudgetWarning(799_999n, 1_000_000, 80)).toBe(false);
    expect(isCostBudgetWarning(800_000n, 1_000_000, 80)).toBe(true);
    expect(isCostBudgetWarning(1_000_000n, 1_000_000, 80)).toBe(true);
  });

  it("uses exact integer math at awkward boundaries", () => {
    // 1/3 of the cap never reaches 34% but reaches 33%.
    expect(isCostBudgetWarning(333_333n, 1_000_000, 34)).toBe(false);
    expect(isCostBudgetWarning(333_333n, 1_000_000, 33)).toBe(true);
  });
});

describe("shouldWarnCostBudgetCrossing", () => {
  it("warns only on the request that first crosses the threshold", () => {
    expect(shouldWarnCostBudgetCrossing(700_000n, 850_000n, 1_000_000, 80)).toBe(true);
    expect(shouldWarnCostBudgetCrossing(850_000n, 900_000n, 1_000_000, 80)).toBe(false);
    expect(shouldWarnCostBudgetCrossing(0n, 799_999n, 1_000_000, 80)).toBe(false);
  });

  it("never warns without a configured cap", () => {
    expect(shouldWarnCostBudgetCrossing(0n, 1_000_000n, null, 80)).toBe(false);
  });
});

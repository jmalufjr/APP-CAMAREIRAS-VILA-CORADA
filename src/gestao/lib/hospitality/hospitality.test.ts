import { describe, expect, it } from "vitest";
import {
  expenseSummary,
  expensesInCompetence,
  housekeepingCommission,
  lodgingKpis,
  paymentReconciliation,
} from "./hospitality";

describe("hospitality management", () => {
  it("separates total expenses from accounting-eligible documents", () => {
    expect(expenseSummary([
      { id: "1", competenceDate: "2026-07-03", supplier: "A", category: "Limpeza", amountCents: 10_000, document: "nf", capturedByOcr: true, accountingEligible: true, status: "reconciled" },
      { id: "2", competenceDate: "2026-07-12", supplier: "B", category: "Manutenção", amountCents: 4_000, document: "receipt", capturedByOcr: true, accountingEligible: false, status: "review" },
    ])).toEqual({ totalCents: 14_000, accountingCents: 10_000, pendingCount: 1 });
  });

  it("selects expenses from the active accrual competence", () => {
    const expenses = [
      { id: "1", competenceDate: "2026-07-31", supplier: "A", category: "Limpeza", amountCents: 10_000, document: "nf" as const, capturedByOcr: true, accountingEligible: true, status: "reconciled" as const },
      { id: "2", competenceDate: "2026-08-01", supplier: "B", category: "Manutenção", amountCents: 4_000, document: "receipt" as const, capturedByOcr: true, accountingEligible: false, status: "review" as const },
    ];
    expect(expensesInCompetence(expenses, "2026-07").map((expense) => expense.id)).toEqual(["1"]);
  });

  it("calculates lodging indicators in the accrual period", () => {
    expect(lodgingKpis({
      recognizedRevenueCents: 9_000_000,
      operatingExpensesCents: 5_400_000,
      availableRoomNights: 300,
      occupiedRoomNights: 180,
      variableExpensesCents: 2_700_000,
      fixedExpensesCents: 3_000_000,
    })).toEqual({
      occupancyRate: 0.6,
      adrCents: 50_000,
      revparCents: 30_000,
      grossOperatingProfitCents: 3_600_000,
      gopparCents: 12_000,
      breakEvenRevenueCents: 4_285_714,
    });
  });

  it("handles an empty operating period without invalid numbers", () => {
    expect(lodgingKpis({
      recognizedRevenueCents: 0,
      operatingExpensesCents: 0,
      availableRoomNights: 0,
      occupiedRoomNights: 0,
      variableExpensesCents: 0,
      fixedExpensesCents: 0,
    })).toEqual({
      occupancyRate: 0,
      adrCents: 0,
      revparCents: 0,
      grossOperatingProfitCents: 0,
      gopparCents: 0,
      breakEvenRevenueCents: 0,
    });
  });

  it("calculates and deterministically allocates housekeeping commission", () => {
    const result = housekeepingCommission({
      eligibleRoomNights: 5,
      ratePerRoomNightCents: 1_001,
      housekeepers: [
        { id: "a", name: "Ana", eligible: true },
        { id: "b", name: "Bia", eligible: true },
        { id: "c", name: "Clara", eligible: false },
      ],
      paidCents: 2_000,
    });
    expect(result.totalCents).toBe(5_005);
    expect(result.allocations.map((item) => item.amountCents)).toEqual([2_503, 2_502]);
    expect(result.allocations.reduce((total, item) => total + item.amountCents, 0)).toBe(result.totalCents);
    expect(result.pendingCents).toBe(3_005);
  });

  it("handles commission edge cases without dividing by zero or overpaying", () => {
    expect(housekeepingCommission({
      eligibleRoomNights: 4,
      ratePerRoomNightCents: 1_000,
      housekeepers: [],
      paidCents: 9_000,
    })).toEqual({ totalCents: 4_000, paidCents: 4_000, pendingCents: 0, allocations: [] });
    expect(() => housekeepingCommission({
      eligibleRoomNights: -1,
      ratePerRoomNightCents: 1_000,
      housekeepers: [],
      paidCents: 0,
    })).toThrow(RangeError);
    expect(() => housekeepingCommission({
      eligibleRoomNights: 1,
      ratePerRoomNightCents: 1_000,
      housekeepers: [],
      paidCents: -1,
    })).toThrow(RangeError);
    expect(() => housekeepingCommission({
      eligibleRoomNights: 1,
      ratePerRoomNightCents: 1_000,
      housekeepers: [{ id: "a", name: "Ana", eligible: true }, { id: "a", name: "Outra", eligible: true }],
      paidCents: 0,
    })).toThrow(RangeError);
  });

  it("keeps commission allocation stable across input permutations", () => {
    const input = {
      eligibleRoomNights: 1,
      ratePerRoomNightCents: 101,
      paidCents: 0,
    };
    const forward = housekeepingCommission({
      ...input,
      housekeepers: [{ id: "b", name: "Bia", eligible: true }, { id: "a", name: "Ana", eligible: true }],
    });
    const reverse = housekeepingCommission({
      ...input,
      housekeepers: [{ id: "a", name: "Ana", eligible: true }, { id: "b", name: "Bia", eligible: true }],
    });
    expect(forward.allocations).toEqual(reverse.allocations);
    expect(forward.allocations).toEqual([
      { housekeeperId: "a", name: "Ana", amountCents: 51 },
      { housekeeperId: "b", name: "Bia", amountCents: 50 },
    ]);
  });

  it("separates bank and fiscal reconciliation differences", () => {
    expect(paymentReconciliation([
      { id: "pix", method: "pix", grossCents: 10_000, settledCents: 10_000, bankMatchedCents: 10_000, fiscalMatchedCents: 9_000, status: "partial" },
      { id: "card", method: "card_machine", grossCents: 20_000, settledCents: 19_000, bankMatchedCents: 18_500, fiscalMatchedCents: 20_000, status: "partial" },
    ])).toEqual({
      grossCents: 30_000,
      settledCents: 29_000,
      bankDifferenceCents: 500,
      fiscalDifferenceCents: 1_000,
    });
  });

  it("does not let overmatches cancel undermatches between rails", () => {
    expect(paymentReconciliation([
      { id: "a", method: "pix", grossCents: 100, settledCents: 100, bankMatchedCents: 90, fiscalMatchedCents: 90, status: "partial" },
      { id: "b", method: "payment_link", grossCents: 100, settledCents: 100, bankMatchedCents: 110, fiscalMatchedCents: 110, status: "partial" },
    ])).toMatchObject({ bankDifferenceCents: 20, fiscalDifferenceCents: 20 });
  });
});

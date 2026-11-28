import { describe, expect, it } from "vitest";
import {
  calculateReservationFinancialComposition,
  calculateReservationReceivableComposition,
} from "./reservation-financial-composition";
import type { ManualReservationTransaction } from "./manual-reservation-transactions";
import type { ReservationReceivable } from "./reservation-receivables";

const transaction = (overrides: Partial<ManualReservationTransaction>): ManualReservationTransaction => ({
  id: "11111111-1111-4111-8111-111111111111", transactionCode: "TRX-1", source: "manual", sourceKey: "manual:1", reservationExternalId: "reservation-1", reservationReference: "VC-1", listingExternalId: "listing-1", listingName: "Suíte", guestName: null, description: "Entrada", amountCents: 10_000, commissionCents: 0, commissionSource: "manual", origin: "pix", originDetail: null, status: "pending", paymentDate: null, expectedPaymentDate: null, expectedPaymentDateSource: "manual", canceledAt: null, canceledReason: null, competenceDate: "2026-07-30", createdAt: "2026-07-30T12:00:00.000Z", updatedAt: "2026-07-30T12:00:00.000Z", ...overrides,
});

const receivable = (overrides: Partial<ReservationReceivable> = {}): ReservationReceivable => ({
  id: "11111111-1111-4111-8111-111111111111", transactionCode: "RCV-1", legacyTransactionId: null,
  reservationExternalId: "reservation-1", reservationReference: "VC-1", listingExternalId: "listing-1",
  listingName: "Suíte", guestName: null, channel: "booking", nature: "ota_charge", grossCents: 7_000,
  commissionCents: 300, deductionCents: 0, adjustmentCents: 0, netExpectedCents: 6_700,
  platformConfirmedCents: 0, openCents: 6_700, competenceDate: "2026-07-30",
  expectedPaymentDateImported: null, expectedPaymentDate: null, expectedPaymentWindowEnd: null,
  expectedPaymentSource: "policy", platformEventDate: null, platformStatus: "pending", source: "stays",
  sourceKey: "stays:1", sourceExternalId: "source-1", sourceStatus: "pending", commissionSource: "stays",
  dataQuality: "complete", status: "awaiting_payout",
  createdAt: "2026-07-30T12:00:00.000Z", updatedAt: "2026-07-30T12:00:00.000Z", ...overrides,
});

describe("reservation financial composition", () => {
  it("derives the OTA net amount and the remaining contractual amount", () => {
    const result = calculateReservationFinancialComposition(15_000, [
      transaction({ amountCents: 10_000, commissionCents: 1_500, origin: "ota", originDetail: "Booking", status: "received", paymentDate: "2026-07-30" }),
      transaction({ id: "22222222-2222-4222-8222-222222222222", sourceKey: "manual:2", amountCents: 2_000, origin: "pix" }),
    ]);
    expect(result).toMatchObject({ grossReceivableCents: 12_000, ledgerCommissionCents: 1_500, commissionCents: 1_500, netContractedCents: 13_500, netReceivableCents: 10_500, netReceivedCents: 8_500, netOpenCents: 2_000, netBalanceCents: 5_000, contractDifferenceCents: 3_000 });
  });

  it("does not pretend that an Expedia net value has a known gross amount without commission", () => {
    const result = calculateReservationFinancialComposition(10_000, [transaction({ amountCents: 8_500, commissionCents: null, commissionSource: "unavailable", origin: "ota", originDetail: "Expedia" })]);
    expect(result).toMatchObject({ grossReceivableCents: null, netReceivableCents: 8_500, commissionPendingCount: 1, contractDifferenceCents: null });
  });

  it("uses the commission supplied by Stays before the transaction ledger is synchronized", () => {
    const result = calculateReservationFinancialComposition(20_000, [], 3_000);
    expect(result).toMatchObject({ commissionCents: 3_000, commissionSource: "stays", netContractedCents: 17_000, netBalanceCents: 17_000 });
  });

  it("keeps an OTA commission as pending when neither Stays nor the ledger provides it", () => {
    const result = calculateReservationFinancialComposition(20_000, [], null, true);
    expect(result).toMatchObject({ commissionCents: null, commissionSource: "unavailable", netContractedCents: null });
  });

  it("keeps the Stays contract as gross sold when receivables exceed its coverage", () => {
    const result = calculateReservationReceivableComposition(10_000, [
      receivable(),
      receivable({ id: "22222222-2222-4222-8222-222222222222", sourceKey: "stays:2", grossCents: 7_000, commissionCents: 200, deductionCents: 100, netExpectedCents: 6_700 }),
    ]);
    expect(result).toMatchObject({
      activeReceivables: 2,
      grossSoldCents: 10_000,
      grossReceivableCents: 14_000,
      commissionCents: 500,
      deductionCents: 100,
      netExpectedCents: 9_400,
      contractDifferenceCents: -4_000,
      needsReview: true,
    });
  });

  it("confirms the full OTA reservation payment without subtracting commission", () => {
    const result = calculateReservationReceivableComposition(10_000, [
      receivable({
        grossCents: 10_000,
        commissionCents: 1_500,
        netExpectedCents: 8_500,
        platformStatus: "confirmed",
        platformConfirmedCents: 10_000,
      }),
    ]);
    expect(result).toMatchObject({
      isOta: true,
      paymentTotalCents: 10_000,
      paymentConfirmedCents: 10_000,
      paymentOpenCents: 0,
      paymentPercent: 100,
      netExpectedCents: 8_500,
    });
  });

  it("uses reservation confirmation independently of bank entries", () => {
    const result = calculateReservationReceivableComposition(10_000, [
      receivable({ channel: "direct", nature: "direct_charge", grossCents: 10_000, commissionCents: 0, netExpectedCents: 10_000, platformConfirmedCents: 4_000 }),
    ]);
    expect(result).toMatchObject({
      isOta: false,
      paymentTotalCents: 10_000,
      paymentConfirmedCents: 4_000,
      paymentOpenCents: 6_000,
      paymentPercent: 40,
    });
  });

  it("does not close the contractual net while any active commission is unknown", () => {
    const result = calculateReservationReceivableComposition(10_000, [
      receivable({ commissionCents: null, netExpectedCents: null, dataQuality: "commission_pending" }),
      receivable({ id: "22222222-2222-4222-8222-222222222222", sourceKey: "stays:2", status: "cancelled" }),
    ]);
    expect(result).toMatchObject({ activeReceivables: 1, grossSoldCents: 10_000, commissionCents: null, netExpectedCents: null });
  });

  it("reconstructs Expedia gross sold from the net supplied by Stays plus commission", () => {
    const result = calculateReservationReceivableComposition(8_500, [
      receivable({ channel: "expedia", grossCents: 10_000, commissionCents: 1_500, netExpectedCents: 8_500 }),
    ]);
    expect(result).toMatchObject({
      grossSoldCents: 10_000,
      grossReceivableCents: 10_000,
      commissionCents: 1_500,
      netExpectedCents: 8_500,
      contractDifferenceCents: 0,
      needsReview: false,
    });
  });

  it("keeps Expedia gross sold open while its manual commission is missing", () => {
    const result = calculateReservationReceivableComposition(8_500, [
      receivable({ channel: "expedia", grossCents: 8_500, commissionCents: null, netExpectedCents: null, dataQuality: "commission_pending" }),
    ]);
    expect(result).toMatchObject({ grossSoldCents: null, commissionCents: null, netExpectedCents: null, needsReview: true });
  });
});

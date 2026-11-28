import { describe, expect, it } from "vitest";
import { manualTransactionDescription, parseManualTransactionInput } from "./manual-reservation-transactions";

describe("manual reservation transactions", () => {
  it("creates the required reservation description without inventing a guest", () => {
    expect(manualTransactionDescription(null, "VC-42")).toBe("Entrada · Hóspede não informado · reserva VC-42");
  });

  it("accepts valid cent-based payment inputs and rejects malformed dates", () => {
    expect(parseManualTransactionInput({ amountCents: 12_345, commissionCents: 1_234, origin: "ota", originDetail: "Booking", status: "pending", paymentDate: null, competenceDate: "2026-07-28" })).toEqual({ amountCents: 12_345, commissionCents: 1_234, origin: "ota", originDetail: "Booking", status: "pending", paymentDate: null, expectedPaymentDate: null, expectedPaymentDateSource: "policy", canceledReason: null, competenceDate: "2026-07-28" });
    expect(parseManualTransactionInput({ amountCents: 100, origin: "pix", status: "received", paymentDate: "28/07/2026", competenceDate: "2026-07-28" })).toBeNull();
  });

  it("requires effective date for receipt and audit reason for cancellation", () => {
    expect(parseManualTransactionInput({ amountCents: 100, origin: "pix", status: "received", paymentDate: null, competenceDate: "2026-07-28" })).toBeNull();
    expect(parseManualTransactionInput({ amountCents: 100, origin: "ota", status: "canceled", paymentDate: null, competenceDate: "2026-07-28", canceledReason: "Duplicidade" }))
      .toMatchObject({ status: "canceled", canceledReason: "Duplicidade" });
  });
});

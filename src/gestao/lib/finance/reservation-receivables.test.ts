import { describe, expect, it } from "vitest";
import { financialAmounts, parseReceivableEditInput, staysReceivableRow } from "./reservation-receivables";
import type { StaysReceivable } from "../integrations/stays/stays-receivables";

const staysItem = (patch: Partial<StaysReceivable> = {}): StaysReceivable => ({
  externalId: "payment-1", sourceIdentity: "provider:payment-1", idempotencyKey: "source-1",
  reservationExternalId: "reservation-1", reservationReference: "R-1", guestName: "Hóspede sintético",
  listingId: "listing-1", listingName: "Suíte 1", channel: "Booking.com", status: "paid", sourceStatus: "paid",
  type: "credit", amountCents: 10_000, commissionCents: 1_500, commissionSource: "stays",
  dueDate: null, paymentDate: "2026-08-01", competenceDate: "2026-08-01", description: null,
  expectedPayment: { kind: "window", from: "2026-09-01", to: "2026-09-07", source: "policy" },
  ...patch,
});

describe("domínio canônico de recebíveis", () => {
  it("mantém a fórmula monetária em centavos", () => {
    expect(financialAmounts({ grossCents: 100_00, commissionCents: 15_00, deductionCents: 2_00, adjustmentCents: -100 })).toEqual({
      grossCents: 100_00, commissionCents: 15_00, deductionCents: 2_00, adjustmentCents: -100, netExpectedCents: 82_00,
    });
  });

  it("mapeia Stays como recebível e nunca como entrada financeira", () => {
    expect(staysReceivableRow(staysItem())).toMatchObject({
      source: "stays", channel: "booking", gross_cents: 10_000, commission_cents: 1_500,
      net_expected_cents: 8_500, platform_status: "confirmed", status: "awaiting_payout",
      expected_payment_date: "2026-09-01", expected_payment_window_end: "2026-09-07",
    });
  });

  it("mantém Expedia sem comissão como qualidade pendente e sem líquido inventado", () => {
    expect(staysReceivableRow(staysItem({ channel: "Expedia", commissionCents: null, commissionSource: "unavailable" }))).toMatchObject({
      channel: "expedia", gross_cents: 10_000, commission_cents: null, net_expected_cents: null, data_quality: "commission_pending",
    });
  });

  it("valida edição com motivo e impede fórmula negativa", () => {
    const base = { grossCents: 10_000, commissionCents: 1_000, deductionCents: 0, adjustmentCents: 0, competenceDate: "2026-08-01", expectedPaymentDate: null, expectedPaymentWindowEnd: null, platformEventDate: null, platformStatus: "pending", status: "awaiting_payout", reason: "Conferência manual" };
    expect(parseReceivableEditInput(base)).not.toBeNull();
    expect(parseReceivableEditInput({ ...base, commissionCents: 11_000 })).toBeNull();
    expect(parseReceivableEditInput({ ...base, reason: "" })).toBeNull();
  });
});

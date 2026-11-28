import { describe, expect, it } from "vitest";
import type { StaysPayment, StaysReservationCore } from "./stays-contract";
import { allocateReservationCommission, deriveReceivableStatus, mapReservationReceivables, receivableTotals } from "./stays-receivables";

const reservation = {
  externalId: "reservation-1", reference: "R1", listingId: "listing-1",
  primaryGuestName: "Hóspede sintético", originName: "API booking.com",
} as StaysReservationCore;
const directReservation = { ...reservation, originName: "Direta" } as StaysReservationCore;
const payment = (patch: Partial<StaysPayment> = {}): StaysPayment => ({
  externalId: "payment-1", providerId: null, type: "credit", status: "pending",
  amountCents: 10_000, expirationDate: "2026-07-28", paymentDate: null,
  competenceDate: null, name: null, description: "Parcela sintética", feeCents: null,
  ...patch,
});

describe("read-model de recebíveis Stays", () => {
  it("nunca rebaixa pagamento concluído ou com data de pagamento para pendente", () => {
    expect(deriveReceivableStatus(payment({ status: "completed", expirationDate: "2026-01-01" }), "2026-07-27")).toBe("paid");
    expect(deriveReceivableStatus(payment({ paymentDate: "2026-07-20" }), "2026-07-27")).toBe("paid");
    expect(deriveReceivableStatus(payment({ paymentDate: "placeholder" }), "2026-07-27")).toBe("pending");
  });

  it("deriva vencido/pendente somente de status aberto e vencimento real", () => {
    expect(deriveReceivableStatus(payment({ expirationDate: "2026-07-26" }), "2026-07-27")).toBe("overdue");
    expect(deriveReceivableStatus(payment({ expirationDate: "2026-07-27" }), "2026-07-27")).toBe("pending");
    expect(deriveReceivableStatus(payment({ expirationDate: null }), "2026-07-27")).toBe("indeterminate");
    expect(deriveReceivableStatus(payment({ status: "unknown" }), "2026-07-27")).toBe("indeterminate");
    expect(deriveReceivableStatus(payment({ status: "cancelled", paymentDate: null }), "2026-07-27")).toBe("canceled");
  });

  it("preserva cancelamento da Stays fora dos totais ativos", () => {
    const mapped = mapReservationReceivables(directReservation, [payment({ status: "cancelled", paymentDate: null })], [], "2026-07-27");
    expect(mapped.items[0]?.status).toBe("canceled");
    expect(receivableTotals(mapped.items).entriesCents).toBe(0);
  });

  it("gera identidade escopada estável, colapsa duplicata idêntica e sinaliza conflito", () => {
    const identical = mapReservationReceivables(reservation, [payment(), payment()], [], "2026-07-27");
    expect(identical.items).toHaveLength(1);
    expect(identical.duplicateCount).toBe(1);
    expect(identical.items[0]).toMatchObject({ channel: "Booking.com" });
    expect(identical.items[0]?.idempotencyKey).toContain("stays:receivable:reservation-1:booking:");
    const conflict = mapReservationReceivables(
      directReservation, [payment(), payment({ amountCents: 20_000 })], [], "2026-07-27",
    );
    expect(conflict.items).toHaveLength(0);
    expect(conflict.conflictCount).toBe(1);
    const reversed = mapReservationReceivables(
      directReservation, [payment({ amountCents: 20_000 }), payment()], [], "2026-07-27",
    );
    expect(reversed.items).toEqual([]);
    expect(reversed.conflictCount).toBe(1);
  });

  it("colapsa IDs internos repetidos quando a Booking informa o mesmo pagamento do provedor", () => {
    const mapped = mapReservationReceivables(reservation, [
      payment({ externalId: "internal-a", providerId: "booking-payment-1" }),
      payment({ externalId: "internal-b", providerId: "booking-payment-1" }),
    ], [], "2026-07-27");
    expect(mapped.items).toHaveLength(1);
    expect(mapped.duplicateCount).toBe(1);
    expect(mapped.items[0]).toMatchObject({ sourceIdentity: "provider:booking-payment-1", idempotencyKey: "stays:receivable:reservation-1:provider:booking-payment-1" });
  });

  it("colapsa a cópia da Booking sem identificador do provedor pelo retrato financeiro", () => {
    const mapped = mapReservationReceivables(reservation, [
      payment({ externalId: "internal-a", description: "Registro A" }),
      payment({ externalId: "internal-b", description: "Registro B" }),
    ], [], "2026-07-27");
    expect(mapped.items).toHaveLength(1);
    expect(mapped.duplicateCount).toBe(1);
    expect(mapped.items[0]?.sourceIdentity).toBe("booking:credit:pending:10000:2026-07-28:::");
  });

  it("compensa o par débito/crédito da Booking e preserva o recebimento real", () => {
    const mapped = mapReservationReceivables(reservation, [
      payment({ externalId: "debit-adjustment", type: "debit", amountCents: 11_826 }),
      payment({ externalId: "credit-adjustment", type: "credit", amountCents: 11_826 }),
      payment({ externalId: "receivable", type: "credit", amountCents: 53_874 }),
    ], [], "2026-07-27");
    expect(mapped.offsetPairCount).toBe(1);
    expect(mapped.items).toHaveLength(1);
    expect(mapped.items[0]).toMatchObject({ externalId: "receivable", amountCents: 53_874 });
  });

  it("reconcilia totais em centavos sem arredondamento ou dupla contagem", () => {
    const mapped = mapReservationReceivables(reservation, [
      payment({ externalId: "paid", status: "completed", amountCents: 10_001 }),
      payment({ externalId: "pending", amountCents: 20_002 }),
      payment({ externalId: "overdue", expirationDate: "2026-07-01", amountCents: 30_003 }),
    ], [], "2026-07-27");
    expect(receivableTotals(mapped.items)).toEqual({
      entriesCents: 60_006, paidCents: 10_001, pendingCents: 20_002,
      overdueCents: 30_003, indeterminateCents: 0,
    });
  });

  it("rateia a comissão da reserva entre parcelas sem perder centavos", () => {
    const allocation = allocateReservationCommission([
      payment({ externalId: "a", amountCents: 10_000 }),
      payment({ externalId: "b", amountCents: 20_000 }),
    ], 1_000);
    expect([...allocation.values()].reduce((sum, item) => sum + item, 0)).toBe(1_000);
    expect(allocation.get("payment:a")).toBe(333);
    expect(allocation.get("payment:b")).toBe(667);
  });
});

import { describe, expect, it } from "vitest";
import {
  allocateDailyRevenueCents,
  installmentStatus,
  openBalanceCents,
  receivablesSummary,
  recognizedRevenueCents,
  type LodgingReceivable,
} from "./lodging";

const reservation: LodgingReceivable = {
  id: "res-001",
  guest: "Hóspede demonstração",
  unit: "Suíte Jasmim",
  channel: "direct",
  status: "checked_out",
  checkIn: "2026-01-30",
  checkOut: "2026-02-03",
  totalAmountCents: 200_003,
  installments: [
    { id: "inst-1", label: "Sinal", amountCents: 60_001, paidAmountCents: 60_001, dueDate: "2026-01-10", paidAt: "2026-01-10" },
    { id: "inst-2", label: "Saldo no check-in", amountCents: 140_002, paidAmountCents: 40_002, dueDate: "2026-01-30", paidAt: "2026-01-30" },
  ],
};

describe("lodging receivables", () => {
  it("distribui centavos deterministically pelas primeiras diárias e preserva a soma exata", () => {
    const allocations = [...allocateDailyRevenueCents(reservation).values()];
    expect(allocations).toEqual([50_001, 50_001, 50_001, 50_000]);
    expect(allocations.reduce((total, cents) => total + cents, 0)).toBe(
      reservation.totalAmountCents,
    );
  });

  it("separa caixa, saldo e competência entre meses sem ponto flutuante", () => {
    expect(recognizedRevenueCents(reservation, "2026-01")).toBe(100_002);
    expect(recognizedRevenueCents(reservation, "2026-02")).toBe(100_001);
    expect(openBalanceCents(reservation)).toBe(100_000);
  });

  it("classifica parcelas sem apagar pagamento parcial", () => {
    expect(installmentStatus(reservation.installments[0], "2026-02-05")).toBe("paid");
    expect(installmentStatus(reservation.installments[1], "2026-02-05")).toBe("partial");
  });

  it("consolida receita reconhecida, aberto e vencido em centavos", () => {
    expect(receivablesSummary([reservation], "2026-02", "2026-02-05")).toEqual({
      recognizedCents: 100_001,
      openCents: 100_000,
      overdueCents: 0,
    });
  });
});

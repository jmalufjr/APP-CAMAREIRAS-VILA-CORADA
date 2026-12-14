import { expect, it } from "vitest";
import { reservationChargesReady, reservationDirectPendingCents, reservationEntryCapacityCents, reservationFinancialStatus, reservationMoneySummary } from "./reservation-money-summary";
import type { PriceBook } from "./reservation-pricing";
import type { StayCharge } from "./receipt-distributions";
import type { ReservationReceivable } from "./reservation-receivables";
const charges = [{ kind: "lodging", status: "active", amountCents: 10000, distributedCents: 4000 }, { kind: "consumption", status: "active", amountCents: 2000, distributedCents: 1000 }] as StayCharge[];
it("counts legacy unclassified Stays lodging only for a currently direct reservation", () => {
  const legacyLodging = { ...charges[0], collectionMode: "unknown", source: "stays" } as StayCharge;
  const directConsumption = { ...charges[1], collectionMode: "direct", source: "manual" } as StayCharge;
  expect(reservationDirectPendingCents([legacyLodging, directConsumption], "direct")).toBe(7000);
  expect(reservationDirectPendingCents([legacyLodging, directConsumption], "ota")).toBe(1000);
  expect(reservationDirectPendingCents([{ ...legacyLodging, settlement: { batchId: "batch", title: "OTA", status: "open", sourceCents: 10000, grossCents: 10000, commissionCents: 1000, netCents: 9000 } }, directConsumption], "direct")).toBe(1000);
  expect(reservationDirectPendingCents([{ ...legacyLodging, status: "cancelled" }, directConsumption], "direct")).toBe(1000);
});
it("offers the known direct balance before the Stays charge is prepared", () => {
  const direct = reservationMoneySummary(15000, [], [], "direct");
  expect(direct).toMatchObject({ expectedCents: 15000, remainingCents: 15000 });
  expect(reservationEntryCapacityCents([], "direct", direct.remainingCents)).toBe(15000);
  expect(reservationEntryCapacityCents([], "ota", null)).toBe(0);
  expect(reservationEntryCapacityCents([{ ...charges[1], collectionMode: "direct" }], "ota", null)).toBe(1000);
});
it("keeps payment events separate from cash and includes consumption once", () => {
  const result = reservationMoneySummary(10000, charges, [{ source: "stays", status: "settled", platformConfirmedCents: 10000 }, { source: "stays", status: "cancelled", platformConfirmedCents: 5000 }, { source: "manual", status: "settled", platformConfirmedCents: 2000 }] as ReservationReceivable[], "direct");
  expect(result).toMatchObject({ totalCents: 12000, receivedCents: 5000, paymentCents: 10000, remainingCents: 7000 });
  expect(reservationFinancialStatus(result, true, true).state).toBe("pending");
});
it("does not invent OTA net; uses only the batch net when defined", () => {
  expect(reservationMoneySummary(10000, charges, [], "ota").remainingCents).toBeNull();
  expect(reservationMoneySummary(10000, [{ ...charges[0], settlement: { netCents: 8500, commissionCents: 1500 } as StayCharge["settlement"] }, charges[1]], [], "ota")).toMatchObject({ expectedCents: 10500, remainingCents: 5500 });
});
it("does not turn an unconfirmed automatic commission into a paid OTA balance", () => {
  const pending = { ...charges[0], settlement: { netCents: 10000, commissionCents: 0, commissionConfirmed: false, channel: "booking" } as StayCharge["settlement"] };
  expect(reservationMoneySummary(10000, [pending], [], "ota")).toMatchObject({ expectedCents: null, commissionCents: null });
  const expedia = { ...pending, settlement: { ...pending.settlement!, channel: "expedia" } };
  expect(reservationMoneySummary(10000, [expedia], [], "ota")).toMatchObject({ expectedCents: 10000, commissionCents: null });
});
it("completes only when effective financial distributions exactly cover the expected amount", () => {
  const direct = reservationMoneySummary(10000, [{ ...charges[0], distributedCents: 10000 }], [{ source: "stays", status: "settled", platformConfirmedCents: 10000 }] as ReservationReceivable[], "direct");
  expect(reservationFinancialStatus(direct, true, true).state).toBe("completed");
  expect(reservationFinancialStatus(direct, false, true).state).toBe("pending");
  const overpaid = reservationMoneySummary(10000, [{ ...charges[0], distributedCents: 10001 }], [], "direct");
  expect(reservationFinancialStatus(overpaid, true, true).state).toBe("pending");
  const ota = reservationMoneySummary(10000, [{ ...charges[0], distributedCents: 8500, settlement: { netCents: 8500, commissionCents: 1500 } as StayCharge["settlement"] }], [], "ota");
  expect(reservationFinancialStatus(ota, true, false).state).toBe("pending");
  expect(reservationFinancialStatus(ota, true, true).state).toBe("completed");
  expect(reservationFinancialStatus(reservationMoneySummary(10000, charges, [], "ota"), true, false).state).toBe("pending");
});
it("partitions OTA lodging and direct extras without counting the Stays total twice", () => {
  const book: PriceBook = { items: [
    { id: "lodging", kind: "lodging", source: "stays", description: "Synthetic lodging", amountCents: 8000, competenceDate: "2026-09-23" },
    { id: "extra", kind: "extra", source: "stays", description: "Synthetic extra", amountCents: 2000, competenceDate: "2026-09-23" },
  ], totalCents: 10000, sourceTotalCents: 10000, revision: 0, sourceKey: "synthetic" };
  const splitCharges = [
    { kind: "lodging", source: "stays", status: "active", amountCents: 8000, distributedCents: 7000, settlement: { sourceCents: 8000, netCents: 7000, commissionCents: 1000 } },
    { kind: "extra", source: "stays", status: "active", amountCents: 2000, distributedCents: 2000 },
  ] as StayCharge[];
  expect(reservationChargesReady(book, splitCharges, "ota")).toBe(true);
  const result = reservationMoneySummary(book.totalCents, splitCharges, [], "ota", 2000);
  expect(result).toMatchObject({ totalCents: 10000, expectedCents: 9000, receivedCents: 9000, remainingCents: 0 });
  expect(reservationFinancialStatus(result, true, true).state).toBe("completed");
  expect(reservationChargesReady(book, [splitCharges[0]], "ota")).toBe(false);
});
it("conta do app ainda não paga entra como esperado e mantém a reserva pendente com motivo claro", () => {
  const paid = [{ ...charges[0], distributedCents: 10000 }] as StayCharge[];
  const quitada = reservationMoneySummary(10000, paid, [], "direct");
  expect(reservationFinancialStatus(quitada, true, true).state).toBe("completed");
  const open = reservationMoneySummary(10000, paid, [], "direct", 0, 1320);
  expect(open).toMatchObject({ expectedCents: 11320, remainingCents: 1320, openConsumptionCents: 1320, consumptionCents: 0 });
  const status = reservationFinancialStatus(open, true, true);
  expect(status.state).toBe("pending");
  expect(status.reason).toMatch(/^Há consumo em conta aberta na suíte \(R\$\s13,20\); falta fechar e receber\.$/);
  const unknown = reservationMoneySummary(10000, paid, [], "direct", 0, null);
  expect(unknown.expectedCents).toBe(10000);
  expect(reservationFinancialStatus(unknown, true, true)).toMatchObject({ state: "pending", reason: expect.stringContaining("Não foi possível conferir") });
  const ota = reservationMoneySummary(10000, [{ ...charges[0], distributedCents: 8500, settlement: { netCents: 8500, commissionCents: 1500 } as StayCharge["settlement"] }], [], "ota", 0, 500);
  expect(ota).toMatchObject({ expectedCents: 9000, remainingCents: 500 });
});

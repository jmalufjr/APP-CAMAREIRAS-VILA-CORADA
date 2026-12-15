import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import type { StaysReservationCore } from "@/gestao/lib/integrations/stays/stays-contract";
import type { StayCharge } from "@/gestao/lib/finance/receipt-distributions";
import { ReservationCashBalances } from "./reservation-cash-balances";
const reservation = { grossCents: 100000, paidCents: 100000, originName: "Reserva direta" } as StaysReservationCore;
const charge = { id: "synthetic", kind: "lodging", source: "stays", status: "active", amountCents: 100000, distributedCents: 40000 } as StayCharge;
describe("cash distribution visibility", () => {
  it("does not add guest payment events to cash distributions", () => {
    const html = renderToStaticMarkup(createElement(ReservationCashBalances, { reservation, charges: [charge], available: true }));
    expect(html).toContain("400,00"); expect(html).not.toContain("1.400,00");
    expect(html).toContain("600,00"); expect(html).toContain("parcialmente");
  });
  it("opens the reservation's own lot", () => {
    const settlement = { batchId: "lot-1", title: "Expedia novembro", status: "received", channel: "expedia", sourceCents: 100000, grossCents: 100000, commissionCents: 0, netCents: 100000 };
    const html = renderToStaticMarkup(createElement(ReservationCashBalances, { reservation, charges: [{ ...charge, settlement } as StayCharge], available: true }));
    expect(html).toContain("/lotes?lote=lot-1");
  });
  it("keeps missing data unavailable, not zero", () => {
    const html = renderToStaticMarkup(createElement(ReservationCashBalances, { reservation, charges: [], available: false }));
    expect(html).toContain("indisponíveis"); expect(html).not.toContain("0,00");
  });
  it("does not call an OTA gross-minus-cash difference a guest debt", () => {
    const html = renderToStaticMarkup(createElement(ReservationCashBalances, { reservation: { ...reservation, originName: "Booking.com" }, charges: [charge], available: true }));
    expect(html).toContain("Repasse a definir"); expect(html).not.toContain("600,00");
  });
  it("warns when Stays reduced the amount below a previous snapshot", () => {
    const html = renderToStaticMarkup(createElement(ReservationCashBalances, { reservation: { ...reservation, grossCents: 30000 }, charges: [charge], available: true }));
    expect(html).toContain("Revisar valor"); expect(html).not.toContain("-100,00");
  });
});

import { expect, it } from "vitest";
import type { StaysReservationCore } from "@/gestao/lib/integrations/stays/stays-contract";
import type { StayCharge } from "./receipt-distributions";
import { sourcePriceBook, parsePricingInput } from "./reservation-pricing";
import { reservationFinancialSnapshot } from "./reservation-financial-snapshot";

const reservation = { externalId: "synthetic", reference: "QA", grossCents: 11000, hostingCents: 10000,
  extrasCents: 1000, currency: "BRL", status: "booked", originName: "Booking.com", checkOutDate: "2026-09-23" } as StaysReservationCore;
const source = sourcePriceBook(reservation);
const manualExtra = { id: "manual-extra-synthetic", kind: "extra" as const, source: "manual" as const,
  description: "Synthetic additional service", amountCents: 1000, competenceDate: "2026-09-23" };
const book = { ...source, items: [...source.items, manualExtra], totalCents: 12000, revision: 1 };
const charges = [
  { kind: "lodging", source: "stays", status: "active", amountCents: 10000, distributedCents: 8500,
    settlement: { sourceCents: 10000, netCents: 8500, commissionCents: 1500, status: "received" } },
  { kind: "extra", source: "stays", status: "active", amountCents: 2000, distributedCents: 2000 },
] as StayCharge[];

it("records a manual extra separately from consumption and counts it once", () => {
  expect(parsePricingInput({ items: book.items, expectedRevision: 0, sourceKey: source.sourceKey,
    requestId: "98000000-0000-4000-8000-000000000001", reason: "Synthetic extra" })).not.toBeNull();
  const view = reservationFinancialSnapshot(reservation, charges, [], { state: "connected", books: new Map([[reservation.externalId, book]]) }, true);
  expect(view).toMatchObject({ split: { lodgingCents: 10000, extrasCents: 2000 },
    summary: { consumptionCents: 0, totalCents: 12000, expectedCents: 10500, receivedCents: 10500 },
    status: { state: "completed" } });
});

it("uses exactly the same reconciliation status for the header and the financial workspace", () => {
  const view = reservationFinancialSnapshot(reservation, [{ ...charges[0], distributedCents: 8500 }, { ...charges[1], distributedCents: 1000 }], [],
    { state: "connected", books: new Map([[reservation.externalId, book]]) }, true);
  expect(view.status.state).toBe("pending");
  expect(view.summary.remainingCents).toBe(1000);
  expect(reservationFinancialSnapshot(reservation, charges, [], { state: "unavailable", books: new Map() }, true).status.state).toBe("pending");
});

it("shows the direct balance for a no-partner reservation with a legacy unknown charge", () => {
  const direct = { ...reservation, originName: null };
  const legacy = [
    { ...charges[0], collectionMode: "unknown" as const, distributedCents: 0, settlement: undefined },
    { ...charges[1], collectionMode: "direct" as const, amountCents: 1000, distributedCents: 0 },
  ] as StayCharge[];
  const view = reservationFinancialSnapshot(direct, legacy, [], { state: "connected", books: new Map() }, true);
  expect(view).toMatchObject({ mode: "direct", summary: { expectedCents: 11000, receivedCents: 0, remainingCents: 11000 },
    status: { state: "pending" } });
});

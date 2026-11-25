import { beforeEach, expect, it, vi } from "vitest";
import type { StaysReservationCore } from "@/gestao/lib/integrations/stays/stays-contract";
import type { StayCharge } from "@/gestao/lib/finance/receipt-distributions";
import { sourcePriceBook } from "@/gestao/lib/finance/reservation-pricing";

vi.mock("server-only", () => ({}));
const mock = vi.hoisted(() => ({ charges: vi.fn(), prices: vi.fn(), commissions: vi.fn() }));
vi.mock("@/gestao/lib/finance/receipt-distributions.server", () => ({ listVisibleStayCharges: mock.charges }));
vi.mock("@/gestao/lib/finance/reservation-pricing.server", () => ({ listPriceBooks: mock.prices }));
vi.mock("@/gestao/lib/finance/reservation-commission.server", () => ({ listReservationCommissions: mock.commissions }));
import { loadReservationMapFinancials } from "./reservation-map-financial.server";

const reservation = { externalId: "synthetic-map", reference: "QA", grossCents: 11000, hostingCents: 10000,
  extrasCents: 1000, currency: "BRL", status: "booked", originName: "Booking.com", checkOutDate: "2026-09-23" } as StaysReservationCore;
const source = sourcePriceBook(reservation);
const book = { ...source, items: [...source.items, { id: "local-extra", kind: "extra" as const, source: "manual" as const,
  description: "Serviço sintético", amountCents: 1000, competenceDate: "2026-09-23" }], totalCents: 12000, revision: 1 };
const charges = [
  { kind: "lodging", source: "stays", status: "active", amountCents: 10000, distributedCents: 8500,
    settlement: { sourceCents: 10000, netCents: 8500, commissionCents: 1500, status: "received" } },
  { kind: "extra", source: "stays", status: "active", amountCents: 2000, distributedCents: 2000 },
] as StayCharge[];

beforeEach(() => {
  mock.charges.mockReset(); mock.prices.mockReset(); mock.commissions.mockReset();
  mock.charges.mockResolvedValue({ state: "connected", charges: new Map([[reservation.externalId, charges]]) });
  mock.prices.mockResolvedValue({ state: "connected", books: new Map([[reservation.externalId, book]]) });
  mock.commissions.mockResolvedValue({ state: "connected", commissions: new Map() });
});

it("uses the same OTA total, commission and distributed money as reservation details", async () => {
  const result = (await loadReservationMapFinancials([reservation])).get(reservation.externalId);
  expect(result).toEqual({ status: "completed", totalCents: 12000, lodgingCents: 10000, extrasCents: 2000,
    consumptionCents: 0, commissionCents: 1500, commissionOrigin: "batch", expectedCents: 10500, previewExpectedCents: null, receivedCents: 10500,
    remainingCents: 0, isOta: true });
  expect(mock.charges).toHaveBeenCalledWith([reservation.externalId]);
  expect(mock.prices).toHaveBeenCalledWith([reservation.externalId]);
});

it("does not invent a total when the local price read is unavailable", async () => {
  mock.prices.mockResolvedValue({ state: "unavailable", books: new Map() });
  const result = (await loadReservationMapFinancials([reservation])).get(reservation.externalId);
  expect(result).toMatchObject({ status: "pending", totalCents: null, lodgingCents: null,
    extrasCents: null, commissionCents: null, commissionOrigin: "unavailable", expectedCents: null, previewExpectedCents: null, remainingCents: null,
    receivedCents: 10500 });
});

it("shows the Stays commission before an OTA batch exists", async () => {
  const withoutBatch = charges.map(charge => ({ ...charge, settlement: undefined }));
  mock.charges.mockResolvedValue({ state: "connected", charges: new Map([[reservation.externalId, withoutBatch]]) });
  const fromStays = { ...reservation, commissionCents: 1200 } as StaysReservationCore;
  expect((await loadReservationMapFinancials([fromStays])).get(reservation.externalId)).toMatchObject({
    isOta: true, commissionCents: 1200, commissionOrigin: "stays", expectedCents: null, previewExpectedCents: 10800,
  });
});

it("shows an Expedia net estimate without inventing a missing commission", async () => {
  const withoutBatch = charges.map(charge => ({ ...charge, settlement: undefined }));
  mock.charges.mockResolvedValue({ state: "connected", charges: new Map([[reservation.externalId, withoutBatch]]) });
  const expedia = { ...reservation, originName: "Expedia", commissionCents: null } as StaysReservationCore;
  expect((await loadReservationMapFinancials([expedia])).get(reservation.externalId)).toMatchObject({
    isOta: true, commissionCents: null, commissionOrigin: "missing", expectedCents: null,
    previewExpectedCents: 12000,
  });
});

it("uses a saved commission before batching and refuses a stale override", async () => {
  const withoutBatch = charges.map(charge => ({ ...charge, settlement: undefined }));
  mock.charges.mockResolvedValue({ state: "connected", charges: new Map([[reservation.externalId, withoutBatch]]) });
  const fromStays = { ...reservation, commissionCents: 1200 } as StaysReservationCore;
  mock.commissions.mockResolvedValue({ state: "connected", commissions: new Map([[reservation.externalId,
    { channel: "booking", lodgingCents: 10000, commissionCents: 900, revision: 1 }]]) });
  expect((await loadReservationMapFinancials([fromStays])).get(reservation.externalId)).toMatchObject({
    commissionCents: 900, commissionOrigin: "manual", previewExpectedCents: 11100,
  });
  mock.commissions.mockResolvedValue({ state: "connected", commissions: new Map([[reservation.externalId,
    { channel: "booking", lodgingCents: 9000, commissionCents: 900, revision: 1 }]]) });
  expect((await loadReservationMapFinancials([fromStays])).get(reservation.externalId)).toMatchObject({
    commissionCents: null, commissionOrigin: "stale", previewExpectedCents: null,
  });
});

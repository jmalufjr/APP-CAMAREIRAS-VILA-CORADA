import { beforeEach, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { parseStaysReservations } from "@/gestao/lib/integrations/stays/stays-contract";

vi.mock("server-only", () => ({}));
const mock = vi.hoisted(() => ({ allowed: true, snapshot: vi.fn(), detail: vi.fn(), listings: vi.fn(), visibleGuests: vi.fn(), charges: vi.fn(), pending: vi.fn(), pricing: vi.fn(), guests: vi.fn() }));
vi.mock("@/gestao/lib/auth/manual-transaction-request-auth.server", () => ({ requestHasDirectorSession: () => mock.allowed }));
vi.mock("@/gestao/lib/integrations/stays/stays-hospitality.server", () => ({ getStaysHospitalitySnapshotForPage: mock.snapshot,
  getStaysReservationDetail: mock.detail, getStaysListings: mock.listings, getVisiblePrimaryGuestNames: mock.visibleGuests }));
vi.mock("@/gestao/lib/finance/receipt-distributions.server", () => ({ listVisibleStayCharges: mock.charges, listAllPendingDirectStayCharges: mock.pending }));
vi.mock("@/gestao/lib/finance/reservation-pricing.server", () => ({ listPriceBooks: mock.pricing }));
vi.mock("@/gestao/lib/finance/manual-reservation-transactions.server", () => ({ listKnownGuestNamesByReservation: mock.guests }));
import { GET } from "./route";

const request = (query = "SYN") => new NextRequest(`https://example.invalid/api/reservations/options?q=${encodeURIComponent(query)}`);
beforeEach(() => {
  mock.allowed = true;
  for (const fn of [mock.snapshot, mock.detail, mock.listings, mock.visibleGuests, mock.charges, mock.pending, mock.pricing, mock.guests]) fn.mockReset();
  mock.detail.mockResolvedValue({ state: "unavailable", reason: "STAYS_HTTP_ERROR" });
  mock.listings.mockResolvedValue([{ externalId: "room" }]);
  mock.visibleGuests.mockResolvedValue(new Map());
  mock.snapshot.mockResolvedValue({ state: "connected", complete: true, reservations: parseStaysReservations([
    { _id: "current", id: "SYN-C", _idlisting: "room", checkInDate: "2026-10-01", checkOutDate: "2026-10-03",
      type: "booked", guests: 1, partner: { name: "Reserva direta" }, price: { currency: "BRL", _f_total: 100,
        hostingDetails: { _f_total: 100 }, extrasDetails: { _f_total: 0 } }, stats: { _f_totalPaid: 0 } },
  ]) });
  mock.charges.mockResolvedValue({ state: "connected", charges: new Map() });
  mock.pricing.mockResolvedValue({ state: "connected", books: new Map() });
  mock.pending.mockResolvedValue({ state: "connected", pending: new Map([["older", { reference: "SYN-OLD", pendingCents: 2500 }]]) });
  mock.guests.mockResolvedValue(new Map([["older", "Pessoa sintética"]]));
});

it("makes current and historical direct balances searchable without a hidden result limit", async () => {
  const response = await GET(request());
  const body = await response.json();
  expect(response.status).toBe(200);
  expect(body.total).toBe(2);
  expect(body.options.map((item: { reference: string }) => item.reference)).toEqual(expect.arrayContaining(["SYN-C", "SYN-OLD"]));
  expect(body.options.find((item: { reference: string }) => item.reference === "SYN-OLD")).toMatchObject({
    checkInDate: null, checkOutDate: null, pendingCents: 2500,
  });
  expect(response.headers.get("cache-control")).toBe("private, no-store");
});

it("does not present a partial list when the complete local charge index fails", async () => {
  mock.pending.mockResolvedValue({ state: "unavailable", pending: new Map() });
  expect((await GET(request())).status).toBe(503);
  mock.allowed = false;
  expect((await GET(request())).status).toBe(401);
});

it("does not fetch reservations before a search term and filters on the server", async () => {
  expect((await GET(new NextRequest("https://example.invalid/api/reservations/options"))).status).toBe(400);
  expect(mock.snapshot).not.toHaveBeenCalled();
  const response = await GET(request("SYN-OLD"));
  const body = await response.json();
  expect(body.options.map((item: { reference: string }) => item.reference)).toEqual(["SYN-OLD"]);
});

it("finds an OTA-only pending reservation by code and identifies the batch route", async () => {
  mock.snapshot.mockResolvedValue({ state: "connected", complete: true, reservations: parseStaysReservations([
    { _id: "ota-only", id: "SYN-OTA", _idlisting: "room", checkInDate: "2026-10-01", checkOutDate: "2026-10-03",
      type: "booked", guests: 1, partner: { name: "Booking.com" }, price: { currency: "BRL", _f_total: 100,
        hostingDetails: { _f_total: 100 }, extrasDetails: { _f_total: 0 } }, stats: { _f_totalPaid: 0 } },
  ]) });
  mock.pending.mockResolvedValue({ state: "connected", pending: new Map() });
  const body = await (await GET(request("SYN-OTA"))).json();
  expect(body.options).toEqual([expect.objectContaining({ reference: "SYN-OTA", pendingCents: 0, otaLodgingPending: true })]);
});

it("finds a reservation by exact Stays code even when it is absent from the collection", async () => {
  const [reservation] = parseStaysReservations([
    { _id: "outside-collection", id: "AB123", _idlisting: "room", checkInDate: "2026-09-20", checkOutDate: "2026-09-21",
      type: "booked", guests: 1, partner: { name: "Booking.com" }, price: { currency: "BRL", _f_total: 100,
        hostingDetails: { _f_total: 100 }, extrasDetails: { _f_total: 0 } }, stats: { _f_totalPaid: 0 } },
  ]);
  mock.detail.mockResolvedValue({ state: "connected", detail: { ...reservation, guestsList: [], client: { name: "Pessoa sintética" } } });
  const body = await (await GET(request("AB123"))).json();
  expect(body.options).toEqual([expect.objectContaining({ reference: "AB123", pendingCents: 0, otaLodgingPending: true })]);
  expect(mock.snapshot).toHaveBeenCalledOnce();
  expect(mock.pending).toHaveBeenCalledOnce();
});

it("finds a direct reservation with no Stays partner even before its old charge mode is refreshed", async () => {
  const [reservation] = parseStaysReservations([
    { _id: "unknown-channel", id: "CD456", _idlisting: "room", checkInDate: "2026-09-20", checkOutDate: "2026-09-21",
      type: "booked", guests: 1, price: { currency: "BRL", _f_total: 100,
        hostingDetails: { _f_total: 100 }, extrasDetails: { _f_total: 0 } }, stats: { _f_totalPaid: 0 } },
  ]);
  mock.detail.mockResolvedValue({ state: "connected", detail: { ...reservation, guestsList: [], client: null } });
  mock.charges.mockResolvedValue({ state: "connected", charges: new Map([["unknown-channel", [{
    id: "synthetic-charge", reservationExternalId: "unknown-channel", reservationReference: "CD456", listingName: "Quarto sintético",
    kind: "lodging", description: "Hospedagem", collectionMode: "unknown", amountCents: 10000, distributedCents: 0,
    competenceDate: "2026-09-21", sourceVersion: null, source: "stays", sourceKey: "synthetic", status: "active", revision: 0,
  }]]]) });
  const body = await (await GET(request("CD456"))).json();
  expect(body.options).toEqual([expect.objectContaining({ reference: "CD456", pendingCents: 10000, channelUnknown: false })]);
});

it("uses the same snapshot as the reservation list and does not require an individual Stays call for an indexed code", async () => {
  const body = await (await GET(request("SYN-C"))).json();
  expect(body.options).toEqual([expect.objectContaining({ reference: "SYN-C" })]);
  expect(mock.detail).not.toHaveBeenCalled();
});

it("recovers a missing guest name from the same Stays enrichment used by reservation search", async () => {
  mock.pending.mockResolvedValue({ state: "connected", pending: new Map() });
  mock.guests.mockResolvedValue(new Map());
  mock.visibleGuests.mockResolvedValue(new Map([["current", "Pessoa Atual Sintética"]]));
  const body = await (await GET(request("Pessoa Atual"))).json();
  expect(body.options).toEqual([expect.objectContaining({ reference: "SYN-C", guestName: "Pessoa Atual Sintética" })]);
  expect(mock.visibleGuests).toHaveBeenCalledOnce();
});

it("does not hide a second pending reservation when one guest-name match is already known", async () => {
  const [base] = parseStaysReservations([
    { _id: "current", id: "SYN-C", _idlisting: "room", checkInDate: "2026-10-01", checkOutDate: "2026-10-03",
      type: "booked", guests: 1, partner: { name: "Reserva direta" }, price: { currency: "BRL", _f_total: 100,
        hostingDetails: { _f_total: 100 }, extrasDetails: { _f_total: 0 } }, stats: { _f_totalPaid: 0 } },
  ]);
  mock.snapshot.mockResolvedValue({ state: "connected", complete: true, reservations: [
    { ...base, externalId: "first", reference: "SYN-1", primaryGuestName: "Pessoa Atual Sintética" },
    { ...base, externalId: "second", reference: "SYN-2", primaryGuestName: null },
  ] });
  mock.pending.mockResolvedValue({ state: "connected", pending: new Map() });
  mock.guests.mockResolvedValue(new Map());
  mock.visibleGuests.mockResolvedValue(new Map([["second", "Pessoa Atual Sintética"]]));
  const body = await (await GET(request("Pessoa Atual"))).json();
  expect(body.options.map((item: { reference: string }) => item.reference)).toEqual(["SYN-1", "SYN-2"]);
});

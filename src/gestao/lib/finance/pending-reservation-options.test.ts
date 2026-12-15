import { describe, expect, it } from "vitest";
import { parseStaysReservations } from "@/gestao/lib/integrations/stays/stays-contract";
import type { StayCharge } from "./receipt-distributions";
import { includeHistoricalPendingReservations, pendingReservationOptions } from "./pending-reservation-options";

const rows = parseStaysReservations([
  { _id: "direct", id: "QA-D", _idlisting: "room-1", checkInDate: "2026-09-20", checkOutDate: "2026-09-23", type: "booked", guests: 1,
    partner: { name: "Reserva direta" }, price: { currency: "BRL", _f_total: 200, hostingDetails: { _f_total: 200 }, extrasDetails: { _f_total: 0 } }, stats: { _f_totalPaid: 0 } },
  { _id: "ota", id: "QA-O", _idlisting: "room-2", checkInDate: "2026-09-22", checkOutDate: "2026-09-25", type: "booked", guests: 1,
    partner: { name: "Booking.com" }, price: { currency: "BRL", _f_total: 300, hostingDetails: { _f_total: 250 }, extrasDetails: { _f_total: 50 } }, stats: { _f_totalPaid: 0 } },
]);
const charge = (kind: StayCharge["kind"], amountCents: number, distributedCents: number, mode: StayCharge["collectionMode"]): StayCharge => ({
  id: `${kind}-${mode}`, reservationExternalId: "direct", reservationReference: "QA-D", listingName: "Quarto sintético",
  kind, description: "Sintético", collectionMode: mode, amountCents, distributedCents, competenceDate: "2026-09-23",
  sourceVersion: null, source: "stays", status: "active", revision: 0,
});

describe("reservation choices for distribution", () => {
  it("shows an unprepared direct reservation and only the direct extras of an OTA", () => {
    const options = pendingReservationOptions(rows, new Map(), new Map(), new Map([["direct", "Hóspede Sintético"]]));
    expect(options).toEqual(expect.arrayContaining([
      expect.objectContaining({ reference: "QA-D", guestName: "Hóspede Sintético", checkInDate: "2026-09-20", pendingCents: 20000 }),
      expect.objectContaining({ reference: "QA-O", pendingCents: 5000, otaLodgingPending: true }),
    ]));
  });
  it("marks OTA lodging as batch-only without offering it for direct distribution", () => {
    const charges = new Map<string, StayCharge[]>([
      ["direct", [charge("lodging", 20000, 20000, "direct")]],
      ["ota", [{ ...charge("lodging", 25000, 0, "ota"), id: "ota-lodging", reservationExternalId: "ota", reservationReference: "QA-O" },
        { ...charge("extra", 5000, 5000, "direct"), id: "ota-extra", reservationExternalId: "ota", reservationReference: "QA-O" }]],
    ]);
    expect(pendingReservationOptions(rows, charges, new Map(), new Map())).toEqual([
      expect.objectContaining({ reference: "QA-O", pendingCents: 0, otaLodgingPending: true }),
    ]);
  });
  it("keeps partial consumption outstanding without counting a paid Stays charge again", () => {
    const charges = new Map([["direct", [charge("lodging", 20000, 20000, "direct"), { ...charge("consumption", 3000, 1200, "direct"), source: "manual" as const }]]]);
    expect(pendingReservationOptions([rows[0]], charges, new Map(), new Map())[0].pendingCents).toBe(1800);
  });
  it("keeps an OTA reservation with only lodging outstanding visible as batch-only", () => {
    const otaOnly = { ...rows[1], externalId: "ota-only", reference: "SYN-OTA", extrasCents: 0, grossCents: 25000, hostingCents: 25000 };
    expect(pendingReservationOptions([otaOnly], new Map(), new Map(), new Map())).toEqual([
      expect.objectContaining({ reference: "SYN-OTA", pendingCents: 0, otaLodgingPending: true }),
    ]);
  });
  it("does not present received OTA lodging as pending merely because the commission was deducted", () => {
    const received = { ...charge("lodging", 25000, 22000, "ota"), reservationExternalId: "ota", reservationReference: "QA-O",
      settlement: { batchId: "synthetic", title: "Lote sintético", status: "received" as const,
        sourceCents: 25000, grossCents: 25000, commissionCents: 3000, netCents: 22000 } };
    const extra = { ...charge("extra", 5000, 5000, "direct"), reservationExternalId: "ota", reservationReference: "QA-O" };
    expect(pendingReservationOptions([rows[1]], new Map([["ota", [received, extra]]]), new Map(), new Map())).toEqual([]);
  });
  it("points to the open lot that already holds the lodging", () => {
    const inLot = { ...charge("lodging", 25000, 0, "ota"), reservationExternalId: "ota", reservationReference: "QA-O",
      settlement: { batchId: "lot-1", title: "Lote sintético", status: "open" as const, sourceCents: 25000, grossCents: 25000, commissionCents: 3000, netCents: 22000 } };
    expect(pendingReservationOptions([rows[1]], new Map([["ota", [inLot]]]), new Map(), new Map())[0]).toMatchObject({ otaLodgingPending: true, batchId: "lot-1" });
    expect(pendingReservationOptions([rows[1]], new Map(), new Map(), new Map())[0]).not.toHaveProperty("batchId");
  });
  it("uses the reservation channel when an older OTA lodging charge has a legacy collection mode", () => {
    const legacy = { ...charge("lodging", 25000, 0, "direct"), reservationExternalId: "ota", reservationReference: "QA-O" };
    expect(pendingReservationOptions([rows[1]], new Map([["ota", [legacy]]]), new Map(), new Map())).toEqual([
      expect.objectContaining({ reference: "QA-O", pendingCents: 5000, otaLodgingPending: true }),
    ]);
  });
  it("offers every locally pending direct reservation outside the current Stays window", () => {
    const current = pendingReservationOptions(rows, new Map(), new Map(), new Map());
    const historical = new Map([
      ["older-1", { reference: "OLD-1", pendingCents: 1200 }],
      ["older-2", { reference: "OLD-2", pendingCents: 3400 }],
      ["direct", { reference: "QA-D", pendingCents: 20000 }],
    ]);
    const merged = includeHistoricalPendingReservations(current, new Set(rows.map(row => row.externalId)), historical,
      new Map([["older-1", "Hóspede sintético anterior"]]));
    expect(merged).toHaveLength(current.length + 2);
    expect(merged).toContainEqual({ reference: "OLD-1", guestName: "Hóspede sintético anterior",
      checkInDate: null, checkOutDate: null, pendingCents: 1200, otaLodgingPending: false, channelUnknown: false });
    expect(merged).toContainEqual(expect.objectContaining({ reference: "OLD-2", pendingCents: 3400 }));
  });
  it("rejects conflicting historical references instead of hiding a pending balance", () => {
    const current = pendingReservationOptions(rows, new Map(), new Map(), new Map());
    expect(() => includeHistoricalPendingReservations(current, new Set(),
      new Map([["other-id", { reference: "QA-D", pendingCents: 100 }]]), new Map())).toThrow("RESERVATION_REFERENCE_CONFLICT");
  });
  it("keeps an old unknown charge searchable after no-partner reservations become direct", () => {
    const directWithoutPartner = { ...rows[0], originName: null };
    const lodging = { ...charge("lodging", 20000, 0, "unknown") };
    expect(pendingReservationOptions([directWithoutPartner], new Map([["direct", [lodging]]]), new Map(), new Map())).toEqual([
      expect.objectContaining({ reference: "QA-D", pendingCents: 20000, otaLodgingPending: false, channelUnknown: false }),
    ]);
  });
  it("does not offer an old OTA charge as a direct balance merely because its source changed", () => {
    const directWithoutPartner = { ...rows[0], originName: null };
    const lodging = { ...charge("lodging", 20000, 0, "ota") };
    expect(pendingReservationOptions([directWithoutPartner], new Map([["direct", [lodging]]]), new Map(), new Map())).toEqual([]);
  });
  it("keeps a named but unsupported partner under review", () => {
    const unsupported = { ...rows[0], originName: "Canal sem regra" };
    expect(pendingReservationOptions([unsupported], new Map(), new Map(), new Map())).toEqual([
      expect.objectContaining({ reference: "QA-D", pendingCents: 0, channelUnknown: true }),
    ]);
  });
});

import { expect, it } from "vitest";
import type { PriceBook } from "./reservation-pricing";
import type { StayCharge } from "./receipt-distributions";
import { reservationSettlementFlow } from "./reservation-settlement-flow";

const book: PriceBook = { items: [
  { id: "lodging", kind: "lodging", description: "Hospedagem", amountCents: 9000, competenceDate: "2026-09-23", source: "stays" },
  { id: "extra", kind: "extra", description: "Extra", amountCents: 1000, competenceDate: "2026-09-23", source: "stays" },
], totalCents: 10000, revision: 0, sourceKey: "synthetic", sourceTotalCents: 10000 };
const consumption = [{ kind: "consumption", status: "active", amountCents: 2000 }] as StayCharge[];
it("shows lodging, included extras, direct consumption and suggested OTA commission without double counting", () => {
  expect(reservationSettlementFlow(book, consumption, "ota", "booking", 1500)).toMatchObject({
    lodgingCents: 9000, extrasCents: 1000, sourceCents: 9000, directCents: 3000, consumptionCents: 2000,
    commissionOrigin: "stays", grossCents: 9000, otaNetCents: 7500, expectedCents: 10500, batchStatus: null,
  });
});
it("uses the saved batch commission, not the earlier Stays suggestion", () => {
  const lodging = { kind: "lodging", status: "active", settlement: { commissionCents: 1800, sourceCents: 9000, grossCents: 9000, netCents: 7200, status: "open" } } as StayCharge;
  expect(reservationSettlementFlow(book, [lodging, ...consumption], "ota", "booking", 1500)).toMatchObject({ commissionOrigin: "batch", commissionCents: 1800, otaNetCents: 7200, expectedCents: 10200, staleBatch: false });
  expect(reservationSettlementFlow({ ...book, items: [{ ...book.items[0], amountCents: 10000 }, book.items[1]], totalCents: 11000 }, [lodging, ...consumption], "ota", "booking", 1500)).toMatchObject({ otaNetCents: 7200, staleBatch: true });
  expect(reservationSettlementFlow(book, [lodging, ...consumption], "ota", "booking", 1500,
    { commissionCents: 1200, lodgingCents: 9000, channel: "booking", revision: 1 })).toMatchObject({ commissionOrigin: "batch", commissionCents: 1800 });
});
it("keeps automatic batches with missing commission visibly unresolved", () => {
  const lodging = { kind: "lodging", status: "active", settlement: { commissionCents: 0, commissionConfirmed: false,
    sourceCents: 9000, grossCents: 9000, netCents: 9000, status: "open" } } as StayCharge;
  expect(reservationSettlementFlow(book, [lodging], "ota", "booking", 1500)).toMatchObject({
    commissionCents: null, commissionOrigin: "missing", otaNetCents: null, expectedCents: null,
  });
  expect(reservationSettlementFlow(book, [lodging], "ota", "expedia", null)).toMatchObject({
    commissionCents: null, grossCents: null, otaNetCents: 9000, expectedCents: 10000,
  });
});
it("uses a manually saved commission before the lot and blocks stale previews", () => {
  const manual = { commissionCents: 1800, lodgingCents: 9000, channel: "booking" as const, revision: 1 };
  expect(reservationSettlementFlow(book, consumption, "ota", "booking", 1500, manual)).toMatchObject({
    commissionOrigin: "manual", commissionCents: 1800, otaNetCents: 7200, expectedCents: 10200,
  });
  const changed = { ...book, items: [{ ...book.items[0], amountCents: 10000 }, book.items[1]], totalCents: 11000 };
  expect(reservationSettlementFlow(changed, consumption, "ota", "booking", 1500, manual)).toMatchObject({
    commissionOrigin: "stale", commissionCents: null, otaNetCents: null, expectedCents: null, staleCommission: true,
  });
  expect(reservationSettlementFlow(book, consumption, "ota", "booking", 1500, manual, false)).toMatchObject({
    commissionOrigin: "unavailable", commissionCents: null, expectedCents: null,
  });
});
it("Expedia: a comissão dá a hospedagem e o ISS, e o líquido da Stays não muda", () => {
  expect(reservationSettlementFlow(book, consumption, "ota", "expedia", 1500)).toMatchObject({ grossCents: 10071, issCents: 429, otaNetCents: 9000, expectedCents: 12000 });
  expect(reservationSettlementFlow(book, consumption, "ota", "expedia", null)).toMatchObject({ grossCents: null, issCents: null, otaNetCents: 9000, expectedCents: 12000 });
});
it("keeps unknown and invalid commissions unresolved", () => {
  expect(reservationSettlementFlow(book, consumption, "ota", "booking", null).expectedCents).toBeNull();
  expect(reservationSettlementFlow(book, consumption, "ota", "booking", 10000).expectedCents).toBeNull();
  expect(reservationSettlementFlow(book, consumption, "unknown", null, 1000).expectedCents).toBeNull();
  expect(reservationSettlementFlow(book, consumption, "direct", null, null).expectedCents).toBe(12000);
});
it("does not present an undifferentiated Stays base as pure lodging", () => {
  const combined = { ...book, items: [{ ...book.items[0], id: "stays-total", description: "Hospedagem e extras · total Stays (composição indisponível)", amountCents: 10000 }] };
  expect(reservationSettlementFlow(combined, [], "direct", null, null)).toMatchObject({ undifferentiatedStaysBase: true, lodgingCents: 10000, extrasCents: 0 });
});

import { describe, expect, it } from "vitest";
import { parseStaysReservations } from "@/gestao/lib/integrations/stays/stays-contract";
import { chargeBalance, distributionBalance, parseDistributionInput, parseImportedConsumptionEditInput, parseManualConsumptionInput, staysChargeSnapshot } from "./receipt-distributions";
const id = "99000000-0000-4000-8000-000000000001";
const reservation = parseStaysReservations([{ _id: "synthetic", id: "QA-1", _idlisting: "suite-1", checkInDate: "2026-09-20", checkOutDate: "2026-09-23", type: "booked", guests: 1,
  partner: { name: "Booking.com" }, price: { currency: "BRL", _f_total: 1100, hostingDetails: { _f_total: 1000 }, extrasDetails: { _f_total: 100 } }, stats: { _f_totalPaid: 400 } }])[0];
describe("single receipt and stay charges", () => {
  it("passes the Stays composition for lodging and direct extras without adding payment events", () => {
    const snapshot = staysChargeSnapshot(reservation, "Synthetic suite", "2026-09-23T12:00:00Z");
    expect(snapshot).toMatchObject({ source_key: "reservation:synthetic", amount_cents: 110000, lodging_cents: 100000, extras_cents: 10000, collection_mode: "ota", competence_date: "2026-09-23" });
    expect(staysChargeSnapshot({ ...reservation, paidCents: 90000 }, "Synthetic suite", "2026-09-23T12:00:00Z").amount_cents).toBe(110000);
  });
  it.each(["canceled", "blocked", "maintenance"] as const)("does not prepare %s as a new lodging charge", status => {
    expect(() => staysChargeSnapshot({ ...reservation, status }, "Synthetic", "2026-09-23T12:00:00Z")).toThrow();
  });
  it("does not fabricate BRL or zero charges", () => {
    expect(() => staysChargeSnapshot({ ...reservation, currency: "USD" }, "Synthetic", "2026-09-23T12:00:00Z")).toThrow();
    expect(() => staysChargeSnapshot({ ...reservation, grossCents: 0 }, "Synthetic", "2026-09-23T12:00:00Z")).toThrow();
  });
  it("treats an absent Stays partner as direct but keeps unrecognized partners under review", () => {
    expect(staysChargeSnapshot({ ...reservation, originName: null }, "Synthetic", "2026-09-23T12:00:00Z").collection_mode).toBe("direct");
    expect(staysChargeSnapshot({ ...reservation, originName: "Canal sem regra" }, "Synthetic", "2026-09-23T12:00:00Z").collection_mode).toBe("unknown");
  });
  const input = { expectedVersion: 0, requestId: id, items: [{ chargeId: id, amountCents: 100 }], reason: "Synthetic" };
  it("accepts partial distribution and a complete reversal", () => {
    expect(parseDistributionInput(input)).toEqual(input);
    expect(parseDistributionInput({ ...input, items: [] })).not.toBeNull();
    expect(distributionBalance(2000, [{ amountCents: 500 }, { amountCents: 700 }])).toEqual({ distributedCents: 1200, remainingCents: 800 });
  });
  it.each([0, -1, 1.5, Number.MAX_SAFE_INTEGER + 1, "100", NaN])("rejects invalid cents %s", amountCents => {
    expect(parseDistributionInput({ ...input, items: [{ chargeId: id, amountCents }] })).toBeNull();
  });
  it("rejects duplicate targets, unknown version and missing reason", () => {
    expect(parseDistributionInput({ ...input, items: [...input.items, ...input.items] })).toBeNull();
    expect(parseDistributionInput({ ...input, expectedVersion: -1 })).toBeNull();
    expect(parseDistributionInput({ ...input, reason: "" })).toBeNull();
  });
  it("distinguishes direct partial settlement from pending OTA commission", () => {
    expect(chargeBalance({ amountCents: 1000, distributedCents: 400, collectionMode: "direct" })).toEqual({ remainingCents: 600, status: "partial" });
    expect(chargeBalance({ amountCents: 1000, distributedCents: 1000, collectionMode: "direct" }).status).toBe("paid");
    expect(chargeBalance({ amountCents: 1000, distributedCents: 1000, collectionMode: "ota" }).status).toBe("awaiting_settlement");
  });
  const product = "0f0e0d0c-0b0a-4908-8706-050403020100";
  const consumption = { chargeId: null, expectedRevision: null, requestId: id, competenceDate: "2026-09-23", cancel: false,
    items: [{ category: "minibar", productId: product, quantity: 2, unitCents: 600 }] };
  it("consumo à mão: só produtos do cardápio com quantidade; descrição e valor só na exclusão", () => {
    expect(parseManualConsumptionInput(consumption)).toEqual({ ...consumption, description: "", amountCents: 0 });
    expect(parseManualConsumptionInput({ ...consumption, competenceDate: "2026-02-30" })).toBeNull();
    // Sem produtos, produto repetido, quantidade torta ou id que não é de produto: recusa.
    for (const items of [undefined, [], [consumption.items[0], consumption.items[0]], [{ ...consumption.items[0], quantity: 0 }],
      [{ ...consumption.items[0], quantity: 1.5 }], [{ ...consumption.items[0], productId: "item-1" }], [{ ...consumption.items[0], category: "spa" }]])
      expect(parseManualConsumptionInput({ ...consumption, items })).toBeNull();
    // O texto livre antigo (descrição e valor) não lança mais consumo.
    expect(parseManualConsumptionInput({ chargeId: null, expectedRevision: null, requestId: id, description: "Synthetic minibar", amountCents: 1500, competenceDate: "2026-09-23", cancel: false })).toBeNull();
    expect(parseManualConsumptionInput({ ...consumption, cancel: true })).toBeNull();
    const cancel = { chargeId: id, expectedRevision: 1, requestId: id, competenceDate: "2026-09-23", cancel: true, description: "Synthetic", amountCents: 1500 };
    expect(parseManualConsumptionInput(cancel)).toEqual({ ...cancel, items: [] });
    expect(parseManualConsumptionInput({ ...cancel, amountCents: 0 })).toBeNull();
  });
  it("validates audited local corrections item by item in cents", () => {
    const edit = { chargeId: id, expectedRevision: 2, requestId: id, competenceDate: "2026-09-23",
      reason: "Correção conferida com a conta", items: [{ id: "item-1", category: "minibar", description: "Água", quantity: 2, totalCents: 1200 }] };
    expect(parseImportedConsumptionEditInput(edit)).toEqual(edit);
    expect(parseImportedConsumptionEditInput({ ...edit, items: [...edit.items, edit.items[0]] })).toBeNull();
    expect(parseImportedConsumptionEditInput({ ...edit, items: [{ ...edit.items[0], totalCents: 0 }] })).toBeNull();
    expect(parseImportedConsumptionEditInput({ ...edit, reason: "curto" })).toBeNull();
    expect(parseImportedConsumptionEditInput({ ...edit, items: [{ ...edit.items[0], quantity: 1.5 }] })).toBeNull();
  });
});

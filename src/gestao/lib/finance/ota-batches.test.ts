import { describe, it, expect } from "vitest";
import { batchAmounts, batchTotals, parseBatchInput, batchError } from "./ota-batches";
const base = { id: null, requestId: "98000000-0000-4000-8000-000000000001", expectedVersion: 0, action: "save", title: "Synthetic batch", channel: "booking", expectedDate: null, items: [{ reference: "QA-A", commissionCents: 100, sourceCents: 10000 }], reason: "Synthetic operation" };
describe("manual OTA batches", () => {
  it("deducts commission once for gross-source OTAs", () => { for (const channel of ["booking", "airbnb", "decolar"] as const) expect(batchAmounts(10000, 1500, channel)).toEqual({ grossCents: 10000, netCents: 8500, issCents: 0 }); });
  // Valores de repasses reais da Expedia: líquido da Stays, comissão informada e hospedagem cheia.
  it.each([[453667, 88510, 520575], [507564, 99008, 582400], [329426, 64260, 378000], [256221, 49980, 294000], [48804, 9520, 56000], [148244, 28916, 170100]])(
    "Expedia: do líquido %s e da comissão saem a hospedagem e o ISS", (net, commission, gross) => {
      const amounts = batchAmounts(net, commission, "expedia");
      expect(amounts.netCents).toBe(net);
      expect(amounts.grossCents - commission + amounts.issCents).toBe(net);
      expect(Math.abs(amounts.grossCents - gross)).toBeLessThanOrEqual(3);
    });
  it("Expedia: sem comissão o ISS já sai do líquido", () => expect(batchAmounts(10500, 0, "expedia")).toEqual({ grossCents: 10000, netCents: 10500, issCents: 500 }));
  it("totals derive from items", () => expect(batchTotals([{ gross_cents: 10000, commission_cents: 1500, net_cents: 8500 }, { gross_cents: 20000, commission_cents: 2000, net_cents: 18000 }])).toEqual({ gross: 30000, commission: 3500, net: 26500, iss: 0 }));
  it("o ISS não soma ao repasse: já está dentro do líquido", () => expect(batchTotals([{ gross_cents: 11500, commission_cents: 1500, net_cents: 10500, iss_cents: 500 }, { gross_cents: 5000, commission_cents: 0, net_cents: 5000 }])).toEqual({ gross: 16500, commission: 1500, net: 15500, iss: 500 }));
  it("ignora o ISS que uma tela antiga ainda envie", () => expect(parseBatchInput({ ...base, channel: "expedia", items: [{ ...base.items[0], issCents: 50 }] })!.items[0]).not.toHaveProperty("issCents"));
  it.each([-1, NaN, 1.1, 10000, Number.MAX_SAFE_INTEGER])("rejects invalid commissions %s", amount => expect(() => batchAmounts(10000, amount, "booking")).toThrow());
  it("requires explicit commission and stable request", () => { expect(parseBatchInput(base)).not.toBeNull(); expect(parseBatchInput({ ...base, items: [{ reference: "QA-A" }] })).toBeNull(); expect(parseBatchInput({ ...base, requestId: "bad" })).toBeNull(); });
  it("rejects duplicate reservation, invalid channel, date and overlong list", () => { expect(parseBatchInput({ ...base, items: [...base.items, ...base.items] })).toBeNull(); expect(parseBatchInput({ ...base, channel: "toString" })).toBeNull(); expect(parseBatchInput({ ...base, expectedDate: "2026-02-30" })).toBeNull(); expect(parseBatchInput({ ...base, items: Array.from({ length: 51 }, (_, i) => ({ reference: `QA-${i}`, commissionCents: 0 })) })).toBeNull(); });
  it("always creates a batch receipt and requires actual date/account", () => { const receive = { ...base, id: base.requestId, action: "receive", receiptId: null, account: "Synthetic bank", effectiveDate: "2026-09-23" }; expect(parseBatchInput(receive)).not.toBeNull(); expect(parseBatchInput({ ...receive, effectiveDate: "2026-02-30" })).toBeNull(); expect(parseBatchInput({ ...receive, receiptId: base.requestId })).toBeNull(); expect(parseBatchInput({ ...receive, account: "" })).toBeNull(); });
  it("explains guards without raw DB payload", () => { expect(batchError("BATCH_LOCKED")).toContain("Lotes"); expect(batchError("BATCH_REOPEN_RECEIPT")).toContain("Reabra"); expect(batchError("secret payload")).not.toContain("secret"); });
});

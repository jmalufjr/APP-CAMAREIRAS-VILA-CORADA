import { describe, it, expect } from "vitest";
import { batchAmounts, batchTotals, parseBatchInput, batchError } from "./ota-batches";
const base = { id: null, requestId: "98000000-0000-4000-8000-000000000001", expectedVersion: 0, action: "save", title: "Synthetic batch", channel: "booking", expectedDate: null, items: [{ reference: "QA-A", commissionCents: 100, sourceCents: 10000 }], reason: "Synthetic operation" };
describe("manual OTA batches", () => {
  it("deducts commission once for gross-source OTAs", () => { for (const channel of ["booking", "airbnb", "decolar"] as const) expect(batchAmounts(10000, 1500, channel)).toEqual({ grossCents: 10000, netCents: 8500, transferCents: 8500 }); });
  it("reconstructs Expedia gross without deducting net again", () => expect(batchAmounts(8500, 1500, "expedia")).toEqual({ grossCents: 10000, netCents: 8500, transferCents: 8500 }));
  it("adds Expedia ISS to the net: transfer = net + ISS", () => expect(batchAmounts(8500, 1500, "expedia", 425)).toEqual({ grossCents: 10000, netCents: 8500, transferCents: 8925 }));
  it.each([-1, 1.5, NaN])("rejects invalid ISS %s", iss => expect(() => batchAmounts(8500, 1500, "expedia", iss)).toThrow());
  it("accepts ISS only on Expedia", () => { expect(() => batchAmounts(10000, 1500, "booking", 100)).toThrow(); expect(batchAmounts(10000, 1500, "booking", 0).transferCents).toBe(8500); });
  it("totals derive from items", () => expect(batchTotals([{ gross_cents: 10000, commission_cents: 1500, net_cents: 8500 }, { gross_cents: 20000, commission_cents: 2000, net_cents: 18000 }])).toEqual({ gross: 30000, commission: 3500, net: 26500, iss: 0, transfer: 26500 }));
  it("totals add ISS to the transfer", () => expect(batchTotals([{ gross_cents: 10000, commission_cents: 1500, net_cents: 8500, iss_cents: 425 }, { gross_cents: 5000, commission_cents: 0, net_cents: 5000 }])).toMatchObject({ net: 13500, iss: 425, transfer: 13925 }));
  it("keeps ISS optional on save and refuses it outside Expedia", () => {
    expect(parseBatchInput(base)!.items[0]).not.toHaveProperty("issCents");
    expect(parseBatchInput({ ...base, items: [{ ...base.items[0], issCents: 0 }] })!.items[0].issCents).toBe(0);
    expect(parseBatchInput({ ...base, items: [{ ...base.items[0], issCents: 50 }] })).toBeNull();
    expect(parseBatchInput({ ...base, channel: "expedia", items: [{ ...base.items[0], issCents: 50 }] })!.items[0].issCents).toBe(50);
    expect(parseBatchInput({ ...base, channel: "expedia", items: [{ ...base.items[0], issCents: -1 }] })).toBeNull();
  });
  it.each([-1, NaN, 1.1, 10000, Number.MAX_SAFE_INTEGER])("rejects invalid commissions %s", amount => expect(() => batchAmounts(10000, amount, "booking")).toThrow());
  it("requires explicit commission and stable request", () => { expect(parseBatchInput(base)).not.toBeNull(); expect(parseBatchInput({ ...base, items: [{ reference: "QA-A" }] })).toBeNull(); expect(parseBatchInput({ ...base, requestId: "bad" })).toBeNull(); });
  it("rejects duplicate reservation, invalid channel, date and overlong list", () => { expect(parseBatchInput({ ...base, items: [...base.items, ...base.items] })).toBeNull(); expect(parseBatchInput({ ...base, channel: "toString" })).toBeNull(); expect(parseBatchInput({ ...base, expectedDate: "2026-02-30" })).toBeNull(); expect(parseBatchInput({ ...base, items: Array.from({ length: 51 }, (_, i) => ({ reference: `QA-${i}`, commissionCents: 0 })) })).toBeNull(); });
  it("always creates a batch receipt and requires actual date/account", () => { const receive = { ...base, id: base.requestId, action: "receive", receiptId: null, account: "Synthetic bank", effectiveDate: "2026-09-23" }; expect(parseBatchInput(receive)).not.toBeNull(); expect(parseBatchInput({ ...receive, effectiveDate: "2026-02-30" })).toBeNull(); expect(parseBatchInput({ ...receive, receiptId: base.requestId })).toBeNull(); expect(parseBatchInput({ ...receive, account: "" })).toBeNull(); });
  it("explains guards without raw DB payload", () => { expect(batchError("BATCH_LOCKED")).toContain("Lotes"); expect(batchError("BATCH_REOPEN_RECEIPT")).toContain("Reabra"); expect(batchError("secret payload")).not.toContain("secret"); });
});

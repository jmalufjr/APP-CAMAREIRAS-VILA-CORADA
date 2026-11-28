import { describe, expect, it } from "vitest";
import { parseStaysExtras } from "./stays-extras";

describe("Stays extras", () => {
  it("itemizes fees, service totals and discounts once, in integer cents", () => {
    const result = parseStaysExtras({ _f_total: 125.5, fees: [{ name: "Taxa sintética", _f_val: 30 }],
      extraServices: [{ _id: "line-1", _msname: { pt_BR: "Serviço sintético" }, _f_unitPrice: 50, _i_unitCount: 2, _f_val: 100 }],
      discounts: [{ name: "Desconto sintético", _f_val: 4.5 }] });
    expect(result).toMatchObject({ totalCents: 12550, itemsTotalCents: 12550, differenceCents: 0, state: "available" });
    expect(result.items.map(item => item.amountCents)).toEqual([3000, 10000, -450]);
    expect(result.items[1]).toMatchObject({ quantity: 2, name: "Serviço sintético" });
  });
  it.each([10, -10])("normalizes signed discounts without subtracting twice (%s)", amount => {
    expect(parseStaysExtras({ _f_total: -10, fees: [], extraServices: [], discounts: [{ _f_val: amount }] })).toMatchObject({ totalCents: -1000, itemsTotalCents: -1000, differenceCents: 0 });
  });
  it("keeps unknown distinct from an empty verified extra section", () => {
    expect(parseStaysExtras(undefined)).toMatchObject({ totalCents: null, itemsTotalCents: null, state: "unavailable" });
    expect(parseStaysExtras({ _f_total: 0, fees: [], extraServices: [], discounts: [] })).toMatchObject({ totalCents: 0, itemsTotalCents: 0, state: "available" });
  });
  it("preserves source total and valid lines if one amount is invalid", () => {
    const result = parseStaysExtras({ _f_total: 100, fees: [], extraServices: [{ _f_val: 50 }, { _f_val: "50" }, null], discounts: [] });
    expect(result).toMatchObject({ totalCents: 10000, itemsTotalCents: null, state: "partial" });
    expect(result.items.map(item => item.amountCents)).toEqual([5000, null]);
  });
  it("reports an item mismatch instead of replacing the source subtotal", () => {
    expect(parseStaysExtras({ _f_total: 100, fees: [{ _f_val: 90 }], extraServices: [], discounts: [] })).toMatchObject({ totalCents: 10000, itemsTotalCents: 9000, differenceCents: 1000 });
  });
  it("uses endpoint lines as replacement, not additional copies of embedded services", () => {
    const source = { _f_total: 100, fees: [], discounts: [], extraServices: [{ _id: "line", _f_val: 100 }] };
    const result = parseStaysExtras(source, [{ _id: "line", _f_val: 100 }]);
    expect(result.items).toHaveLength(1);
    expect(result.itemsTotalCents).toBe(10000);
  });
  it("deduplicates line IDs, not reusable extra definitions", () => {
    const a = { _id: "a", _idextra: "same-service", _f_val: 50 };
    const b = { _id: "b", _idextra: "same-service", _f_val: 50 };
    const result = parseStaysExtras({ _f_total: 100, fees: [], discounts: [], extraServices: [a, a, b] });
    expect(result.items).toHaveLength(2);
    expect(result.differenceCents).toBe(0);
    expect(parseStaysExtras({ fees: [], discounts: [], extraServices: [a, { ...a, _f_val: 51 }] }).state).toBe("partial");
  });
});

import { describe, expect, it } from "vitest";
import { parsePricingInput, pricingSourceKey, pricingTotal, sourcePriceBook } from "./reservation-pricing";
const source = { grossCents: 11000, hostingCents: 10000, extrasCents: 1000, currency: "BRL", checkOutDate: "2026-09-23" };
const input = { items: sourcePriceBook(source).items, expectedRevision: 0, sourceKey: pricingSourceKey(source), requestId: "98000000-0000-4000-8000-000000000001", reason: "Synthetic change" };
describe("reservation local composition", () => {
  it("partitions source totals without counting extras twice", () => { const book = sourcePriceBook(source); expect(book.items).toHaveLength(2); expect(pricingTotal(book.items)).toBe(11000); });
  it("does not invent a breakdown when source is incomplete", () => { const book = sourcePriceBook({ ...source, hostingCents: null }); expect(book.items).toHaveLength(1); expect(book.items[0].description).toContain("composição indisponível"); expect(book.totalCents).toBe(11000); });
  it("preserves authoritative total when subtotals disagree", () => { expect(pricingTotal(sourcePriceBook({ ...source, extrasCents: 500 }).items)).toBe(11000); });
  it("uses complete extras, including a signed discount", () => {
    const book = sourcePriceBook({ ...source, extrasBreakdown: { state: "available", servicesAvailable: true, totalCents: 1000, itemsTotalCents: 1000, differenceCents: 0, items: [{ externalId: "a", kind: "fee", name: "Synthetic fee", amountCents: 1500, quantity: 1 }, { externalId: "b", kind: "discount", name: "Synthetic discount", amountCents: -500, quantity: 1 }] } });
    expect(book.items).toHaveLength(3); expect(pricingTotal(book.items)).toBe(11000); expect(parsePricingInput({ ...input, items: book.items })).not.toBeNull();
  });
  it("accepts an empty composition as an explicit full removal", () => { expect(parsePricingInput({ ...input, items: [] })?.items).toEqual([]); });
  it.each([NaN, 0.1, Number.MAX_SAFE_INTEGER + 1, "100"])("rejects invalid cents %s", amountCents => { expect(parsePricingInput({ ...input, items: [{ ...input.items[0], amountCents }] })).toBeNull(); });
  it("rejects a negative lodging item, invalid dates and duplicate identities", () => {
    expect(parsePricingInput({ ...input, items: [{ ...input.items[0], amountCents: -1 }] })).toBeNull();
    expect(parsePricingInput({ ...input, items: [{ ...input.items[0], competenceDate: "2026-02-30" }] })).toBeNull();
    expect(parsePricingInput({ ...input, items: [input.items[0], input.items[0]] })).toBeNull();
  });
  it("rejects a negative or overflowing composition", () => {
    expect(parsePricingInput({ ...input, items: [{ ...input.items[1], amountCents: -1 }] })).toBeNull();
    expect(parsePricingInput({ ...input, items: input.items.map(i => ({ ...i, amountCents: Number.MAX_SAFE_INTEGER })) })).toBeNull();
  });
});

import { describe, expect, it } from "vitest";
import type { OtaBatch } from "./ota-batches";
import { DEFAULT_FILTERS, batchMatches, batchNetKnown, sortBatches, summarizeBatches, tabCounts } from "./ota-batch-filters";

const line = (reference: string, net: number, confirmed = true) => ({ charge_id: `c-${reference}`, reference, listing: "Suíte 03", source_cents: net, gross_cents: net, commission_cents: 0, net_cents: net, commission_confirmed: confirmed });
const batch = (id: string, channel: OtaBatch["channel"], expected: string | null, items = [line(`R${id}`, 10_000)], title = `Lote ${id}`): OtaBatch => ({
  id, title, channel, automation_key: null, expected_date: expected, status: "open", version: 1, receipt_id: null, receipt_created: false, receipt: null, items, history: [],
});
const today = "2026-12-14";
const list = [
  batch("1", "booking", "2026-12-01"),
  batch("2", "expedia", "2026-04-25", [line("HT01J", 453_667, false)], "Expedia · check-outs 2026-03-26"),
  batch("3", "airbnb", "2027-01-05", [line("AB22K", 20_000)]),
  batch("4", "booking", null, [line("BK09Á", 5_000)]),
];

describe("lotes: abas por OTA e filtros", () => {
  it("separa por OTA e conta cada aba respeitando os demais filtros", () => {
    expect(list.filter(b => batchMatches(b, { ...DEFAULT_FILTERS, tab: "booking" }, today)).map(b => b.id)).toEqual(["1", "4"]);
    expect(tabCounts(list, DEFAULT_FILTERS, today)).toMatchObject({ all: 4, booking: 2, expedia: 1, airbnb: 1, decolar: 0 });
    expect(tabCounts(list, { ...DEFAULT_FILTERS, tab: "airbnb", due: "overdue" }, today)).toMatchObject({ all: 2, booking: 1, expedia: 1, airbnb: 0 });
  });

  it("busca por reserva, título e OTA sem diferenciar acentos nem maiúsculas", () => {
    const ids = (query: string) => list.filter(b => batchMatches(b, { ...DEFAULT_FILTERS, query }, today)).map(b => b.id);
    expect(ids("ht01j")).toEqual(["2"]);
    expect(ids("bk09a")).toEqual(["4"]);
    expect(ids("expedia 2026-03")).toEqual(["2"]);
    expect(ids("suite 03")).toHaveLength(4);
  });

  it("filtra por prazo e intervalo de vencimento", () => {
    const ids = (filters: Partial<typeof DEFAULT_FILTERS>) => list.filter(b => batchMatches(b, { ...DEFAULT_FILTERS, ...filters }, today)).map(b => b.id);
    expect(ids({ due: "overdue" })).toEqual(["1", "2"]);
    expect(ids({ due: "next30" })).toEqual(["3"]);
    expect(ids({ due: "noDate" })).toEqual(["4"]);
    expect(ids({ due: "commission" })).toEqual(["2"]);
    expect(ids({ from: "2026-11-01", to: "2026-12-31" })).toEqual(["1"]);
  });

  it("ordena e resume; o líquido da Expedia vale mesmo com comissão a conferir", () => {
    expect(sortBatches(list, "due-asc").map(b => b.id)).toEqual(["2", "1", "3", "4"]);
    expect(sortBatches(list, "net-desc")[0].id).toBe("2");
    expect(batchNetKnown(list[1])).toBe(true);
    expect(batchNetKnown(batch("9", "booking", null, [line("X", 1, false)]))).toBe(false);
    expect(summarizeBatches(list, today)).toEqual({ count: 4, netCents: 488_667, overdue: 2, overdueCents: 463_667, commissionPending: 1 });
  });
});

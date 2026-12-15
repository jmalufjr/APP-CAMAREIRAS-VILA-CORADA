import { describe, expect, it } from "vitest";
import { buildBreakdown, isCalendarDate, monthDateRange, receiptKind, recentMonths, resolvedShare } from "./transaction-classification";

describe("tipo da entrada do sistema", () => {
  it("repasse de OTA quando a entrada é o recebimento de um lote", () => {
    expect(receiptKind({ batchChannel: "booking", parts: [{ kind: "lodging", cents: 1000 }] })).toBe("ota_booking");
    expect(receiptKind({ batchChannel: "airbnb", parts: [] })).toBe("ota_airbnb");
  });
  it("sem lote: decide pela maior parte distribuída", () => {
    expect(receiptKind({ parts: [{ kind: "lodging", cents: 1000 }] })).toBe("lodging_direct");
    expect(receiptKind({ parts: [{ kind: "extra", cents: 300 }, { kind: "consumption", cents: 200 }] })).toBe("lodging_direct");
    expect(receiptKind({ parts: [{ kind: "lodging", cents: 100 }, { kind: "consumption", cents: 200 }] })).toBe("consumption");
    expect(receiptKind({ parts: [{ kind: "lodging", cents: 200 }, { kind: "consumption", cents: 200 }] })).toBe("lodging_direct");
  });
  it("sem distribuição ou canal desconhecido", () => {
    expect(receiptKind({ parts: [] })).toBe("unassigned");
    expect(receiptKind({ batchChannel: "outro", parts: [{ kind: "consumption", cents: 0 }] })).toBe("unassigned");
  });
});

describe("quebra por categoria", () => {
  it("soma por chave e origem, calcula a parte e ordena da maior para a menor", () => {
    const lines = buildBreakdown([
      { key: "energia", label: "Energia", source: "statement", cents: -3000 },
      { key: "agua", label: "Água", source: "statement", cents: -1000 },
      { key: "energia", label: "Energia", source: "statement", cents: -1000 },
    ]);
    expect(lines).toEqual([
      { key: "energia", label: "Energia", source: "statement", count: 2, cents: -4000, percent: 80 },
      { key: "agua", label: "Água", source: "statement", count: 1, cents: -1000, percent: 20 },
    ]);
    expect(buildBreakdown([])).toEqual([]);
  });
});

describe("percentual resolvido", () => {
  it("arredonda para baixo e só chega a 100 com tudo resolvido", () => {
    expect(resolvedShare({ count: 199, cents: 99_999 }, { count: 200, cents: 100_000 })).toMatchObject({ percentByCount: 99, percentByCents: 99 });
    expect(resolvedShare({ count: 200, cents: 100_000 }, { count: 200, cents: 100_000 })).toMatchObject({ percentByCount: 100, percentByCents: 100 });
    expect(resolvedShare({ count: 0, cents: 0 }, { count: 0, cents: 0 })).toMatchObject({ percentByCount: null, percentByCents: null });
  });
});

describe("datas", () => {
  it("mês vira primeiro e último dia", () => {
    expect(monthDateRange("2026-02")).toEqual({ from: "2026-02-01", to: "2026-02-28" });
    expect(monthDateRange("2028-02")).toEqual({ from: "2028-02-01", to: "2028-02-29" });
    expect(monthDateRange("2026-13")).toBeNull();
  });
  it("valida data do calendário", () => {
    expect(isCalendarDate("2026-12-31")).toBe(true);
    expect(isCalendarDate("2026-02-30")).toBe(false);
    expect(isCalendarDate("31/12/2026")).toBe(false);
    expect(isCalendarDate(null)).toBe(false);
  });
  it("lista os meses recentes atravessando o ano", () => {
    expect(recentMonths("2026-02-14", 4)).toEqual(["2026-02", "2026-01", "2025-12", "2025-11"]);
  });
});

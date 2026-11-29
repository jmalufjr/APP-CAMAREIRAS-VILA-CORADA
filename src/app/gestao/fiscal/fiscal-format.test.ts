import { describe, expect, it } from "vitest";
import {
  calendarDay, dateOnly, dateTime, dayKey, daysAgoKey, elapsed, formatTaxDocument, isMonthKey, keyTail, maskTaxDocument, money, monthKey,
  monthLabel, normalizeText, pageParam, paginate, plural, recentMonths, remaining,
} from "./fiscal-format";
import { interpretFiscalResponse } from "./fiscal-client";

const nbsp = (value: string) => value.replace(/ /g, " ");

describe("formatação fiscal", () => {
  it("dinheiro em reais, com substituto quando não há valor", () => {
    expect(nbsp(money(123456))).toBe("R$ 1.234,56");
    expect(nbsp(money(0))).toBe("R$ 0,00");
    expect(money(null)).toBe("—");
    expect(money(undefined, "A conferir")).toBe("A conferir");
  });

  it("plural simples e irregular", () => {
    expect(plural(1, "nota")).toBe("1 nota");
    expect(plural(2, "nota")).toBe("2 notas");
    expect(plural(1500, "conta sem nota", "contas sem nota")).toBe("1.500 contas sem nota");
  });

  it("datas sempre no horário da pousada, inclusive perto da meia-noite", () => {
    // 02h em UTC ainda é o dia anterior na pousada (UTC-3).
    expect(dayKey("2026-11-29T02:00:00Z")).toBe("2026-11-28");
    expect(dateOnly("2026-11-29T02:00:00Z")).toBe("28/11/2026");
    expect(dateTime("2026-11-29T15:30:00Z")).toMatch(/^29\/11\/2026,? 12:30$/);
    expect(dateTime(null)).toBe("—");
    expect(dateOnly("texto", "Sem data")).toBe("Sem data");
    expect(calendarDay("2026-11-08")).toBe("08/11/2026");
    expect(calendarDay("08/11/2026")).toBe("—");
  });

  it("meses: chave, rótulo e lista dos últimos, atravessando o ano", () => {
    const now = new Date("2027-01-15T15:00:00Z");
    expect(monthKey(now)).toBe("2027-01");
    expect(monthKey(new Date("2027-01-01T01:00:00Z"))).toBe("2026-12");
    expect(monthLabel("2026-11")).toBe("novembro de 2026");
    expect(monthLabel("2026-13")).toBe("—");
    expect(recentMonths(3, now)).toEqual(["2027-01", "2026-12", "2026-11"]);
    expect(isMonthKey("2026-00")).toBe(false);
    expect(daysAgoKey(60, now)).toBe("2026-11-16");
  });

  it("tempo decorrido e tempo restante em palavras", () => {
    const now = new Date("2026-11-29T12:00:00Z");
    expect(elapsed(null, now)).toBe("nunca");
    expect(elapsed("2026-11-29T11:59:30Z", now)).toBe("agora há pouco");
    expect(elapsed("2026-11-29T11:20:00Z", now)).toBe("há 40 minutos");
    expect(elapsed("2026-11-29T09:00:00Z", now)).toBe("há 3 horas");
    expect(elapsed("2026-11-27T11:00:00Z", now)).toBe("há 2 dias");
    expect(remaining("2026-11-29T12:25:00Z", now)).toBe("em 25 minutos");
    expect(remaining("2026-11-29T14:00:00Z", now)).toBe("em 2 horas");
    expect(remaining("2026-11-29T11:00:00Z", now)).toBeNull();
    expect(remaining(null, now)).toBeNull();
  });

  it("documento do titular sai mascarado; o do fornecedor, pontuado", () => {
    expect(maskTaxDocument("11222333000181")).toBe("11.•••.•••/0001-81");
    expect(maskTaxDocument("11222333000181")).not.toContain("222333");
    expect(maskTaxDocument("52998224725")).toBe("•••.•••.247-25");
    expect(maskTaxDocument("abc")).toBe("—");
    expect(maskTaxDocument("123")).toBe("documento informado");
    expect(formatTaxDocument("11222333000181")).toBe("11.222.333/0001-81");
    expect(formatTaxDocument("52998224725")).toBe("529.982.247-25");
    expect(formatTaxDocument("123")).toBe("");
    expect(keyTail("2".repeat(36) + "12345678")).toBe("…12345678");
    expect(keyTail("123")).toBe("—");
  });

  it("busca sem acento e paginação com limites", () => {
    expect(normalizeText("  Água  de CÔCO ")).toBe("agua de coco");
    expect(pageParam("3")).toBe(3);
    expect(pageParam("0")).toBe(1);
    expect(pageParam("1e3")).toBe(1);
    expect(pageParam(undefined)).toBe(1);
    const items = Array.from({ length: 120 }, (_, index) => index);
    expect(paginate(items, 3, 50)).toMatchObject({ page: 3, pageCount: 3, total: 120 });
    expect(paginate(items, 3, 50).items).toHaveLength(20);
    expect(paginate(items, 99, 50).page).toBe(3);
    expect(paginate([], 2, 50)).toMatchObject({ page: 1, pageCount: 1, total: 0, items: [] });
  });
});

describe("resposta das rotas fiscais", () => {
  it("sucesso das rotas novas e das antigas", () => {
    expect(interpretFiscalResponse(200, { ok: true, total: 2 })).toEqual({ ok: true, status: 200, data: { ok: true, total: 2 } });
    expect(interpretFiscalResponse(200, { transport: "transport_verified" }).ok).toBe(true);
  });

  it("falha traz a mensagem simples do servidor; sem ela, uma frase pelo tipo de erro", () => {
    expect(interpretFiscalResponse(409, { ok: false, code: "NFCE_CHANGED", message: "A nota mudou. Atualize a página." }))
      .toEqual({ ok: false, status: 409, code: "NFCE_CHANGED", message: "A nota mudou. Atualize a página." });
    expect(interpretFiscalResponse(403, { error: "Acesso não autorizado." })).toMatchObject({ ok: false, message: "Acesso não autorizado." });
    expect(interpretFiscalResponse(404, null)).toMatchObject({ ok: false, code: null, message: "Esta função ainda não está disponível no servidor." });
    expect(interpretFiscalResponse(503, "<html>")).toMatchObject({ ok: false, message: expect.stringContaining("Nada foi enviado em duplicidade") });
    // 200 com ok:false também é falha.
    expect(interpretFiscalResponse(200, { ok: false, code: "X", message: "Não deu." })).toMatchObject({ ok: false, message: "Não deu." });
    // Texto longo demais (provável erro cru) nunca chega à tela.
    expect(interpretFiscalResponse(500, { message: "x".repeat(500) })).toMatchObject({ ok: false, message: expect.stringContaining("O servidor não conseguiu") });
  });
});

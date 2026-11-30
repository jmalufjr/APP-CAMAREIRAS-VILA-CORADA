import { describe, expect, it, vi } from "vitest";
import { nfceDocumentState, type NfceDocumentSummary } from "@/gestao/lib/integrations/fiscal/notes-contract";

vi.mock("server-only", () => ({}));
vi.mock("@supabase/supabase-js", () => ({ createClient: vi.fn() }));
vi.mock("@/gestao/lib/integrations/fiscal/invoice.server", () => ({ listInvoices: vi.fn() }));
vi.mock("@/gestao/lib/integrations/fiscal/notes-read.server", () => ({ listDfeDocuments: vi.fn(), listReservationNotes: vi.fn() }));
vi.mock("@/gestao/lib/integrations/stays/stays-hospitality.server", () => ({ getStaysHospitalitySnapshotForPage: vi.fn() }));

import { readServiceNote } from "../fiscal-data.server";
import {
  dfeFilterCounts, dfeFilterQuery, dfeMatchesFilter, dfeStatus, dfeTotals, issuedConsumptionNotes, issuedConsumptionTotals, monthStepper, parseMonth, parseReceivedFilter, parseReceivedPeriod,
  parseReceivedTab, periodParam, periodPhrase, receivedHref, RECEIVED_FILTERS, RECEIVED_TABS, shiftMonth, SUMMARY_EXPLANATION,
} from "./received-view";

// 29 de novembro de 2026, de tarde, no horário da pousada.
const NOW = new Date("2026-11-29T18:00:00Z");

describe("abas e filtros das notas recebidas", () => {
  it("cinco abas: compras, fretes, serviços, cupons e arquivo histórico", () => {
    expect(RECEIVED_TABS.map(tab => tab.key)).toEqual(["nfe", "cte", "nfse", "nfce", "arquivo"]);
    expect(RECEIVED_TABS.map(tab => tab.label)).toEqual(["Compras (NF-e)", "Fretes (CT-e)", "Serviços (NFS-e)", "Cupons (NFC-e)", "Arquivo histórico"]);
    expect(parseReceivedTab("cte")).toBe("cte");
    expect(parseReceivedTab("arquivo")).toBe("arquivo");
    // A aba de cupons existe: mostra o que foi lançado em Compras, já que a SEFAZ não distribui esse tipo de nota.
    expect(parseReceivedTab("nfce")).toBe("nfce");
    expect(parseReceivedTab("outra")).toBe("nfe");
    expect(parseReceivedTab(undefined)).toBe("nfe");
  });

  it("mês inválido vira todos os meses", () => {
    expect(parseMonth("2026-11")).toBe("2026-11");
    expect(parseMonth("2026-1")).toBeNull();
    expect(parseMonth("todos")).toBeNull();
    expect(parseMonth(undefined)).toBeNull();
  });

  it("totais do mês: só as válidas somam; canceladas, negadas e resumos são contados à parte", () => {
    expect(dfeTotals([
      { situation: "authorized", amountCents: 10000, kind: "full" },
      { situation: "authorized", amountCents: 2550, kind: "summary" },
      { situation: "cancelled", amountCents: 99900, kind: "full" },
      { situation: "denied", amountCents: 500, kind: "summary" },
      { situation: "authorized", amountCents: null, kind: "full" },
    ])).toEqual({ count: 3, amountCents: 12550, cancelled: 2, summaries: 2 });
    expect(dfeTotals([])).toEqual({ count: 0, amountCents: 0, cancelled: 0, summaries: 0 });
  });
});

describe("período da lista", () => {
  it("as abas do dia a dia abrem no mês atual; “todos” mostra tudo; mês do futuro ou inválido vira o atual", () => {
    for (const tab of ["nfe", "cte", "nfse", "nfce"] as const) {
      expect(parseReceivedPeriod(tab, undefined, NOW)).toEqual({ mode: "month", month: "2026-11" });
      expect(parseReceivedPeriod(tab, "2026-09", NOW)).toEqual({ mode: "month", month: "2026-09" });
      expect(parseReceivedPeriod(tab, "todos", NOW)).toEqual({ mode: "all" });
      expect(parseReceivedPeriod(tab, "2027-01", NOW)).toEqual({ mode: "month", month: "2026-11" });
      expect(parseReceivedPeriod(tab, "2026-1", NOW)).toEqual({ mode: "month", month: "2026-11" });
    }
  });

  it("o arquivo histórico, sem mês, mostra todos os meses (é como os endereços antigos chegam)", () => {
    expect(parseReceivedPeriod("arquivo", undefined, NOW)).toEqual({ mode: "all" });
    expect(parseReceivedPeriod("arquivo", "todos", NOW)).toEqual({ mode: "all" });
    expect(parseReceivedPeriod("arquivo", "2026-03", NOW)).toEqual({ mode: "month", month: "2026-03" });
  });

  it("o mês atual é o do horário da pousada, não o do servidor", () => {
    // 1º de dezembro às 02h em UTC ainda é 30 de novembro na pousada.
    expect(parseReceivedPeriod("nfe", undefined, new Date("2026-12-01T02:00:00Z"))).toEqual({ mode: "month", month: "2026-11" });
  });

  it("seletor de mês: setas para o mês vizinho, sem avançar além do mês atual", () => {
    expect(shiftMonth("2026-01", -1)).toBe("2025-12");
    expect(shiftMonth("2026-12", 1)).toBe("2027-01");
    expect(monthStepper({ mode: "month", month: "2026-11" }, NOW)).toEqual({ label: "novembro de 2026", previous: "2026-10", next: null, all: false, current: "2026-11" });
    expect(monthStepper({ mode: "month", month: "2026-01" }, NOW)).toMatchObject({ label: "janeiro de 2026", previous: "2025-12", next: "2026-02" });
    expect(monthStepper({ mode: "month", month: "2000-01" }, NOW).previous).toBeNull();
    // Em todos os meses, a seta para trás volta ao mês atual.
    expect(monthStepper({ mode: "all" }, NOW)).toEqual({ label: "Todos os meses", previous: "2026-11", next: null, all: true, current: "2026-11" });
  });

  it("frases e parâmetro do período: o padrão da aba não vai para o endereço", () => {
    expect(periodPhrase({ mode: "all" })).toBe("em todos os meses");
    expect(periodPhrase({ mode: "month", month: "2026-10" })).toBe("em outubro de 2026");
    expect(periodParam("nfe", { mode: "month", month: "2026-11" }, NOW)).toBeNull();
    expect(periodParam("nfe", { mode: "month", month: "2026-10" }, NOW)).toBe("2026-10");
    expect(periodParam("nfce", { mode: "all" }, NOW)).toBe("todos");
    expect(periodParam("arquivo", { mode: "all" }, NOW)).toBeNull();
    expect(periodParam("arquivo", { mode: "month", month: "2026-11" }, NOW)).toBe("2026-11");
  });
});

describe("chips de situação", () => {
  const complete = { situation: "authorized", kind: "full" } as const;
  const summary = { situation: "authorized", kind: "summary" } as const;
  const cancelled = { situation: "cancelled", kind: "full" } as const;
  const denied = { situation: "denied", kind: "summary" } as const;

  it("quatro chips; valor desconhecido na URL vira “Todas”", () => {
    expect(RECEIVED_FILTERS.map(filter => filter.label)).toEqual(["Todas", "Completa", "Só resumo", "Cancelada"]);
    expect(parseReceivedFilter("resumo")).toBe("resumo");
    expect(parseReceivedFilter("valida")).toBe("todas");
    expect(parseReceivedFilter(undefined)).toBe("todas");
  });

  it("nota cancelada só aparece em “Cancelada”, mesmo com o arquivo completo; a negada só em “Todas”", () => {
    expect(dfeMatchesFilter(complete, "completa")).toBe(true);
    expect(dfeMatchesFilter(summary, "completa")).toBe(false);
    expect(dfeMatchesFilter(summary, "resumo")).toBe(true);
    expect(dfeMatchesFilter(cancelled, "completa")).toBe(false);
    expect(dfeMatchesFilter(cancelled, "cancelada")).toBe(true);
    expect(dfeMatchesFilter(denied, "resumo")).toBe(false);
    expect(dfeMatchesFilter(denied, "cancelada")).toBe(false);
    expect(dfeMatchesFilter(denied, "todas")).toBe(true);
    expect(dfeFilterCounts([complete, complete, summary, cancelled, denied])).toEqual({ todas: 5, completa: 2, resumo: 1, cancelada: 1 });
  });

  it("a busca em todos os meses pede ao banco a mesma regra dos chips", () => {
    expect(dfeFilterQuery("todas")).toEqual({});
    expect(dfeFilterQuery("completa")).toEqual({ kind: "full", situation: "authorized" });
    expect(dfeFilterQuery("resumo")).toEqual({ kind: "summary", situation: "authorized" });
    expect(dfeFilterQuery("cancelada")).toEqual({ situation: "cancelled" });
  });

  it("selo da linha: um só, com o nome por escrito; o resumo explica o que é", () => {
    expect(dfeStatus(complete)).toEqual({ label: "Completa", tone: "ok" });
    expect(dfeStatus(summary)).toEqual({ label: "Só resumo", tone: "warn", description: SUMMARY_EXPLANATION });
    expect(dfeStatus(cancelled)).toMatchObject({ label: "Cancelada", tone: "bad" });
    expect(dfeStatus(denied)).toMatchObject({ label: "Negada", tone: "bad" });
    expect(dfeStatus({ situation: null, kind: "unreadable" })).toEqual({ label: "Não foi possível ler", tone: "neutral" });
  });
});

describe("endereços da lista", () => {
  it("só o que foi escolhido vai para a URL; página 1 e “Todas” ficam de fora", () => {
    expect(receivedHref({ tab: "nfe" })).toBe("/gestao/fiscal/recebidas?aba=nfe");
    expect(receivedHref({ tab: "cte", mes: "2026-10", q: "  transportes sul ", situacao: "resumo", pagina: 3 }))
      .toBe("/gestao/fiscal/recebidas?aba=cte&mes=2026-10&q=transportes+sul&situacao=resumo&pagina=3");
    expect(receivedHref({ tab: "nfce", mes: "todos", situacao: "todas", pagina: 1, q: "" })).toBe("/gestao/fiscal/recebidas?aba=nfce&mes=todos");
  });

  it("o arquivo histórico mantém os filtros dos endereços antigos", () => {
    expect(receivedHref({ tab: "arquivo", modelo: "CTE", papel: "recipient", mes: "2026-03", pagina: 2 }))
      .toBe("/gestao/fiscal/recebidas?aba=arquivo&mes=2026-03&modelo=CTE&papel=recipient&pagina=2");
    expect(receivedHref({ tab: "arquivo", meses: "abertos" })).toBe("/gestao/fiscal/recebidas?aba=arquivo&meses=abertos");
  });
});

describe("leitura da nota de serviço arquivada", () => {
  const xml = (inner: string) => `<?xml version="1.0" encoding="UTF-8"?><NFSe xmlns="http://www.sped.fazenda.gov.br/nfse"><infNFSe Id="NFS1">${inner}</infNFSe></NFSe>`;

  it("tira do XML só fornecedor, número, data e valor", () => {
    expect(readServiceNote(xml(`<nNFSe>42</nNFSe><emit><CNPJ>11222333000181</CNPJ><xNome>  Oficina   Sintetica LTDA </xNome></emit>
      <valores><vLiq>1234.50</vLiq></valores><DPS><infDPS><dhEmi>2026-11-10T09:30:00-03:00</dhEmi><valores><vServPrest><vServ>1300.00</vServ></vServPrest></valores></infDPS></DPS>`)))
      .toEqual({ issuedAt: "2026-11-10T09:30:00-03:00", providerName: "Oficina Sintetica LTDA", providerDocument: "11222333000181", number: "42", amountCents: 123450 });
  });

  it("sem valor líquido usa o valor do serviço; campo ausente fica nulo", () => {
    expect(readServiceNote(xml(`<DPS><infDPS><valores><vServPrest><vServ>80</vServ></vServPrest></valores></infDPS></DPS>`)))
      .toEqual({ issuedAt: null, providerName: null, providerDocument: null, number: null, amountCents: 8000 });
  });

  it("XML estranho nunca quebra a lista: devolve nulo", () => {
    expect(readServiceNote("<outra/>")).toBeNull();
    expect(readServiceNote("não é xml")).toBeNull();
    expect(readServiceNote(`<!DOCTYPE x [<!ENTITY a "b">]>${xml("")}`)).toBeNull();
    expect(readServiceNote(xml("<valores><vLiq>1,50</vLiq></valores>"))?.amountCents).toBeNull();
  });
});

/** NFC-e sintética, no formato que a leitura do banco entrega. */
function nfce(id: string, status: NfceDocumentSummary["status"], number: number, overrides: Partial<NfceDocumentSummary> = {}): NfceDocumentSummary {
  return {
    id, environment: "production", series: 1, number, accessKey: `${"3".repeat(36)}${String(number).padStart(8, "0")}`,
    accountId: "00000000-0000-4000-8000-000000000001", reservationExternalId: "ext-sint", reservationReference: "SINT1", status,
    state: nfceDocumentState(status, overrides.environment ?? "production"), revision: 1, amountCents: 7600, serviceFeeCents: 0,
    serviceFeeMode: "excluded", itemCount: 1, itemsHash: "b".repeat(64), accountVersion: 1, consumerIdentified: false,
    transmissionStartedAt: null, rejectionCode: null, rejectionMessage: null, protocol: null, issuedAt: null, cancelledAt: null,
    cancellationProtocol: null, cancellationReason: null, numberReleased: false, actor: "teste", requestId: "00000000-0000-4000-8000-000000000002",
    createdAt: "2026-11-20T12:00:00Z", updatedAt: "2026-11-20T12:00:00Z", ...overrides,
  };
}

describe("notas de consumo emitidas pela pousada na aba de cupons", () => {
  it("só entram as de produção emitidas ou canceladas, da mais recente para a mais antiga", () => {
    const notes = issuedConsumptionNotes([
      nfce("doc-a", "issued", 1, { issuedAt: "2026-11-20T15:00:00Z" }),
      nfce("doc-b", "issued", 2, { environment: "homologation", issuedAt: "2026-11-25T15:00:00Z" }),
      nfce("doc-c", "rejected", 3, { rejectionMessage: "Recusa sintética" }),
      nfce("doc-d", "unknown", 4),
      nfce("doc-e", "cancelled", 5, { issuedAt: "2026-11-21T10:00:00Z", cancelledAt: "2026-11-22T10:00:00Z", cancellationReason: "Motivo sintético de cancelamento" }),
    ]);
    // A nota de teste (homologação) nunca entra, nem a recusada, nem a que está sem resposta.
    expect(notes.map(note => `${note.number}:${note.state}`)).toEqual(["5:cancelled", "1:issued"]);
    expect(notes[1]).toEqual({
      id: "doc-a", number: "1", series: 1, date: "2026-11-20T15:00:00Z", reservationReference: "SINT1", amountCents: 7600,
      state: "issued", detail: null, consumerIdentified: false,
    });
    expect(notes[0].detail).toBe("Motivo sintético de cancelamento");
  });

  it("o valor soma só as emitidas; as canceladas ficam à parte", () => {
    expect(issuedConsumptionTotals([{ state: "issued", amountCents: 7600 }, { state: "cancelled", amountCents: 1000 }, { state: "issued", amountCents: 400 }]))
      .toEqual({ count: 2, amountCents: 8000, cancelled: 1 });
    expect(issuedConsumptionTotals([])).toEqual({ count: 0, amountCents: 0, cancelled: 0 });
  });
});

import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("@supabase/supabase-js", () => ({ createClient: vi.fn() }));
vi.mock("@/gestao/lib/integrations/fiscal/invoice.server", () => ({ listInvoices: vi.fn() }));
vi.mock("@/gestao/lib/integrations/fiscal/notes-read.server", () => ({ listDfeDocuments: vi.fn(), listReservationNotes: vi.fn() }));
vi.mock("@/gestao/lib/integrations/stays/stays-hospitality.server", () => ({ getStaysHospitalitySnapshotForPage: vi.fn() }));

import { readServiceNote } from "../fiscal-data.server";
import { dfeTotals, parseMonth, parseReceivedTab, RECEIVED_TABS } from "./received-view";

describe("abas e filtros das notas recebidas", () => {
  it("quatro abas: compras, fretes, serviços e arquivo histórico", () => {
    expect(RECEIVED_TABS.map(tab => tab.key)).toEqual(["nfe", "cte", "nfse", "arquivo"]);
    expect(parseReceivedTab("cte")).toBe("cte");
    expect(parseReceivedTab("arquivo")).toBe("arquivo");
    expect(parseReceivedTab("nfce")).toBe("nfe");
    expect(parseReceivedTab(undefined)).toBe("nfe");
    // Nenhuma aba para cupom de compra: a SEFAZ não distribui esse tipo de nota.
    expect(RECEIVED_TABS.some(tab => /NFC-e/.test(tab.label))).toBe(false);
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

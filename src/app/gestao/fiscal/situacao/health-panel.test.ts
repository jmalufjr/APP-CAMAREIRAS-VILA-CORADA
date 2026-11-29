import { describe, expect, it } from "vitest";
import type { FiscalHealth } from "@/gestao/lib/integrations/fiscal/notes-contract";
import { certificateView, numberingItems, switchRows, type NumberingFacts } from "./health-view";

const certificate = (extra: Partial<FiscalHealth["certificate"]> = {}): FiscalHealth["certificate"] => ({
  state: "ok", holderMatches: true, validFrom: "2026-07-01T12:00:00Z", validTo: "2027-07-01T12:00:00Z", daysLeft: 214, ...extra,
});
const switches = (extra: Partial<FiscalHealth["switches"]> = {}): FiscalHealth["switches"] => ({
  nfseIssuance: true, nfceIssuance: true, nfceEnvironment: "production", nfseCollection: true, dfeCollection: true, nfeAcknowledgement: false, ...extra,
});
const numbering = (extra: Partial<NumberingFacts> = {}): NumberingFacts => ({ available: true, environment: "production", series: 1, lastNumber: 37, retired: [], ...extra });
const valueOf = (items: ReturnType<typeof numberingItems>, label: string) => items.find(item => item.label === label);

describe("Situação: cartão do certificado digital", () => {
  it("válido: dias restantes em verde, barra com o prazo todo e nenhum alerta", () => {
    const view = certificateView(certificate());
    expect(view.status).toEqual({ label: "Válido", tone: "ok" });
    expect(view.tone).toBe("ok");
    expect(view.days).toBe("214");
    expect(view.daysLabel).toBe("dias restantes");
    expect(view.meter).toEqual({ value: 214, max: 365, text: "214 dias restantes de 365" });
    expect(view.validFrom).toBe("01/07/2026");
    expect(view.validTo).toBe("01/07/2027");
    expect(view.alert).toBeNull();
  });

  it("menos de 30 dias: alerta de atenção com o dia do vencimento e o pedido para renovar", () => {
    const view = certificateView(certificate({ state: "expiring", daysLeft: 12 }));
    expect(view.status).toEqual({ label: "Perto de vencer", tone: "warn" });
    expect(view.tone).toBe("warn");
    expect(view.meter?.value).toBe(12);
    expect(view.alert).toEqual({ tone: "warn", title: "Vence em 12 dias", text: "O certificado vale até 01/07/2027. Renove antes para a emissão não parar." });
    expect(certificateView(certificate({ state: "expiring", daysLeft: 1 })).alert?.title).toBe("Vence amanhã");
    expect(certificateView(certificate({ state: "expiring", daysLeft: 1 })).daysLabel).toBe("dia restante");
    expect(certificateView(certificate({ state: "expiring", daysLeft: 0 })).alert?.title).toBe("Vence hoje");
  });

  it("vencido: zero dias, barra vazia e alerta de problema", () => {
    const view = certificateView(certificate({ state: "expired", daysLeft: 0 }));
    expect(view.tone).toBe("bad");
    expect(view.days).toBe("0");
    expect(view.meter).toMatchObject({ value: 0, max: 365 });
    expect(view.alert).toMatchObject({ tone: "bad", title: "Certificado vencido" });
    expect(view.alert?.text).toContain("Venceu em 01/07/2027.");
  });

  it("não instalado ou ilegível: sem número inventado e sem barra, só o que fazer", () => {
    const empty = { holderMatches: null, validFrom: null, validTo: null, daysLeft: null };
    const missing = certificateView(certificate({ state: "missing", ...empty }));
    expect(missing.days).toBe("—");
    expect(missing.meter).toBeNull();
    expect(missing.validTo).toBeNull();
    expect(missing.alert).toMatchObject({ tone: "bad", title: "Certificado não instalado" });
    const invalid = certificateView(certificate({ state: "invalid", ...empty }));
    expect(invalid.status.label).toBe("Não pôde ser lido");
    expect(invalid.alert?.text).toBe("Confira o arquivo e a senha com quem cuida do servidor.");
    // Certificado que ainda não começou a valer vem como "invalid" com datas: continua sem contagem de dias.
    expect(certificateView(certificate({ state: "invalid", daysLeft: 400 })).days).toBe("—");
  });
});

describe("Situação: o que está ligado", () => {
  it("lista as seis chaves, cada uma com o estado por escrito e uma linha de explicação", () => {
    const rows = switchRows(switches(), { cronSecret: true });
    expect(rows.map(row => row.title)).toEqual(["Emitir nota de hospedagem", "Emitir nota de consumo", "Buscar notas de serviço recebidas",
      "Buscar notas de compra e de frete", "Avisar a SEFAZ que a nota foi vista", "Atualização automática diária"]);
    expect(rows.map(row => row.on)).toEqual([true, true, true, true, false, true]);
    expect(rows.map(row => row.state)).toEqual(["Ligada", "Ligada", "Ligada", "Ligada", "Desligada", "Configurada"]);
    for (const row of rows) {
      expect(row.text.length).toBeGreaterThan(20);
      expect(row.text.length).toBeLessThan(130);
      expect(row.text).not.toMatch(/\bNSU\b|cStat|\bDPS\b|mTLS|\bCSC\b|homologa/i);
    }
    expect(new Set(rows.map(row => row.key)).size).toBe(6);
  });

  it("nota de consumo: diz se sai de verdade, só em teste ou se falta definir", () => {
    const row = (extra: Partial<FiscalHealth["switches"]>) => switchRows(switches(extra), { cronSecret: false })[1];
    expect(row({})).toMatchObject({ state: "Ligada", text: "Nota do bar e do frigobar. Sai de verdade, com valor fiscal." });
    expect(row({ nfceEnvironment: "homologation" })).toMatchObject({ on: true, state: "Ligada em teste" });
    expect(row({ nfceEnvironment: "homologation" }).text).toContain("sem valor fiscal");
    expect(row({ nfceEnvironment: null })).toMatchObject({ on: true, state: "Ligada, sem ambiente" });
    expect(row({ nfceEnvironment: null }).text).toContain("nada é enviado");
    expect(row({ nfceIssuance: false, nfceEnvironment: "homologation" })).toMatchObject({ on: false, state: "Desligada" });
    expect(switchRows(switches(), { cronSecret: false })[5]).toMatchObject({ on: false, state: "Não configurada" });
  });
});

describe("Situação: numeração da nota de consumo", () => {
  it("mostra a série, o último número usado, o ambiente e que não há decisão pendente", () => {
    const items = numberingItems(numbering({ lastNumber: 1234 }), null, true);
    expect(items.map(item => item.label)).toEqual(["Série", "Último número usado", "Ambiente", "Decisão pendente"]);
    expect(valueOf(items, "Série")?.value).toBe("1");
    expect(valueOf(items, "Último número usado")?.value).toBe("1.234");
    expect(valueOf(items, "Ambiente")).toMatchObject({ value: "De verdade", hint: "As notas têm valor fiscal" });
    expect(valueOf(items, "Decisão pendente")).toEqual({ label: "Decisão pendente", value: "Nenhuma", hint: undefined });
  });

  it("série que ainda não emitiu diz isso; ambiente de teste e sem ambiente ficam claros", () => {
    expect(valueOf(numberingItems(numbering({ lastNumber: 0 }), null, true), "Último número usado")?.value).toBe("Nenhuma nota ainda");
    expect(valueOf(numberingItems(numbering({ environment: "homologation" }), null, true), "Ambiente")).toMatchObject({ value: "Teste", hint: "As notas não têm valor fiscal" });
    const undefinedEnvironment = numberingItems(numbering({ environment: null, lastNumber: null }), null, true);
    expect(valueOf(undefinedEnvironment, "Ambiente")).toMatchObject({ value: "Ainda não definido", hint: "Nada é enviado" });
    expect(valueOf(undefinedEnvironment, "Último número usado")?.value).toBe("—");
  });

  it("falha de leitura nunca vira “nenhuma nota” nem “nenhuma pendência”", () => {
    const items = numberingItems(numbering({ available: false, lastNumber: null }), null, false);
    expect(valueOf(items, "Último número usado")?.value).toBe("Não foi possível consultar agora");
    expect(valueOf(items, "Decisão pendente")?.value).toBe("Não foi possível consultar agora");
  });

  it("número parado e números pulados aparecem com o que significam", () => {
    const items = numberingItems(numbering({ retired: [9, 4] }), { number: 38, attempts: 3 }, true);
    expect(valueOf(items, "Decisão pendente")).toMatchObject({ value: "Número 38", hint: "Recusado 3 vezes: a numeração está parada" });
    expect(valueOf(items, "Números pulados")).toMatchObject({ value: "4, 9", hint: "Ficaram sem nota, por decisão registrada aqui" });
    expect(valueOf(numberingItems(numbering({ retired: [4] }), null, true), "Número pulado")?.value).toBe("4");
  });
});

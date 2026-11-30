import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import type { IssuedTotals } from "./emitidas/issued-notes";
import { FiscalOverview, type FiscalOverviewProps } from "./overview-view";

const totals: IssuedTotals = {
  nfse: { issued: 4, issuedCents: 420_000, cancelled: 1, attention: 0 },
  nfce: { issued: 7, issuedCents: 35_050, cancelled: 0, attention: 0 },
  test: 0,
};

function props(extra: Partial<FiscalOverviewProps> = {}): FiscalOverviewProps {
  return {
    month: "2026-11",
    summary: { reservations: 12, lodgingMissing: 3, consumptionAccountsMissing: 1, problemNotes: 0, unknown: 0, testNotes: 0 },
    windowLabel: "últimos 60 dias",
    testEnvironment: false,
    certificate: null,
    otherProblems: 0,
    issued: { totals, lodgingAvailable: true, consumptionAvailable: true, consumptionComplete: true, testNotes: 0 },
    received: { nfe: 20, cte: 2, nfse: 5, nfce: 3, total: 30, complete: true },
    sefaz: {
      latest: "29/11/2026 08:10 (há 2 horas)",
      sources: [
        { key: "nfse", label: "Notas de serviço (NFS-e)", status: { label: "Atualizado, sem notas novas", tone: "ok" }, when: "há 2 horas" },
        { key: "nfe", label: "Notas de compra (NF-e)", status: { label: "A última tentativa falhou", tone: "bad" }, when: "há 3 dias" },
        { key: "cte", label: "Fretes (CT-e)", status: { label: "Ainda não buscou", tone: "warn" }, when: null },
      ],
    },
    ...extra,
  };
}
const render = (extra?: Partial<FiscalOverviewProps>) => renderToStaticMarkup(<FiscalOverview {...props(extra)} />);
const cardFor = (html: string, label: string) => new RegExp(`<a [^>]*href="([^"]+)"[^>]*>(?:(?!</a>).)*${label}(?:(?!</a>).)*</a>`).exec(html);

describe("Visão geral fiscal", () => {
  it("tem o cabeçalho enxuto e os quatro blocos, nesta ordem, sem repetir o menu de seções", () => {
    const html = render();
    expect(html).toMatch(/<h1[^>]*>Visão geral<\/h1>/);
    expect(html).toContain("<li>Fiscal</li>");
    const titles = [...html.matchAll(/<h2[^>]*>([^<]+)<\/h2>/g)].map(match => match[1]);
    expect(titles).toEqual(["Precisa de atenção", "Este mês", "Atualização da SEFAZ", "Emitir"]);
    // Um menu só: nada de "01 Visão geral ... 06 Situação" nem lista das seis seções na página.
    expect(html).not.toMatch(/>0[1-6]</);
    expect(html).not.toContain('aria-label="Seções da área fiscal"');
    expect(html.match(/<nav /g)).toHaveLength(1); // só a trilha
    expect(html).not.toContain('href="/gestao/fiscal/produtos"');
    // Sem jargão fora de "Detalhes técnicos".
    expect(html).not.toMatch(/NSU|cStat|DPS|mTLS|SIEG|ADN/);
    expect(html).not.toMatch(/quarto/i);
  });

  it("Precisa de atenção: cada número é um cartão clicável que leva ao filtro certo de Emitir notas", () => {
    const html = render();
    const lodging = cardFor(html, "reservas sem nota de hospedagem");
    expect(lodging?.[1]).toBe("/gestao/fiscal/emissao?falta=hospedagem");
    expect(lodging?.[0]).toContain('data-tone="warn"');
    expect(lodging?.[0]).toContain(">3<");
    const consumption = cardFor(html, "conta de consumo sem nota");
    expect(consumption?.[1]).toBe("/gestao/fiscal/emissao?falta=consumo");
    expect(consumption?.[0]).toContain(">1<");
    const problems = cardFor(html, "notas com problema");
    expect(problems?.[1]).toBe("/gestao/fiscal/emissao?falta=problemas");
    expect(problems?.[0]).toContain('data-tone="ok"');
    expect(html).toContain("Reservas encerradas nos últimos 60 dias. Toque em um cartão para resolver.");
  });

  it("sem pendência fica verde e diz que não há nada pendente; sem leitura mostra traço, nunca zero", () => {
    const clear = render({ summary: { reservations: 5, lodgingMissing: 0, consumptionAccountsMissing: 0, problemNotes: 0, unknown: 0, testNotes: 0 } });
    expect(clear).toContain("Nada pendente nas reservas encerradas nos últimos 60 dias.");
    expect(cardFor(clear, "reservas sem nota de hospedagem")?.[0]).toContain('data-tone="ok"');
    const unknown = render({ summary: null });
    const card = cardFor(unknown, "reservas sem nota de hospedagem")?.[0] ?? "";
    expect(card).toContain(">—<");
    expect(card).toContain('data-tone="neutral"');
    expect(card).toContain("Não foi possível consultar agora");
  });

  it("Este mês: valor emitido, emitidas por tipo e recebidas, com link para as listas do mês", () => {
    const html = render();
    expect(html).toContain("Notas com valor fiscal em novembro de 2026.");
    expect(html).toMatch(/R\$\s4\.550,50/);
    expect(html).toContain("Hospedagem e consumo somados");
    expect(cardFor(html, "notas de hospedagem emitidas")?.[1]).toBe("/gestao/fiscal/emitidas?periodo=2026-11&amp;tipo=nfse");
    expect(cardFor(html, "notas de consumo emitidas")?.[1]).toBe("/gestao/fiscal/emitidas?periodo=2026-11&amp;tipo=nfce");
    const received = cardFor(html, "notas recebidas");
    expect(received?.[1]).toBe("/gestao/fiscal/recebidas");
    // A mesma conta do resumo de Notas recebidas: só as que valem, e os cupons de compra entram.
    expect(received?.[0]).toContain(">30<");
    expect(received?.[0]).toContain("20 de compras · 2 de fretes · 5 de serviços · 3 cupons. Sem as canceladas");
    expect(html).toContain("1 nota cancelada no mês.");
  });

  it("nota de teste fica fora dos totais, com link próprio; leitura parcial é avisada", () => {
    const html = render({ issued: { totals, lodgingAvailable: false, consumptionAvailable: true, consumptionComplete: false, testNotes: 2 } });
    expect(html).toMatch(/Fora dos totais: <a [^>]*href="\/gestao\/fiscal\/emitidas\?ambiente=teste&amp;periodo=2026-11"[^>]*>2 notas de teste<\/a>/);
    expect(html).toContain("Valor parcial: parte das notas não pôde ser lida agora");
    expect(html).toMatch(/R\$\s350,50/);
    expect(cardFor(html, "notas de consumo emitidas")?.[0]).toContain(">7+<");
    expect(cardFor(html, "notas de hospedagem emitidas")?.[0]).toContain(">—<");
  });

  it("Atualização da SEFAZ: última busca e um selo por fonte, com a cor certa", () => {
    const html = render({ sefaz: { ...props().sefaz, action: <button type="button">Atualizar agora</button> } });
    expect(html).toContain("Última busca de notas recebidas: 29/11/2026 08:10 (há 2 horas).");
    expect(html).toMatch(/<dt>Notas de serviço \(NFS-e\)<\/dt><dd><span [^>]*data-tone="ok"[^>]*>Atualizado, sem notas novas<\/span><small>Última busca há 2 horas<\/small><\/dd>/);
    expect(html).toMatch(/<dt>Notas de compra \(NF-e\)<\/dt><dd><span [^>]*data-tone="bad"[^>]*>A última tentativa falhou<\/span>/);
    expect(html).toMatch(/<dt>Fretes \(CT-e\)<\/dt><dd><span [^>]*data-tone="warn"[^>]*>Ainda não buscou<\/span><small>Ainda não buscou<\/small>/);
    expect(html).toContain(">Atualizar agora</button>");
    expect(html).toMatch(/<a [^>]*href="\/gestao\/fiscal\/situacao"[^>]*>Ver a situação<\/a>/);
    expect(render({ sefaz: { latest: null, sources: [] } })).toContain("Ainda não houve nenhuma busca de notas recebidas.");
  });

  it("atalhos para Emitir: botão principal no cabeçalho e os caminhos por tipo de nota", () => {
    const html = render();
    expect(html).toMatch(/<a [^>]*href="\/gestao\/fiscal\/emissao"[^>]*>(?:<svg.*?<\/svg>)?Emitir notas<\/a>/);
    expect(html).toMatch(/<a [^>]*href="\/gestao\/fiscal\/emissao\?falta=hospedagem"[^>]*><strong>Nota de hospedagem<\/strong>/);
    expect(html).toMatch(/<a [^>]*href="\/gestao\/fiscal\/emissao\?falta=consumo"[^>]*><strong>Nota de consumo<\/strong>/);
    expect(html).toMatch(/<a [^>]*href="\/gestao\/fiscal\/emissao\?falta=todas"[^>]*><strong>Todas as reservas encerradas<\/strong>/);
  });

  it("avisos: certificado, configuração e ambiente de teste só aparecem quando existem", () => {
    const quiet = render();
    expect(quiet).not.toContain("Certificado digital pede atenção");
    expect(quiet).not.toContain("ambiente de teste");
    const loud = render({ certificate: { tone: "bad", message: "O certificado digital venceu." }, otherProblems: 2, testEnvironment: true });
    expect(loud).toMatch(/data-tone="bad"[^>]*role="alert"/);
    expect(loud).toContain("<strong>Certificado digital pede atenção</strong><p>O certificado digital venceu.</p>");
    expect(loud).toContain("2 pontos de configuração pedem atenção");
    expect(loud).toContain("Nota de consumo em ambiente de teste");
    expect(render({ otherProblems: 1 })).toContain("Um ponto de configuração pede atenção");
    expect(render({ certificate: { tone: "warn", message: "Vence em 10 dias." } })).toMatch(/data-tone="warn"[^>]*role="status"/);
  });
});

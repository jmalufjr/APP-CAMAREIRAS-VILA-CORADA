import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn() }) }));

import type { DfeSourceStatus } from "@/gestao/lib/integrations/fiscal/notes-contract";
import { fiscalSections } from "../fiscal-sections";
import type { FiscalHealthView } from "./fiscal-health.server";
import { CollectNow, OutcomeNotice } from "./health-actions";
import { SituacaoView, type SituacaoViewProps } from "./situacao-view";

const NOW = new Date("2026-11-29T15:00:00Z");
const source = (name: DfeSourceStatus["source"], extra: Partial<DfeSourceStatus> = {}): DfeSourceStatus => ({
  source: name, label: "", available: true, lastCheckedAt: "2026-11-29T13:00:00Z", lastStatus: "empty", lastStatusCode: "137", lastMessage: "Nenhum documento localizado",
  blockedUntil: null, nextAllowedAt: "2026-11-29T15:25:00Z", running: false, runningSince: null, ultNsu: "000000000001234", maxNsu: "000000000001234", pendingGaps: 0, due: false, ...extra,
});
function health(extra: Partial<FiscalHealthView> = {}): FiscalHealthView {
  return {
    checkedAt: NOW.toISOString(),
    certificate: { state: "ok", holderMatches: true, validFrom: "2026-07-01T12:00:00Z", validTo: "2027-07-01T12:00:00Z", daysLeft: 214, holder: "POUSADA SINTETICA LTDA · CNPJ 12.•••.•••/0001-90" },
    switches: { nfseIssuance: true, nfceIssuance: true, nfceEnvironment: "production", nfseCollection: true, dfeCollection: true, nfeAcknowledgement: false },
    configured: { companyCnpj: true, issuanceKey: true, archiveKey: true, cronSecret: true, nfceEmitter: true, nfceCsc: true },
    problems: [],
    sources: [source("nfse"), source("nfe", { lastStatus: "failed" }), source("cte", { lastCheckedAt: null, lastStatus: null, nextAllowedAt: null })],
    ...extra,
  };
}
function props(extra: Partial<SituacaoViewProps> = {}): SituacaoViewProps {
  return {
    canWrite: true, health: health(), stored: { nfse: 5, nfe: 1234, cte: null }, now: NOW,
    numbering: { available: true, environment: "production", series: 1, lastNumber: 37, retired: [] },
    review: { available: true, review: null },
    ...extra,
  };
}
const render = (extra?: Partial<SituacaoViewProps>) => renderToStaticMarkup(<SituacaoView {...props(extra)} />);
const beforeDetails = (html: string) => html.slice(0, html.lastIndexOf("<details"));
const section = (html: string, title: string) => {
  const start = html.indexOf(`>${title}</h2>`);
  const end = html.indexOf("</section>", start);
  return start < 0 ? "" : html.slice(start, end);
};
const JARGON = /\bNSU\b|cStat|\bDPS\b|mTLS|\bCSC\b|homologa/i;
const expiring = () => health({
  certificate: { ...health().certificate, state: "expiring", daysLeft: 12 },
  problems: ["O certificado digital vence em 12 dias (01/07/2027). Renove antes para a emissão não parar.", "O CNPJ da empresa não está cadastrado no servidor."],
});
const review = { number: 38, series: 1, test: false, attempts: 3, rejections: [{ code: "464", message: "Rejeição sintética de conteúdo", at: "2026-11-29T13:00:00Z" }] };

describe("Situação: cabeçalho e ordem do painel", () => {
  it("tem o cabeçalho enxuto, com as duas ações à direita, e não repete o menu de seções", () => {
    const html = render();
    expect(html).toMatch(/<h1[^>]*>Situação<\/h1>/);
    expect(html).toMatch(/<a[^>]*href="\/gestao\/fiscal"[^>]*>Fiscal<\/a>/);
    expect(html.match(/<h1/g)).toHaveLength(1);
    const header = html.slice(0, html.indexOf("</header>"));
    expect(header).toMatch(/<button[^>]*data-variant="primary"[^>]*>.*Atualizar agora<\/button><button[^>]*data-variant="secondary"[^>]*>Testar conexão<\/button>/);
    expect(header).not.toContain("disabled");
    for (const item of fiscalSections.filter(item => item.key !== "health")) expect(header).not.toContain(item.label);
  });

  it("mostra os cartões nesta ordem e deixa os detalhes técnicos recolhidos no fim", () => {
    const html = render();
    const titles = [...html.matchAll(/<h2[^>]*>([^<]+)<\/h2>/g)].map(match => match[1]);
    expect(titles).toEqual(["Certificado digital", "Numeração da nota de consumo", "O que está ligado", "Atualização das notas recebidas"]);
    expect(html.match(/<details/g)).toHaveLength(1);
    expect(html).toMatch(/<details[^>]*><summary>Detalhes técnicos \(para o suporte\)<\/summary>/);
    expect(html).not.toMatch(/<details[^>]*\sopen/);
    expect(html.lastIndexOf("<details")).toBeGreaterThan(html.indexOf(">Atualização das notas recebidas</h2>"));
    expect(html).toContain("Esta página nunca mostra senha, chave ou o arquivo do certificado");
  });

  it("siglas e códigos só aparecem dentro de Detalhes técnicos", () => {
    for (const html of [render(), render({ health: expiring() }), render({ review: { available: true, review } }), render({ canWrite: false })]) {
      expect(beforeDetails(html)).not.toMatch(JARGON);
      const details = html.slice(html.lastIndexOf("<details"));
      expect(details).toContain("Último NSU");
      expect(details).toContain("000000000001234");
      expect(details).toContain("CSC da NFC-e");
    }
    expect(render()).not.toContain("quarto");
  });

  it("quem só consulta vê tudo, com os botões desligados e o aviso do motivo", () => {
    const html = render({ canWrite: false });
    const header = html.slice(0, html.indexOf("</header>"));
    expect(header.match(/<button[^>]*disabled=""/g)).toHaveLength(2);
    expect(html).toContain("Seu acesso permite consultar");
    expect(html).toContain("exigem um administrador");
  });
});

describe("Situação: avisos do topo", () => {
  it("sem nada a resolver diz que está tudo em ordem", () => {
    const html = render();
    expect(html).toMatch(/data-tone="ok" role="status".*<strong>Tudo em ordem<\/strong>/);
    expect(html).not.toContain("pedem atenção");
  });

  it("com pendências lista cada ponto, em frase, e não diz que está tudo em ordem", () => {
    const html = render({ health: expiring() });
    expect(html).toMatch(/data-tone="warn" role="status".*<strong>2 pontos pedem atenção<\/strong><ul[^>]*><li>O certificado digital vence em 12 dias/);
    expect(html).toContain("<li>O CNPJ da empresa não está cadastrado no servidor.</li>");
    expect(html).not.toContain("Tudo em ordem");
    const one = render({ health: health({ problems: ["O CNPJ da empresa não está cadastrado no servidor."] }) });
    expect(one).toContain("<strong>Um ponto pede atenção</strong>");
    // Certificado vencido ou ausente pinta o aviso de problema, não de atenção.
    const expired = render({ health: health({ certificate: { ...health().certificate, state: "expired", daysLeft: 0 }, problems: ["O certificado digital venceu."] }) });
    expect(expired).toMatch(/data-tone="bad" role="status".*<strong>Um ponto pede atenção<\/strong>/);
  });

  it("endereço antigo com o resultado de uma busca continua mostrando o resultado", () => {
    expect(render({ legacyResult: "sem-novos" })).toMatch(/data-tone="ok"[^>]*>.*<strong>Nenhuma nota nova<\/strong>/);
    expect(render({ legacyResult: "falha" })).toMatch(/data-tone="bad" role="alert".*<strong>A busca não foi concluída<\/strong>/);
    expect(render({ legacyResult: "qualquer-coisa" })).not.toMatch(/A busca não foi concluída|Nenhuma nota nova|Busca feita em parte|Notas novas guardadas/);
  });
});

describe("Situação: certificado digital", () => {
  it("mostra os dias restantes em destaque, a barra do prazo, as datas e o titular", () => {
    const card = section(render(), "Certificado digital");
    expect(card).toMatch(/data-tone="ok"[^>]*>Válido</);
    expect(card).toMatch(/<strong>214<\/strong><span>dias restantes<\/span>/);
    expect(card).toMatch(/role="meter" aria-label="Prazo do certificado digital" aria-valuemin="0" aria-valuemax="365" aria-valuenow="214" aria-valuetext="214 dias restantes de 365"/);
    expect(card).toContain('style="width:59%"');
    expect(card).toContain("Válido desde 01/07/2026");
    expect(card).toContain("Válido até 01/07/2027");
    expect(card).toContain("POUSADA SINTETICA LTDA · CNPJ 12.•••.•••/0001-90");
    expect(card).toMatch(/<dt>É da empresa cadastrada\?<\/dt><dd>Sim<\/dd>/);
    expect(card).not.toContain("Vence em");
  });

  it("com menos de 30 dias a barra fica de atenção e o cartão pede para renovar", () => {
    const card = section(render({ health: expiring() }), "Certificado digital");
    expect(card).toMatch(/data-tone="warn"[^>]*>Perto de vencer</);
    expect(card).toMatch(/<strong>12<\/strong><span>dias restantes<\/span>/);
    expect(card).toMatch(/data-tone="warn" role="meter"[^>]*aria-valuenow="12"/);
    expect(card).toMatch(/data-tone="warn" role="note".*<strong>Vence em 12 dias<\/strong><p>O certificado vale até 01\/07\/2027\. Renove antes para a emissão não parar\.<\/p>/);
  });

  it("sem certificado não inventa prazo: traço, nenhuma barra e o que fazer", () => {
    const card = section(render({ health: health({ certificate: { state: "missing", holderMatches: null, validFrom: null, validTo: null, daysLeft: null, holder: null },
      problems: ["O certificado digital da empresa não está instalado no servidor."] }) }), "Certificado digital");
    expect(card).toMatch(/data-tone="bad"[^>]*>Não instalado</);
    expect(card).toMatch(/<strong>—<\/strong>/);
    expect(card).not.toContain('role="meter"');
    expect(card).toContain("<strong>Certificado não instalado</strong>");
    expect(card).toContain("Não foi possível conferir");
  });
});

describe("Situação: o que está ligado", () => {
  it("lista as chaves com interruptores somente leitura, o estado por escrito e uma linha de explicação", () => {
    const card = section(render(), "O que está ligado");
    expect(card).toContain("Aqui é só consulta.");
    expect(card.match(/<li /g)).toHaveLength(6);
    expect(card.match(/data-on="true"/g)).toHaveLength(5);
    expect(card).toMatch(/data-on="false"><span[^>]*aria-hidden="true"><\/span><strong[^>]*>Avisar a SEFAZ que a nota foi vista<\/strong><span[^>]*>Desligada<\/span>/);
    expect(card).toMatch(/<strong[^>]*>Atualização automática diária<\/strong><span[^>]*>Configurada<\/span><span[^>]*>Busca as notas sozinha, todo dia de madrugada\.<\/span>/);
    expect(card).not.toMatch(/<button|<input|role="switch"/);
  });

  it("nota de consumo em teste aparece como ligada em teste, sem valor fiscal", () => {
    const card = section(render({ health: health({ switches: { ...health().switches, nfceEnvironment: "homologation" } }) }), "O que está ligado");
    expect(card).toMatch(/<strong[^>]*>Emitir nota de consumo<\/strong><span[^>]*>Ligada em teste<\/span><span[^>]*>[^<]*sem valor fiscal/);
  });
});

describe("Situação: atualização das notas recebidas", () => {
  it("tem um cartão por fonte com última busca, resultado, próxima busca e notas guardadas", () => {
    const html = render();
    const block = section(html, "Atualização das notas recebidas");
    expect(html).toMatch(/Última busca na SEFAZ: 29\/11\/2026,? 10:00 \(há 2 horas\)\./);
    expect([...block.matchAll(/<h3>([^<]+)<\/h3>/g)].map(match => match[1])).toEqual(["Notas de serviço (NFS-e)", "Notas de compra (NF-e)", "Fretes (CT-e)"]);
    for (const label of ["Última busca", "Resultado", "Próxima busca", "Notas guardadas"]) expect(block.match(new RegExp(`<dt>${label}</dt>`, "g"))).toHaveLength(3);
    const [, services, purchases, freight] = block.split("<h3>");
    expect(services).toMatch(/data-tone="ok"[^>]*>Atualizado, sem notas novas</);
    expect(services).toMatch(/<dt>Última busca<\/dt><dd>29\/11\/2026,? 10:00<small>Há 2 horas<\/small><\/dd>/);
    expect(services).toMatch(/<dt>Próxima busca<\/dt><dd>em 25 minutos<small>A SEFAZ pede cerca de uma hora entre as buscas<\/small><\/dd>/);
    expect(services).toMatch(/<dt>Notas guardadas<\/dt><dd>5<\/dd>/);
    expect(purchases).toMatch(/data-tone="bad"[^>]*>A última tentativa falhou</);
    expect(purchases).toMatch(/<dt>Notas guardadas<\/dt><dd>1\.234<\/dd>/);
    expect(freight).toMatch(/data-tone="warn"[^>]*>Ainda não buscou</);
    expect(freight).toMatch(/<dt>Última busca<\/dt><dd>Nunca<\/dd>/);
    expect(freight).toMatch(/<dt>Próxima busca<\/dt><dd>Liberada agora<\/dd>/);
    // Contagem que não pôde ser lida é traço, nunca zero.
    expect(freight).toMatch(/<dt>Notas guardadas<\/dt><dd>—<\/dd>/);
  });

  it("busca desligada e leitura que falhou ficam ditas com todas as letras", () => {
    const off = section(render({ health: health({ switches: { ...health().switches, dfeCollection: false } }) }), "Atualização das notas recebidas");
    expect(off.match(/>Desligada</g)).toHaveLength(2);
    expect(off.match(/<dd>Busca desligada<\/dd>/g)).toHaveLength(2);
    const none = render({ health: health({ sources: [] }) });
    expect(none).toContain("Ainda não houve nenhuma busca na SEFAZ.");
    expect(none).toContain("Não foi possível consultar agora");
  });
});

describe("Situação: numeração da nota de consumo", () => {
  it("mostra a série, o último número e que não há decisão pendente", () => {
    const card = section(render(), "Numeração da nota de consumo");
    expect(card).toMatch(/<dt>Série<\/dt><dd>1<\/dd>/);
    expect(card).toMatch(/<dt>Último número usado<\/dt><dd>37<\/dd>/);
    expect(card).toMatch(/<dt>Ambiente<\/dt><dd>De verdade<small>As notas têm valor fiscal<\/small><\/dd>/);
    expect(card).toMatch(/<dt>Decisão pendente<\/dt><dd>Nenhuma<\/dd>/);
    expect(card).not.toContain("<button");
    expect(render()).not.toContain("numeração da nota de consumo está parada");
  });

  it("número parado: aviso no topo levando ao cartão, e a decisão dentro do cartão da numeração", () => {
    const html = render({ review: { available: true, review } });
    expect(html).toMatch(/data-tone="bad" role="status".*<strong>A numeração da nota de consumo está parada<\/strong><p>O número 38 foi recusado 3 vezes\./);
    expect(html).toMatch(/<a [^>]*href="#situacao-numeracao"[^>]*>Ver e decidir<\/a>/);
    expect(html).toMatch(/<h2[^>]*id="situacao-numeracao"[^>]*>Numeração da nota de consumo<\/h2>/);
    expect(html).not.toContain("Tudo em ordem");
    const card = section(html, "Numeração da nota de consumo");
    expect(card).toMatch(/<dt>Decisão pendente<\/dt><dd>Número 38<small>Recusado 3 vezes: a numeração está parada<\/small><\/dd>/);
    expect(card).toContain("O número 38 da nota de consumo foi recusado 3 vezes");
    expect(card).toContain("Rejeição sintética de conteúdo (código 464)");
    expect(card).toMatch(/<button[^>]*>Tentar de novo com o número 38<\/button>/);
    expect(card).toMatch(/<button[^>]*data-variant="danger"[^>]*>Pular o número 38<\/button>/);
  });

  it("quem só consulta vê o número parado e o motivo, sem os botões da decisão", () => {
    const html = render({ canWrite: false, review: { available: true, review } });
    expect(html).toMatch(/href="#situacao-numeracao"[^>]*>Ver o motivo<\/a>/);
    const card = section(html, "Numeração da nota de consumo");
    expect(card).toContain("Rejeição sintética de conteúdo (código 464)");
    expect(card).not.toContain("<button");
    expect(card).toContain("A decisão exige um administrador.");
  });

  it("leitura que falhou não vira “nenhuma”", () => {
    const card = section(render({ numbering: { available: false, environment: "production", series: 1, lastNumber: null, retired: [] }, review: { available: false, review: null } }), "Numeração da nota de consumo");
    expect(card.match(/Não foi possível consultar agora/g)).toHaveLength(2);
    expect(card).not.toContain("Nenhuma");
  });
});

describe("Situação: resultado dos botões", () => {
  it("aparece na faixa de aviso, com a frase e uma linha por serviço", () => {
    const html = renderToStaticMarkup(<OutcomeNotice outcome={{ title: "Teste concluído com avisos", tone: "warn", note: "O teste só confere se os serviços respondem.",
      lines: [{ label: "Nota de hospedagem (portal nacional)", text: "Conexão funcionando com o certificado instalado.", tone: "ok" },
        { label: "Nota de consumo (SEFAZ)", text: "A SEFAZ não respondeu agora.", tone: "warn" }] }} />);
    expect(html).toMatch(/data-tone="warn" role="status".*<strong>Teste concluído com avisos<\/strong><p>O teste só confere se os serviços respondem\.<\/p><ul/);
    expect(html).toMatch(/<li data-tone="ok"><strong>Nota de hospedagem \(portal nacional\)<\/strong><span>Conexão funcionando com o certificado instalado\.<\/span><\/li>/);
    expect(html).toMatch(/<li data-tone="warn"><strong>Nota de consumo \(SEFAZ\)<\/strong>/);
    expect(renderToStaticMarkup(<OutcomeNotice outcome={{ title: "A atualização não foi feita", tone: "bad", lines: [], note: "Sua sessão terminou." }} />))
      .toMatch(/data-tone="bad" role="alert"/);
  });

  it("antes do primeiro clique não há resultado na página; o Atualizar agora da Visão geral é um botão do kit", () => {
    expect(render()).not.toMatch(/Atualização concluída|Teste concluído|Buscando notas novas/);
    const html = renderToStaticMarkup(<CollectNow />);
    expect(html).toMatch(/<button[^>]*data-variant="quiet"[^>]*data-size="sm"[^>]*>.*Atualizar agora<\/button>/);
    expect(html).not.toContain("disabled");
  });
});

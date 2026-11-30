import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import type { DfeDocumentSummary } from "@/gestao/lib/integrations/fiscal/notes-contract";
import type { PurchaseCoupon } from "@/gestao/lib/integrations/fiscal/purchase-coupons";
import type { ArchiveList, IssuedConsumptionRead, ReceivedServiceNoteList } from "../fiscal-data.server";
import type { CouponListData, DfeListData } from "./received-lists";
import { ReceivedNotesView, type ReceivedListData, type ReceivedNotesViewProps } from "./received-page-view";
import { dfeFilterCounts, type IssuedConsumptionNote } from "./received-view";

// 29 de novembro de 2026, de tarde, no horário da pousada.
const NOW = new Date("2026-11-29T18:00:00Z");
const COUPON_KEY = "23261111222333000181650010000045211123456784";
const QR_LINK = `http://nfce.sefaz.ce.gov.br/pages/ShowNFCe.html?p=${COUPON_KEY}|2|1|1|0A1B2C3D4E5F`;
const EXPENSE = "11111111-1111-4111-8111-111111111111";

function note(extra: Partial<DfeDocumentSummary> = {}): DfeDocumentSummary {
  return {
    id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa", source: "nfe", nsu: "000000000000101", schemaName: "procNFe_v4.00.xsd", kind: "full", accessKey: null,
    model: "55", number: 4521, series: 1, issuerDocument: "11222333000181", issuerName: "Atacado Sintético LTDA", recipientDocument: null, recipientName: null,
    takerDocument: null, takerName: null, issuedAt: "2026-11-12T13:00:00Z", amountCents: 184_990, situation: "authorized", eventType: null,
    eventDescription: null, cancelsDocument: false, companyRoles: ["recipient"], current: true, hasFullXml: true, manifestationState: "none",
    manifestationCode: null, manifestationAt: null, manifestationAttempts: 0, fullFetchAttempts: 0, fullFetchAt: null, importedAt: "2026-11-12T14:00:00Z",
    ...extra,
  };
}

const NOTES = [
  note(),
  note({ id: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb", kind: "summary", hasFullXml: false, number: 77, issuerName: "Bebidas do Litoral", issuerDocument: "44555666000199", amountCents: 52_000 }),
  note({ id: "cccccccc-cccc-4ccc-8ccc-cccccccccccc", situation: "cancelled", number: 9, issuerName: "Papelaria Central", issuerDocument: null, amountCents: 9_900 }),
];

function dfeList(extra: Partial<DfeListData> = {}): DfeListData {
  return { tab: "nfe", available: true, documents: NOTES, total: 3, page: 1, pageCount: 1, amountCents: 236_990, truncatedAt: null, filterCounts: dfeFilterCounts(NOTES), ...extra };
}

function coupon(extra: Partial<PurchaseCoupon> = {}): PurchaseCoupon {
  return {
    id: `expense:${EXPENSE}`, origin: "expense", recordId: EXPENSE, date: "2026-11-12", supplierName: "Mercado Sintético", supplierDocument: "11222333000181",
    number: "4521", series: "1", amountCents: 18_490, accessKey: COUPON_KEY, consultUrl: QR_LINK, entryPath: `/historico/compras/${EXPENSE}/editar`, ...extra,
  };
}

const couponData = (extra: Partial<Extract<CouponListData, { state: "ready" }>> = {}): CouponListData => ({
  state: "ready", coupons: [coupon()], total: 1, page: 1, pageCount: 1, amountCents: 18_490, complete: true, truncated: false, ...extra,
});

function props(extra: Partial<ReceivedNotesViewProps> = {}): ReceivedNotesViewProps {
  return {
    tab: "nfe", period: { mode: "month", month: "2026-11" }, search: "", filter: "todas", now: NOW,
    summary: {
      month: "2026-11",
      nfe: { count: 2, amountCents: 236_990, cancelled: 1, summaries: 1 },
      cte: { count: 1, amountCents: 12_000, cancelled: 0, summaries: 0 },
      nfse: { count: 4, amountCents: 310_050, cancelled: 0 },
      nfce: { count: 1, amountCents: 18_490 },
    },
    counts: { nfe: 3, cte: 1, nfse: 4, nfce: 1, arquivo: 3412 },
    sync: { latest: "29/11/2026, 14:02 (há 58 minutos)" },
    list: dfeList(),
    ...extra,
  };
}
// O dinheiro sai com espaço que não quebra entre "R$" e o valor; aqui vira espaço comum, para os textos esperados ficarem legíveis.
const render = (extra?: Partial<ReceivedNotesViewProps>) => renderToStaticMarkup(<ReceivedNotesView {...props(extra)} />).replace(/ /g, " ");
/** Endereço do link que tem este nome para leitor de tela (aria-label), em qualquer ordem de atributos. */
const hrefByLabel = (html: string, label: string) => {
  const tag = [...html.matchAll(/<a [^>]*>/g)].map(match => match[0]).find(candidate => candidate.includes(`aria-label="${label}"`));
  return tag ? /href="([^"]+)"/.exec(tag)?.[1].replace(/&amp;/g, "&") : undefined;
};
const hrefOf = (html: string, text: string) => new RegExp(`<a [^>]*href="([^"]+)"[^>]*>(?:(?!</a>).)*${text}(?:(?!</a>).)*</a>`).exec(html)?.[1].replace(/&amp;/g, "&");
const rows = (html: string) => [...html.matchAll(/<tr(?: [^>]*)?>((?:(?!<\/tr>).)*<td(?:(?!<\/tr>).)*)<\/tr>/g)].map(match => match[0]);

describe("Notas recebidas: página", () => {
  it("as abas são a primeira faixa dentro do cartão da lista, seguidas dos filtros (o mesmo desenho de Notas emitidas)", () => {
    const html = render();
    expect(html).toMatch(/<div class="[^"]*" data-padded="false"><nav class="[^"]*" data-variant="line" aria-label="Tipo de nota recebida">/);
    expect(html.indexOf('aria-label="Tipo de nota recebida"')).toBeLessThan(html.indexOf("<form"));
  });
  it("cabeçalho enxuto, dois blocos e nenhum menu de seções repetido", () => {
    const html = render();
    expect(html).toMatch(/<h1[^>]*>Notas recebidas<\/h1>/);
    expect(html).toMatch(/<li><a href="\/gestao\/fiscal">Fiscal<\/a><\/li>/);
    expect([...html.matchAll(/<h2[^>]*>([^<]+)<\/h2>/g)].map(match => match[1])).toEqual(["Resumo de novembro de 2026", "Lista de notas"]);
    // Um menu só: a página tem a trilha, as abas de tipo e os chips de situação; nada das seis seções.
    expect([...html.matchAll(/<nav [^>]*aria-label="([^"]+)"/g)].map(match => match[1])).toEqual(["Você está em", "Tipo de nota recebida", "Mostrar notas por situação"]);
    expect(html).not.toMatch(/>0[1-6]</);
    expect(html).not.toContain('href="/gestao/fiscal/produtos"');
    expect(html).not.toContain('href="/gestao/fiscal/emissao"');
    // Português simples: siglas técnicas não aparecem; "suíte", nunca "quarto".
    expect(html).not.toMatch(/NSU|cStat|DPS|mTLS|SIEG|ADN|DFe/);
    expect(html).not.toMatch(/quarto/i);
  });

  it("resumo do mês: um cartão por tipo, com valor, quantidade e link para a aba", () => {
    const html = render();
    const card = (label: string) => new RegExp(`<a [^>]*href="([^"]+)"[^>]*>((?:(?!</a>).)*<span[^>]*>${label}</span>(?:(?!</a>).)*)</a>`).exec(html);
    expect(card("em compras")?.[1]).toBe("/gestao/fiscal/recebidas?aba=nfe");
    expect(card("em compras")?.[2]).toContain("R$ 2.369,90");
    expect(card("em compras")?.[2]).toContain("2 notas de compra");
    expect(card("em compras")?.[2]).toContain("1 cancelada fora do valor · 1 só com resumo");
    expect(card("em fretes")?.[1]).toBe("/gestao/fiscal/recebidas?aba=cte");
    expect(card("em fretes")?.[2]).toContain("1 nota de frete");
    expect(card("em serviços")?.[1]).toBe("/gestao/fiscal/recebidas?aba=nfse");
    expect(card("em serviços")?.[2]).toContain("R$ 3.100,50");
    expect(card("em cupons de compra")?.[1]).toBe("/gestao/fiscal/recebidas?aba=nfce");
    expect(card("em cupons de compra")?.[2]).toContain("1 cupom lançado");
  });

  it("tipo que não pôde ser consultado mostra traço e diz isso; nunca vira zero", () => {
    const html = render({ summary: { month: "2026-11", nfe: null, cte: { count: 0, amountCents: 0 }, nfse: null, nfce: { count: 3, amountCents: 100, partial: true } } });
    expect(html.match(/Não foi possível consultar agora/g)).toHaveLength(2);
    expect(html.match(/>—</g)).toHaveLength(2);
    expect(html).toContain("0 notas de frete");
    expect(html).toContain("contagem parcial");
  });

  it("linha da SEFAZ: quando foi a última busca, o caminho para a Situação e o botão de quem pode atualizar", () => {
    const html = render({ sync: { latest: "29/11/2026, 14:02 (há 58 minutos)", action: <button type="button">Atualizar agora</button> } });
    expect(html).toContain("<strong>Última busca na SEFAZ:</strong> 29/11/2026, 14:02 (há 58 minutos).");
    expect(html).toContain(">Atualizar agora</button>");
    expect(hrefOf(html, "Ver a situação")).toBe("/gestao/fiscal/situacao");
    const never = render({ sync: { latest: null } });
    expect(never).toContain("<strong>Última busca na SEFAZ:</strong> ainda não houve nenhuma.");
    expect(never).not.toContain("Atualizar agora");
  });

  it("abas com contadores; a atual é marcada; o mês acompanha entre as abas do dia a dia e não vai para o arquivo", () => {
    const html = render({ period: { mode: "month", month: "2026-10" }, summary: { ...props().summary, month: "2026-10" } });
    const tabs = [...html.matchAll(/<a ([^>]*)>(Compras \(NF-e\)|Fretes \(CT-e\)|Serviços \(NFS-e\)|Cupons \(NFC-e\)|Arquivo histórico)<span[^>]*>([^<]+)<\/span><\/a>/g)]
      .map(match => [match[2], match[3], /href="([^"]+)"/.exec(match[1])![1].replace(/&amp;/g, "&"), /aria-current="page"/.test(match[1])]);
    expect(tabs).toEqual([
      ["Compras (NF-e)", "3", "/gestao/fiscal/recebidas?aba=nfe&mes=2026-10", true],
      ["Fretes (CT-e)", "1", "/gestao/fiscal/recebidas?aba=cte&mes=2026-10", false],
      ["Serviços (NFS-e)", "4", "/gestao/fiscal/recebidas?aba=nfse&mes=2026-10", false],
      ["Cupons (NFC-e)", "1", "/gestao/fiscal/recebidas?aba=nfce&mes=2026-10", false],
      ["Arquivo histórico", "3.412", "/gestao/fiscal/recebidas?aba=arquivo", false],
    ]);
    // O cartão do resumo leva para a lista do mesmo mês.
    expect(html).toContain('href="/gestao/fiscal/recebidas?aba=cte&amp;mes=2026-10"');
  });

  it("contador que não pôde ser lido some da aba em vez de mostrar zero", () => {
    const html = render({ counts: { nfe: 3, cte: null, nfse: 0, nfce: 1, arquivo: null } });
    expect(html).toMatch(/>Fretes \(CT-e\)<\/a>/);
    expect(html).toMatch(/>Serviços \(NFS-e\)<span[^>]*>0<\/span><\/a>/);
    expect(html).toMatch(/>Arquivo histórico<\/a>/);
  });
});

describe("Notas recebidas: filtros numa barra só", () => {
  it("a busca é um formulário de endereço que mantém aba, mês e situação", () => {
    const html = render({ period: { mode: "month", month: "2026-10" }, filter: "resumo", search: "litoral" });
    const form = /<form [^>]*role="search"[^>]*>((?:(?!<\/form>).)*)<\/form>/.exec(html)![0];
    const opening = /^<form [^>]*>/.exec(form)![0];
    expect(opening).toContain('method="get"');
    expect(opening).toContain('action="/gestao/fiscal/recebidas"');
    expect(form).toContain('<input type="hidden" name="aba" value="nfe"/>');
    expect(form).toContain('<input type="hidden" name="mes" value="2026-10"/>');
    expect(form).toContain('<input type="hidden" name="situacao" value="resumo"/>');
    const field = /<input type="search"[^>]*>/.exec(form)![0];
    expect(field).toContain('name="q"');
    expect(field).toContain('value="litoral"');
    expect(form).toContain(">Filtrar</button>");
    expect(hrefOf(form, "Limpar")).toBe("/gestao/fiscal/recebidas?aba=nfe&mes=2026-10&situacao=resumo");
  });

  it("seletor de mês com setas: volta um mês, não avança além do atual e abre todos os meses", () => {
    const html = render();
    expect(html).toMatch(/<div [^>]*role="group"[^>]*aria-label="Mês das notas"/);
    expect(html).toContain(">Novembro de 2026</strong>");
    expect(hrefByLabel(html, "Mês anterior: outubro de 2026")).toBe("/gestao/fiscal/recebidas?aba=nfe&mes=2026-10");
    expect(html).not.toContain("Próximo mês");
    expect(html).toMatch(/<span [^>]*aria-disabled="true"[^>]*title="Este é o mês atual"/);
    expect(hrefOf(html, "Ver todos os meses")).toBe("/gestao/fiscal/recebidas?aba=nfe&mes=todos");

    const october = render({ period: { mode: "month", month: "2026-10" }, search: "litoral", filter: "completa" });
    // A seta de avançar chega ao mês atual sem "mes" no endereço e mantém busca e situação.
    expect(hrefByLabel(october, "Próximo mês: novembro de 2026")).toBe("/gestao/fiscal/recebidas?aba=nfe&q=litoral&situacao=completa");
    expect(hrefByLabel(october, "Mês anterior: setembro de 2026")).toBe("/gestao/fiscal/recebidas?aba=nfe&mes=2026-09&q=litoral&situacao=completa");
  });

  it("em todos os meses o seletor diz isso e oferece a volta para o mês atual", () => {
    const html = render({ period: { mode: "all" }, list: dfeList({ amountCents: null, filterCounts: null, total: 240, pageCount: 5 }) });
    expect(html).toContain(">Todos os meses</strong>");
    expect(hrefOf(html, "Voltar para novembro de 2026")).toBe("/gestao/fiscal/recebidas?aba=nfe");
    expect(html).toContain("<strong>240 notas</strong> em todos os meses");
    expect(html).toContain("A lista abaixo mostra todos os meses.");
    // As páginas e as abas mantêm "todos os meses".
    expect(hrefOf(html, "Próxima")).toBe("/gestao/fiscal/recebidas?aba=nfe&mes=todos&pagina=2");
    expect(html).toContain('href="/gestao/fiscal/recebidas?aba=nfce&amp;mes=todos"');
  });

  it("chips de situação com a contagem do mês; o escolhido é marcado e some da URL quando é “Todas”", () => {
    const html = render({ filter: "resumo" });
    const chips = [...html.matchAll(/<a ([^>]*)>(Todas|Completa|Só resumo|Cancelada)<span[^>]*>(\d+)<\/span><\/a>/g)]
      .map(match => [match[2], match[3], /href="([^"]+)"/.exec(match[1])![1].replace(/&amp;/g, "&"), /aria-current="page"/.test(match[1])]);
    expect(chips).toEqual([
      ["Todas", "3", "/gestao/fiscal/recebidas?aba=nfe", false],
      ["Completa", "1", "/gestao/fiscal/recebidas?aba=nfe&situacao=completa", false],
      ["Só resumo", "1", "/gestao/fiscal/recebidas?aba=nfe&situacao=resumo", true],
      ["Cancelada", "1", "/gestao/fiscal/recebidas?aba=nfe&situacao=cancelada", false],
    ]);
  });

  it("os chips só existem onde fazem sentido: compras e fretes", () => {
    const service: ReceivedServiceNoteList = { state: "ready", notes: [], total: 0, page: 1, pageCount: 1, totals: { count: 0, amountCents: 0, cancelled: 0 }, truncated: false };
    for (const list of [{ tab: "nfse", result: service }, { tab: "nfce", data: couponData() }] as ReceivedListData[]) {
      expect(render({ tab: list.tab as "nfse" | "nfce", list })).not.toContain("Mostrar notas por situação");
    }
    expect(render({ tab: "cte", list: dfeList({ tab: "cte" }) })).toContain("Mostrar notas por situação");
  });
});

describe("Notas recebidas: compras e fretes", () => {
  it("tabela com data, fornecedor, número, valor, situação e ações", () => {
    const html = render();
    expect([...html.matchAll(/<th scope="col"[^>]*>(?:<span[^>]*>)?([^<]+)/g)].map(match => match[1])).toEqual(["Data", "Fornecedor", "Número", "Valor", "Situação", "Ações"]);
    expect(html).toContain("<caption>Notas de compra em novembro de 2026</caption>");
    expect(html).toContain("<strong>3 notas</strong> em novembro de 2026");
    const [complete, summary, cancelled] = rows(html);
    expect(complete).toContain("12/11/2026");
    expect(complete).toContain("<strong>Atacado Sintético LTDA</strong>");
    expect(complete).toContain("4521<small>Série 1</small>");
    expect(complete).toContain("<strong>R$ 1.849,90</strong>");
    expect(complete).toMatch(/data-tone="ok"[^>]*>Completa</);
    expect(summary).toMatch(/data-tone="warn"[^>]*title="A SEFAZ só liberou os dados principais desta nota até agora[^"]*"[^>]*>Só resumo/);
    expect(cancelled).toMatch(/^<tr data-muted="true">/);
    expect(cancelled).toMatch(/data-tone="bad"[^>]*>Cancelada/);
  });

  it("o documento do fornecedor aparece com o miolo escondido, nunca inteiro", () => {
    const html = render();
    expect(html).toContain("<small>11.•••.•••/0001-81</small>");
    expect(html).toContain("<small>44.•••.•••/0001-99</small>");
    expect(html).not.toContain("11222333000181");
    expect(html).not.toContain("11.222.333/0001-81");
    // Sem CNPJ na nota, a linha diz quem é em vez de inventar documento.
    expect(render({ list: dfeList({ documents: [note({ issuerName: null, issuerDocument: null })] }) })).toContain("Pessoa física ou fornecedor não identificado");
  });

  it("PDF só quando a nota completa chegou; XML sempre, com o nome do fornecedor para leitor de tela", () => {
    const [complete, summary] = rows(render());
    expect(complete).toMatch(/<button [^>]*aria-label="Ver PDF: Atacado Sintético LTDA"[^>]*>(?:<svg[\s\S]*?<\/svg>)?Ver PDF<\/button>/);
    expect(complete).toMatch(/<a href="\/gestao\/api\/fiscal\/recebidas\/aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa\/xml" download=""[^>]*aria-label="Baixar XML: Atacado Sintético LTDA"[^>]*>.*Baixar XML<\/a>/);
    expect(complete).toMatch(/role="group"[^>]*aria-label="Arquivos da nota de Atacado Sintético LTDA"/);
    expect(summary).not.toContain("Ver PDF");
    expect(summary).toContain("/gestao/api/fiscal/recebidas/bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb/xml");
    // Frete não tem PDF, mesmo completo.
    expect(render({ tab: "cte", list: dfeList({ tab: "cte" }) })).not.toContain("Ver PDF");
  });

  it("explica “só resumo” de forma curta, no pé da lista", () => {
    const html = render();
    expect(html).toMatch(/<p[^>]*>“Só resumo” quer dizer que a SEFAZ liberou apenas os dados principais da nota \(fornecedor, valor e data\)\. A nota completa chega depois, sozinha, e então dá para ver o PDF\./);
    expect(html).toContain("Nota recebida não é despesa paga");
  });

  it("com busca ou chip, a faixa da lista diz o que foi encontrado e quanto soma", () => {
    const html = render({ search: "litoral", list: dfeList({ documents: [NOTES[1]], total: 1, amountCents: 52_000 }) });
    expect(html).toContain("<strong>1 nota</strong> em novembro de 2026 para “litoral” · <strong>R$ 520,00</strong>");
    expect(render()).not.toContain("· <strong>R$");
  });

  it("estados vazios: mês sem nota oferece o mês anterior e todos os meses; busca e chip oferecem a saída", () => {
    const empty = dfeList({ documents: [], total: 0, amountCents: 0, filterCounts: dfeFilterCounts([]) });
    const month = render({ list: empty });
    expect(month).toContain("Nenhuma nota de compra em novembro de 2026");
    expect(hrefOf(month, "Ver outubro de 2026")).toBe("/gestao/fiscal/recebidas?aba=nfe&mes=2026-10");
    expect(month).not.toContain("<table");
    // Lista vazia não repete "0 notas" numa faixa; com um chip escolhido, os chips ficam à vista para trocar.
    expect(month).not.toContain("<strong>0 notas</strong>");
    expect(month).not.toContain("Mostrar notas por situação");
    const searched = render({ list: empty, search: "xyz" });
    expect(searched).toContain("Nenhuma nota para esta busca");
    expect(hrefOf(searched, "Limpar a busca")).toBe("/gestao/fiscal/recebidas?aba=nfe");
    const chip = render({ list: empty, filter: "cancelada" });
    expect(chip).toContain("Nenhuma nota de compra “cancelada” em novembro de 2026");
    expect(hrefOf(chip, "Ver todas")).toBe("/gestao/fiscal/recebidas?aba=nfe");
    expect(chip).toContain("Mostrar notas por situação");
    const all = render({ period: { mode: "all" }, list: { ...empty, filterCounts: null, amountCents: null } });
    expect(all).toContain("Nenhuma nota guardada ainda");
  });

  it("leitura que falhou é erro à vista, nunca lista vazia; mês grande avisa o limite", () => {
    const failed = render({ list: dfeList({ available: false, documents: [], total: 0 }) });
    expect(failed).toMatch(/data-tone="bad"[^>]*role="alert"/);
    expect(failed).toContain("Isso não significa que elas não existam");
    expect(failed).not.toContain("Nenhuma nota");
    expect(render({ list: dfeList({ truncatedAt: 2000 }) })).toContain("A lista e os valores consideram as 2.000 notas mais recentes do mês.");
  });
});

describe("Notas recebidas: cupons (NFC-e)", () => {
  const view = (data: CouponListData, extra: Partial<ReceivedNotesViewProps> = {}) => render({ tab: "nfce", list: { tab: "nfce", data }, ...extra });

  it("diz com todas as letras de onde vêm os cupons e leva ao lançamento de compra", () => {
    const html = view(couponData());
    expect(html).toContain("A SEFAZ não envia cupons (NFC-e) de compras automaticamente. Aqui aparecem os cupons lançados em Compras.");
    expect(hrefOf(html, "Lançar compra")).toBe("/contabil/compras/nova");
    expect(html).toContain("Um cupom de compra só aparece aqui quando é lançado em Compras");
    expect(html).toContain("As notas de consumo que a pousada emite para os hóspedes aparecem no primeiro bloco");
    expect(hrefOf(html, "Notas emitidas")).toBe("/gestao/fiscal/emitidas");
  });

  it("cada cupom mostra data, fornecedor, número e valor, e abre o lançamento no sistema de compras", () => {
    const html = view(couponData());
    expect(html).toContain("<caption>Cupons de compra em novembro de 2026</caption>");
    expect(html).toContain("<strong>1 cupom</strong> em novembro de 2026");
    const [row] = rows(html);
    expect(row).toContain("12/11/2026");
    expect(row).toContain("<strong>Mercado Sintético</strong><small>11.•••.•••/0001-81</small>");
    expect(row).toContain("4521<small>Série 1</small>");
    expect(row).toContain("<strong>R$ 184,90</strong>");
    expect(row).toMatch(/data-tone="info"[^>]*>Lançado em Compras/);
    // O lançamento é do sistema principal: o endereço não leva o prefixo da área de gestão.
    expect(hrefOf(row, "Abrir lançamento")).toBe(`/historico/compras/${EXPENSE}/editar`);
    expect(row).toMatch(/<a href="http:\/\/nfce\.sefaz\.ce\.gov\.br\/[^"]+" target="_blank" rel="noopener noreferrer"[^>]*>.*Ver na SEFAZ<\/a>/);
    // A chave inteira não é impressa na tela.
    expect(row.replace(/href="[^"]*"/g, "")).not.toContain(COUPON_KEY);
    expect(row).not.toContain("Baixar XML");
    expect(row).not.toContain("Ver PDF");
  });

  it("cupom sem endereço de consulta não ganha link para fora", () => {
    const html = view(couponData({ coupons: [coupon({ consultUrl: null, supplierName: null, supplierDocument: null, amountCents: null })] }));
    expect(html).not.toContain("Ver na SEFAZ");
    expect(html).toContain("Fornecedor não informado");
    expect(html).toContain("Não informado");
  });

  it("sem cupom no mês: estado vazio com a explicação e o botão que leva ao lançamento de compra", () => {
    const html = view(couponData({ coupons: [], total: 0, amountCents: 0 }));
    expect(html).toContain("Nenhum cupom lançado em novembro de 2026");
    expect(html.match(/A SEFAZ não envia cupons \(NFC-e\) de compras automaticamente/g)).toHaveLength(1);
    expect(html).toMatch(/<a [^>]*data-variant="primary"[^>]*href="\/contabil\/compras\/nova"[^>]*>.*Lançar compra<\/a>/);
    expect(hrefOf(html, "Ver todos os meses")).toBe("/gestao/fiscal/recebidas?aba=nfce&mes=todos");
    expect(html).not.toContain("<table");
    expect(view(couponData({ coupons: [], total: 0 }), { period: { mode: "all" } })).toContain("Nenhum cupom lançado ainda");
  });

  it("leitura incompleta, cortada ou indisponível é dita na tela", () => {
    expect(view(couponData({ complete: false }))).toContain("Parte dos lançamentos de Compras não pôde ser lida agora.");
    expect(view(couponData({ truncated: true }))).toContain("Escolha um mês para ver os demais.");
    const failed = view({ state: "unavailable", reason: "database" });
    expect(failed).toMatch(/data-tone="bad"[^>]*role="alert"/);
    expect(failed).toContain("Os lançamentos de Compras não puderam ser lidos.");
    expect(failed).not.toContain("Nenhum cupom");
    expect(view({ state: "unavailable", reason: "configuration" })).toContain("Esta consulta ainda não foi ligada neste endereço do sistema.");
  });

  it("busca sem resultado oferece limpar a busca, não o lançamento", () => {
    const html = view(couponData({ coupons: [], total: 0 }), { search: "padaria" });
    expect(html).toContain("Nenhum cupom para esta busca");
    expect(hrefOf(html, "Limpar a busca")).toBe("/gestao/fiscal/recebidas?aba=nfce");
  });
});

describe("Notas recebidas: serviços e arquivo histórico", () => {
  const service: ReceivedServiceNoteList = {
    state: "ready", total: 2, page: 1, pageCount: 3, totals: { count: 1, amountCents: 123_450, cancelled: 1 }, truncated: true,
    notes: [
      { nsu: "812", receivedAt: "2026-11-11T10:00:00Z", issuedAt: "2026-11-10T12:30:00Z", providerName: "Oficina Sintética LTDA", providerDocument: "11222333000181", number: "42", amountCents: 123_450, cancelled: false, readable: true },
      { nsu: "811", receivedAt: "2026-11-09T10:00:00Z", issuedAt: null, providerName: null, providerDocument: null, number: null, amountCents: null, cancelled: false, readable: false },
    ],
  };

  it("serviços: PDF só da nota que pôde ser aberta; a que não abriu diz isso", () => {
    const html = render({ tab: "nfse", list: { tab: "nfse", result: service } });
    const [readable, unreadable] = rows(html);
    expect(readable).toContain("<strong>Oficina Sintética LTDA</strong><small>11.•••.•••/0001-81</small>");
    expect(readable).toMatch(/aria-label="Ver PDF: Oficina Sintética LTDA"/);
    expect(readable).toMatch(/data-tone="ok"[^>]*>Completa/);
    expect(unreadable).toContain("Nome indisponível");
    expect(unreadable).toMatch(/data-tone="neutral"[^>]*>Indisponível/);
    expect(unreadable).not.toContain("Ver PDF");
    expect(unreadable).toContain("O arquivo desta nota não pôde ser aberto agora.");
    expect(html).toContain("A busca olhou as 300 notas mais recentes.");
    expect(hrefOf(html, "Próxima")).toBe("/gestao/fiscal/recebidas?aba=nfse&pagina=2");
  });

  it("serviços: consulta desligada ou fora do ar aparece como erro", () => {
    expect(render({ tab: "nfse", list: { tab: "nfse", result: { state: "unavailable", reason: "configuration" } } })).toContain("Esta consulta ainda não foi ligada neste endereço do sistema.");
    expect(render({ tab: "nfse", list: { tab: "nfse", result: { state: "unavailable", reason: "database" } } })).toMatch(/role="alert"/);
  });

  const archive: ArchiveList = {
    state: "ready", total: 1, page: 1, pageCount: 1, totals: { count: 1, amountCents: 45_000 },
    coverage: [{ period: "2026-02", cutoff_date: "2026-02-28", source_rows: 10, imported_rows: 10 }, { period: "2026-03", cutoff_date: "2026-03-15", source_rows: 8, imported_rows: 8 }],
    entries: [{ id: "dddddddd-dddd-4ddd-8ddd-dddddddddddd", model: "CTE", company_role: "recipient", access_key_suffix: "12345678", issued_at: "2026-03-05T12:00:00Z", pdf_available: true, supplier_name: "Transportes Sul", note_amount_cents: 45_000 }],
  };
  const archiveView = (extra: Partial<ReceivedNotesViewProps> = {}, monthsOpen = false) => render({
    tab: "arquivo", period: { mode: "month", month: "2026-03" }, list: { tab: "arquivo", result: archive, model: "CTE", role: "recipient", monthsOpen }, ...extra,
  });

  it("arquivo: os filtros de sempre (busca, mês, tipo e vínculo) numa barra só", () => {
    const html = archiveView();
    const form = /<form [^>]*role="search"[^>]*>((?:(?!<\/form>).)*)<\/form>/.exec(html)![0];
    expect(form).toContain('<input type="hidden" name="aba" value="arquivo"/>');
    expect(form).toMatch(/<select name="mes"><option value="">Todos os meses<\/option><option value="2026-03" selected="">março de 2026<\/option><option value="2026-02">fevereiro de 2026<\/option><\/select>/);
    expect(form).toMatch(/<select name="modelo">.*<option value="CTE" selected="">Fretes \(CT-e\)<\/option>/);
    expect(form).toMatch(/<select name="papel">.*<option value="recipient" selected="">Recebidas<\/option>/);
    expect(hrefOf(form, "Limpar")).toBe("/gestao/fiscal/recebidas?aba=arquivo");
    // No arquivo não há seletor de mês com setas nem chips.
    expect(html).not.toContain("Mês das notas");
    expect(html).not.toContain("Mostrar notas por situação");
    // O resumo do topo continua sendo o do mês atual.
    expect(html).toContain("Resumo de novembro de 2026");
    expect(html).toContain("O arquivo histórico é consultado à parte");
  });

  it("arquivo: linha com tipo, vínculo, PDF e XML; páginas mantêm tipo e vínculo", () => {
    const html = archiveView({ list: { tab: "arquivo", result: { ...archive, pageCount: 2 }, model: "CTE", role: "recipient", monthsOpen: false } });
    const [row] = rows(html);
    expect(row).toContain("<strong>Transportes Sul</strong><small>Documento final 12345678</small>");
    expect(row).toContain("Frete (CT-e)<small>Recebida</small>");
    expect(row).toMatch(/aria-label="Ver PDF: Transportes Sul"/);
    expect(row).toContain('href="/gestao/api/fiscal/sieg/dddddddd-dddd-4ddd-8ddd-dddddddddddd/xml"');
    expect(html).toContain("<strong>1 documento</strong> em março de 2026 · <strong>R$ 450,00</strong>");
    expect(hrefOf(html, "Próxima")).toBe("/gestao/fiscal/recebidas?aba=arquivo&mes=2026-03&modelo=CTE&papel=recipient&pagina=2");
  });

  it("arquivo: a lista de meses importados fica recolhida e abre pelo endereço antigo de cobertura", () => {
    expect(archiveView()).toMatch(/<details[^>]*><summary>Meses importados neste arquivo<\/summary>/);
    expect(archiveView()).not.toMatch(/<details[^>]* open=""/);
    const open = archiveView({}, true);
    expect(open).toMatch(/<details[^>]* open=""[^>]*><summary>Meses importados neste arquivo<\/summary>/);
    expect(open).toContain("<strong>março de 2026</strong>");
    expect(open).toMatch(/data-tone="warn"[^>]*>Importado em parte/);
    expect(open).toMatch(/data-tone="ok"[^>]*>Mês completo/);
    expect(open).toContain("8 de 8");
    expect(open).toContain("15/03/2026");
  });

  it("arquivo indisponível é erro à vista e não mostra filtros que não funcionariam", () => {
    const html = render({ tab: "arquivo", period: { mode: "all" }, list: { tab: "arquivo", result: { state: "unavailable", reason: "database" }, model: "all", role: "all", monthsOpen: false } });
    expect(html).toContain("Arquivo indisponível agora");
    expect(html).not.toContain("<form");
  });
});

describe("Notas recebidas: notas de consumo emitidas pela pousada na aba de cupons", () => {
  const NOTE_ID = "dddddddd-dddd-4ddd-8ddd-dddddddddddd";
  const issuedNote = (extra: Partial<IssuedConsumptionNote> = {}): IssuedConsumptionNote => ({
    id: NOTE_ID, number: "1", series: 1, date: "2026-11-20T15:00:00Z", reservationReference: "SINT1", amountCents: 7_600,
    state: "issued", detail: null, consumerIdentified: false, ...extra,
  });
  const issuedRead = (notes: IssuedConsumptionNote[] = [issuedNote()], extra: Partial<Extract<IssuedConsumptionRead, { state: "ready" }>> = {}): IssuedConsumptionRead =>
    ({ state: "ready", notes, total: notes.length, truncated: false, ...extra });
  const view = (data: CouponListData, issued: IssuedConsumptionRead, extra: Partial<ReceivedNotesViewProps> = {}) =>
    render({ tab: "nfce", list: { tab: "nfce", data, issued }, ...extra });

  it("primeiro as emitidas pela pousada, depois os cupons de compras; cada bloco com a sua contagem", () => {
    const html = view(couponData(), issuedRead());
    expect(html.indexOf("Emitidas pela pousada")).toBeGreaterThan(-1);
    expect(html.indexOf("Emitidas pela pousada")).toBeLessThan(html.indexOf("Cupons de compras (lançados em Compras)"));
    expect(html).toContain("<strong>Emitidas pela pousada</strong> · <strong>1 nota de consumo</strong> · <strong>R$ 76,00</strong>");
    expect(html).toContain("<strong>Cupons de compras (lançados em Compras)</strong> · <strong>1 cupom</strong> · <strong>R$ 184,90</strong>");
    expect(html).toContain("<caption>Notas de consumo emitidas pela pousada em novembro de 2026</caption>");
    expect(html).toContain("<caption>Cupons de compra em novembro de 2026</caption>");
  });

  it("a linha mostra data, número, reserva com link, cliente sem documento, valor, situação, PDF e XML", () => {
    const [row] = rows(view(couponData(), issuedRead()));
    expect(row).toContain("20/11/2026");
    expect(row).toContain("<strong>Nota nº 1</strong><small>Série 1</small>");
    expect(hrefOf(row, "Reserva SINT1")).toBe("/gestao/reservas/SINT1#notas");
    expect(row).toContain("Consumidor sem identificação");
    expect(row).toContain("<strong>R$ 76,00</strong>");
    expect(row).toContain("Emitida");
    expect(row).toContain("Ver PDF");
    expect(hrefByLabel(row, "Baixar XML: nota de consumo nº 1")).toBe(`/gestao/api/fiscal/nfce/${NOTE_ID}/xml`);
    const identified = rows(view(couponData(), issuedRead([issuedNote({ consumerIdentified: true })])))[0];
    expect(identified).toContain("Cliente identificado na nota");
    // Nunca CPF nem CNPJ na tela.
    expect(identified).not.toMatch(/\d{3}\.\d{3}\.\d{3}-\d{2}/);
  });

  it("nota cancelada aparece apagada e fica fora do valor do bloco", () => {
    const html = view(couponData(), issuedRead([issuedNote(), issuedNote({ id: "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee", number: "2", state: "cancelled", detail: "Motivo sintético" })]));
    expect(html).toContain("<strong>2 notas de consumo</strong> · <strong>R$ 76,00</strong> · 1 cancelada fora do valor");
    expect(html).toContain("Motivo sintético");
  });

  it("sem cupom de compra no mês, mas com nota emitida: nada de estado vazio, só uma linha curta no bloco de compras", () => {
    const html = view(couponData({ coupons: [], total: 0, amountCents: 0 }), issuedRead());
    expect(html).not.toContain("Nenhuma nota");
    expect(html).toContain("Cupons de compras (lançados em Compras)");
    expect(html).toContain("Nenhum cupom lançado em novembro de 2026.");
    expect(hrefOf(html, "Lançar compra")).toBe("/contabil/compras/nova");
    // O estado vazio (com o botão grande) só aparece quando os dois blocos estão vazios.
    expect(html).not.toMatch(/<a [^>]*data-variant="primary"[^>]*href="\/contabil\/compras\/nova"/);
    const empty = view(couponData({ coupons: [], total: 0, amountCents: 0 }), issuedRead([]));
    expect(empty).toMatch(/<a [^>]*data-variant="primary"[^>]*href="\/contabil\/compras\/nova"[^>]*>.*Lançar compra<\/a>/);
    expect(empty).not.toContain("Emitidas pela pousada");
    // A linha curta mantém a saída para todos os meses.
    expect(hrefOf(html, "Ver todos os meses")).toBe("/gestao/fiscal/recebidas?aba=nfce&mes=todos");
  });

  it("com nota emitida e leitura de Compras incompleta ou cortada, o bloco de compras avisa em vez de dizer que não há cupom", () => {
    const incomplete = view(couponData({ coupons: [], total: 0, amountCents: 0, complete: false }), issuedRead());
    expect(incomplete).toContain("Emitidas pela pousada");
    expect(incomplete).toContain("Lista incompleta");
    expect(incomplete).not.toContain("Nenhum cupom lançado em novembro de 2026.");
    expect(hrefOf(incomplete, "Ver todos os meses")).toBe("/gestao/fiscal/recebidas?aba=nfce&mes=todos");
    const truncated = view(couponData({ coupons: [], total: 0, amountCents: 0, truncated: true }), issuedRead());
    expect(truncated).toContain("Há lançamentos mais antigos");
    expect(truncated).not.toContain("Nenhum cupom lançado em novembro de 2026.");
  });

  it("a busca por fornecedor vale só para as compras: o bloco das emitidas some e a tela diz isso", () => {
    const html = view(couponData(), issuedRead(), { search: "mercado" });
    expect(html).not.toContain("Notas de consumo emitidas pela pousada em");
    expect(html).toContain("A busca por fornecedor vale só para os cupons de compra.");
    expect(html).toContain("<strong>1 cupom</strong> em novembro de 2026 para “mercado”");
  });

  it("leitura das emitidas que falhou é dita na tela, sem esconder os cupons; lista cortada avisa", () => {
    const failed = view(couponData(), { state: "unavailable" });
    expect(failed).toContain("As notas de consumo emitidas não puderam ser lidas.");
    expect(failed).toContain("<caption>Cupons de compra em novembro de 2026</caption>");
    expect(view(couponData(), issuedRead([issuedNote()], { total: 250, truncated: true }))).toContain("A lista mostra as mais recentes: 1 de 250.");
  });

  it("o cartão de cupons de compra continua só com compras e ganha uma linha discreta com as notas de consumo emitidas", () => {
    const html = render({ summary: { ...props().summary, nfceIssued: { count: 1, amountCents: 7_600, cancelled: 0 } } });
    const card = new RegExp(`<a [^>]*href="([^"]+)"[^>]*>(?:(?!</a>).)*em cupons de compra(?:(?!</a>).)*</a>`).exec(html)?.[0] ?? "";
    expect(card).toContain("R$ 184,90");
    expect(card).toContain("1 cupom lançado");
    expect(card).toContain("+ 1 nota de consumo emitida, R$ 76,00");
    expect(render({ summary: { ...props().summary, nfceIssued: { count: 0, amountCents: 0 } } })).not.toContain("nota de consumo emitida");
    // Leitura cortada: a linha não passa a soma parcial por número certo.
    const partial = render({ summary: { ...props().summary, nfceIssued: { count: 200, amountCents: 1_520_000, cancelled: 0, partial: true } } });
    expect(partial).toContain("+ pelo menos 200 notas de consumo emitidas, R$ 15.200,00 · contagem parcial");
    expect(render({ summary: { ...props().summary, nfceIssued: { count: 1, amountCents: 7_600, cancelled: 0, partial: false } } })).not.toContain("parcial");
  });
});

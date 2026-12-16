import { readFileSync } from "node:fs";
import path from "node:path";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn() }) }));

import type { NotePayment } from "@/gestao/lib/finance/note-payment-state";
import { IssuedNoteRowView, paymentText } from "./issued-note-row";
import { ISSUED_TABS, filterIssuedNotes, issuedQuery, issuedTab, issuedTabCounts, type IssuedFilters, type IssuedNoteRow } from "./issued-notes";
import { IssuedNotesView, type IssuedNotesViewProps } from "./issued-view";

const lodging: IssuedNoteRow = {
  key: "nfse:inv-1:11", kind: "nfse", id: "inv-1", number: "15", series: null, date: "2026-11-22T13:00:00Z", reservationReference: "RES01", reservationExternalId: "ext-1",
  amountCents: 90000, state: "issued", detail: null, current: true, accessKey: null, test: false, consumerIdentified: null, checkPending: false, archiveEventId: 1,
  guestName: "Pessoa Teste", recipientName: "Empresa Sintética Ltda",
};
const consumption: IssuedNoteRow = {
  ...lodging, key: "nfce:doc-1", kind: "nfce", id: "doc-1", number: "7", series: 1, date: "2026-11-23T14:00:00Z", amountCents: 4500, archiveEventId: null,
  consumerIdentified: false, recipientName: undefined,
};
const filters: IssuedFilters = { kind: "", state: "", search: "", from: "2026-11-01", to: "2026-11-30", test: false };
const base: IssuedNotesViewProps = {
  filters, periodKey: "2026-11", search: "", rows: [lodging, consumption], page: 1, pageCount: 1,
  totals: { nfse: { issued: 42, issuedCents: 8412000, cancelled: 2, attention: 1 }, nfce: { issued: 133, issuedCents: 1287450, cancelled: 1, attention: 2 }, test: 0 },
  counts: { todas: 181, nfse: 45, nfce: 136, teste: 3 }, hasAnyNote: true, lodgingAvailable: true, consumptionAvailable: true, consumptionLoaded: null,
  nameSearchLimit: null, reservationsAvailable: true, testEnvironment: false, canWrite: true, issuing: { enabled: true, environment: "production" },
  months: ["2026-11", "2026-10"],
};
const render = (props: Partial<IssuedNotesViewProps> = {}) => renderToStaticMarkup(<IssuedNotesView {...base} {...props} />);
const count = (text: string, pattern: RegExp) => (text.match(pattern) ?? []).length;
const tabs = (html: string) => html.match(/<nav[^>]*aria-label="Quais notas mostrar"[^>]*>.*?<\/nav>/)?.[0] ?? "";
const testTab: Partial<IssuedNotesViewProps> = { filters: { ...filters, kind: "nfce", test: true }, totals: null, counts: { teste: 1 },
  rows: [{ ...consumption, key: "nfce:doc-t1", id: "doc-t1", test: true }], issuing: { enabled: true, environment: "homologation" } };

describe("abas de Notas emitidas", () => {
  it("são quatro, na ordem: Todas, Hospedagem, Consumo e Notas de teste", () => {
    expect(ISSUED_TABS.map(tab => tab.label)).toEqual(["Todas", "Hospedagem", "Consumo", "Notas de teste"]);
    expect(issuedTab({ test: false, kind: "" })).toBe("todas");
    expect(issuedTab({ test: false, kind: "nfse" })).toBe("nfse");
    expect(issuedTab({ test: false, kind: "nfce" })).toBe("nfce");
    // A aba de teste só tem notas de consumo: o tipo nunca tira a pessoa dela.
    expect(issuedTab({ test: true, kind: "nfce" })).toBe("teste");
  });

  it("cada aba é um endereço e leva junto situação, busca e período; a página volta para a primeira", () => {
    expect(issuedQuery("todas")).toBe("");
    expect(issuedQuery("nfse")).toBe("tipo=nfse");
    expect(issuedQuery("nfce", { state: "cancelada", q: "maria silva", period: "2026-11" })).toBe("tipo=nfce&estado=cancelada&q=maria+silva&periodo=2026-11");
    expect(issuedQuery("teste", { state: "", q: "", period: "" })).toBe("ambiente=teste");
    expect(issuedQuery("todas", { period: "tudo", page: 1 })).toBe("periodo=tudo");
    expect(issuedQuery("todas", { period: "tudo", page: 3 })).toBe("periodo=tudo&pagina=3");
  });

  it("os contadores contam as linhas da seleção por tipo", () => {
    expect(issuedTabCounts([lodging, consumption, { ...consumption, key: "nfce:doc-2" }])).toEqual({ todas: 3, nfse: 1, nfce: 2 });
    expect(issuedTabCounts([])).toEqual({ todas: 0, nfse: 0, nfce: 0 });
  });

  it("aparecem com o contador de cada uma e só a aba atual marcada", () => {
    const nav = tabs(render({ filters: { ...filters, state: "emitida" }, search: "maria" }));
    expect(count(nav, /<a /g)).toBe(4);
    expect(count(nav, /aria-current="page"/g)).toBe(1);
    expect(nav).toMatch(/<a[^>]*aria-current="page"[^>]*href="\/gestao\/fiscal\/emitidas\?estado=emitida&amp;q=maria&amp;periodo=2026-11"[^>]*>Todas<span[^>]*>181<\/span><\/a>/);
    expect(nav).toMatch(/href="\/gestao\/fiscal\/emitidas\?tipo=nfse&amp;estado=emitida&amp;q=maria&amp;periodo=2026-11"[^>]*>Hospedagem<span[^>]*>45<\/span>/);
    expect(nav).toMatch(/href="\/gestao\/fiscal\/emitidas\?tipo=nfce&amp;estado=emitida&amp;q=maria&amp;periodo=2026-11"[^>]*>Consumo<span[^>]*>136<\/span>/);
    expect(nav).toMatch(/href="\/gestao\/fiscal\/emitidas\?ambiente=teste&amp;estado=emitida&amp;q=maria&amp;periodo=2026-11"[^>]*>Notas de teste<span[^>]*>3<\/span>/);
    expect(tabs(render({ filters: { ...filters, kind: "nfce" } }))).toMatch(/<a[^>]*aria-current="page"[^>]*>Consumo</);
  });

  it("aba sem leitura fica sem contador, em vez de mostrar zero", () => {
    const nav = tabs(render({ counts: { nfce: 136 }, lodgingAvailable: false }));
    expect(nav).toMatch(/>Todas<\/a>/);
    expect(nav).toMatch(/>Hospedagem<\/a>/);
    expect(nav).toMatch(/>Consumo<span[^>]*>136<\/span>/);
    expect(nav).toMatch(/>Notas de teste<\/a>/);
  });
});

describe("pagamento de cada nota", () => {
  const paid: NotePayment = { state: "reconciled", expectedCents: 90000, receivedCents: 90000, reconciledCents: 90000, missingCodes: [], waitingCard: false, offBank: false, ota: false, noCharge: false };
  const payments = { reconciled: 30, partial: 2, pending: 5, none: 3, total: 40 };
  it("mostra o selo, o caminho para conciliar, o filtro e o total do período", () => {
    const html = render({ payments, rows: [{ ...lodging, payment: paid },
      { ...consumption, payment: { ...paid, state: "pending", receivedCents: 4500, expectedCents: 4500, reconciledCents: 0, missingCodes: ["REC-00000077"] } }] });
    expect(html).toMatch(/<th[^>]*>Pagamento<\/th>/);
    expect(html).toMatch(/data-tone="ok"[^>]*>Conciliado<\/span><small>Confirmado no extrato</);
    expect(html).toMatch(/data-tone="warn"[^>]*>A conciliar<\/span><small>R\$\s45,00 recebidos, falta o extrato</);
    expect(html).toContain('href="/gestao/financeiro/conciliacao?sq=REC-00000077&amp;pane=system"');
    expect(html).toContain(">30 de 40<");
    expect(html).toContain("5 a conciliar · 2 em parte · 3 sem recebimento");
    expect(html).toContain("/gestao/fiscal/emitidas?pagamento=a-conciliar&amp;periodo=2026-11");
    expect(html).toContain('name="pagamento"');
  });
  it("leitura falha diz indisponível; nota cancelada não tem pagamento; sem acesso ao financeiro nada aparece", () => {
    const html = render({ payments: "unavailable", rows: [lodging, { ...consumption, state: "cancelled", payment: null }] });
    expect(html).toContain("Consulta indisponível agora");
    expect(html).not.toContain("Sem recebimento</span>");
    expect(html).toContain('aria-label="Não se aplica"');
    expect(render()).not.toContain("Pagamento");
    expect(render({ ...testTab, payments })).not.toContain("Pagamento");
  });
  it("a frase explica o que falta", () => {
    expect(paymentText({ ...paid, offBank: true })).toBe("Dinheiro ou conta fora do banco");
    expect(paymentText({ ...paid, state: "none", receivedCents: 0, ota: true })).toBe("Aguardando o repasse da OTA");
    expect(paymentText({ ...paid, state: "partial", receivedCents: 80000, reconciledCents: 60000, missingCodes: ["REC-1"] }).replace(/\s/g, " "))
      .toBe("R$ 600,00 conciliados, R$ 200,00 sem extrato e falta receber R$ 100,00");
  });
  it("o filtro usa o nome do selo e segue junto nas abas, menos na de teste", () => {
    expect(issuedQuery("nfce", { payment: "a-conciliar" })).toBe("tipo=nfce&pagamento=a-conciliar");
    expect(issuedQuery("teste", { payment: "a-conciliar" })).toBe("ambiente=teste");
    const rows = [{ ...lodging, payment: paid }, { ...consumption, payment: { ...paid, state: "pending" as const } }];
    expect(filterIssuedNotes(rows, { ...filters, payment: "a-conciliar" }).map(row => row.key)).toEqual(["nfce:doc-1"]);
    expect(filterIssuedNotes(rows, { ...filters, payment: "" })).toHaveLength(2);
  });
});

describe("totais do período no topo", () => {
  it("mostram o valor emitido, as notas de cada tipo e as que pedem atenção, antes da lista", () => {
    const html = render();
    expect(html).toMatch(/<h2[^>]*>Novembro de 2026<\/h2>/);
    expect(html).toContain("Notas com valor fiscal neste período, fora 3 canceladas.");
    expect(html).toMatch(/>R\$\s96\.994,50<\/span><span[^>]*>emitidos em notas</);
    expect(html).toMatch(/<a[^>]*href="\/gestao\/fiscal\/emitidas\?tipo=nfse&amp;periodo=2026-11"[^>]*><span[^>]*>42<\/span><span[^>]*>notas de hospedagem emitidas<\/span><span[^>]*>R\$\s84\.120,00</);
    expect(html).toMatch(/<a[^>]*href="\/gestao\/fiscal\/emitidas\?tipo=nfce&amp;periodo=2026-11"[^>]*><span[^>]*>133<\/span><span[^>]*>notas de consumo emitidas<\/span><span[^>]*>R\$\s12\.874,50</);
    expect(html).toMatch(/data-tone="warn"[^>]*><span[^>]*>3<\/span><span[^>]*>notas pedem atenção</);
    expect(html.indexOf("emitidos em notas")).toBeLessThan(html.indexOf('aria-label="Quais notas mostrar"'));
    expect(render({ periodKey: "" })).toMatch(/<h2[^>]*>Últimos 90 dias<\/h2>/);
    expect(render({ periodKey: "tudo" })).toMatch(/<h2[^>]*>Todo o período<\/h2>/);
  });

  it("leitura que falhou vira traço, nunca zero; período com notas demais avisa que a conta é parcial", () => {
    const noLodging = render({ lodgingAvailable: false });
    expect(noLodging).toMatch(/<span[^>]*>—<\/span><span[^>]*>notas de hospedagem emitidas<\/span><span[^>]*>Não foi possível consultar agora</);
    expect(noLodging).toContain("Valor parcial: parte das notas não pôde ser lida agora");
    expect(noLodging).toMatch(/Lista incompleta.*a lista mostra só as de consumo/);
    const many = render({ consumptionLoaded: 1000 });
    expect(many).toMatch(/<span[^>]*>133\+<\/span>/);
    expect(many).toContain("Foram carregadas as 1.000 notas de consumo mais recentes.");
  });

  it("a aba de notas de teste não mostra total nenhum e diz que elas não têm valor fiscal", () => {
    const html = render(testTab);
    expect(html).not.toContain("emitidos em notas");
    expect(html).not.toMatch(/<h2/);
    expect(html).toMatch(/Estas notas são de teste.*não têm valor fiscal/);
    expect(tabs(html)).toMatch(/<a[^>]*aria-current="page"[^>]*>Notas de teste<span[^>]*>1<\/span>/);
    // Na tabela a nota de teste aparece como "Teste": nunca "Emitida", nunca verde.
    const table = html.match(/<table.*<\/table>/)?.[0] ?? "";
    expect(table).toContain(">Teste<");
    expect(table).not.toContain(">Emitida<");
    expect(html).not.toMatch(/data-tone="(success|ok)"/);
  });
});

describe("filtro por mês e busca, numa barra só", () => {
  it("busca, situação e período no mesmo formulário; a aba vai escondida e o tipo não é mais um campo", () => {
    const html = render({ filters: { ...filters, kind: "nfce", state: "cancelada" }, search: "maria" });
    expect(count(html, /<form/g)).toBe(1);
    const form = html.match(/<form[^>]*>.*?<\/form>/)?.[0] ?? "";
    expect(form).toMatch(/^<form[^>]*role="search"[^>]*action="\/gestao\/fiscal\/emitidas"[^>]*method="get"/);
    expect(form).toContain('<input type="hidden" name="tipo" value="nfce"/>');
    expect(form).not.toContain('name="ambiente"');
    expect(form).not.toMatch(/<select name="tipo"/);
    expect(form).toMatch(/<input[^>]*type="search"[^>]*name="q"[^>]*value="maria"/);
    expect(form).toMatch(/<select name="estado">.*<option value="cancelada" selected="">Cancelada<\/option>/);
    expect(form).toMatch(/<select name="periodo"><option value="">Últimos 90 dias<\/option><option value="2026-11" selected="">Novembro de 2026<\/option><option value="2026-10">Outubro de 2026<\/option><option value="tudo">Todo o período<\/option>/);
    expect(form).toMatch(/<a[^>]*href="\/gestao\/fiscal\/emitidas\?tipo=nfce"[^>]*>Limpar<\/a>/);
    expect(render(testTab)).toContain('<input type="hidden" name="ambiente" value="teste"/>');
    expect(render({ periodKey: "" })).not.toContain(">Limpar<");
  });

  it("a paginação leva junto a aba e os filtros", () => {
    const html = render({ filters: { ...filters, kind: "nfse" }, page: 2, pageCount: 3 });
    expect(html).toContain("Página 2 de 3");
    expect(html).toContain('href="/gestao/fiscal/emitidas?tipo=nfse&amp;periodo=2026-11"');
    expect(html).toContain('href="/gestao/fiscal/emitidas?tipo=nfse&amp;periodo=2026-11&amp;pagina=3"');
  });
});

describe("tabela de notas emitidas", () => {
  it("tem as oito colunas na ordem combinada e cada célula leva o rótulo para o cartão do celular", () => {
    const html = render();
    const head = html.match(/<thead>.*?<\/thead>/)?.[0] ?? "";
    expect([...head.matchAll(/<th[^>]*>(?:<span[^>]*>)?([^<]+)/g)].map(match => match[1])).toEqual(
      ["Tipo", "Número", "Data", "Reserva e hóspede", "Para quem", "Valor", "Situação", "Ações"]);
    const row = renderToStaticMarkup(<table><tbody><IssuedNoteRowView row={lodging} canWrite /></tbody></table>);
    expect([...row.matchAll(/<td data-label="([^"]*)"/g)].map(match => match[1])).toEqual(["Tipo", "Número", "Data", "Reserva", "Para quem", "Valor", "Situação", ""]);
    expect(row).toMatch(/<td data-label="Tipo"[^>]*data-primary="true"/);
    expect(row).toMatch(/<td data-label="Valor" data-numeric="true"><div><strong>R\$\s900,00<\/strong>/);
  });

  it("o tipo vem com ícone e nome; a reserva vem com o hóspede e o atalho", () => {
    const html = render();
    expect(html).toMatch(/data-kind="nfse"><span[^>]*><svg[^>]*aria-hidden="true".*?<\/svg><\/span><span[^>]*><strong>Hospedagem<\/strong>/);
    expect(html).toMatch(/data-kind="nfce"><span[^>]*><svg.*?<\/svg><\/span><span[^>]*><strong>Consumo<\/strong>/);
    expect(html).toMatch(/<strong>Pessoa Teste<\/strong><small><a[^>]*href="\/gestao\/reservas\/RES01#notas"[^>]*>Reserva RES01<\/a>/);
    expect(html).toContain("Empresa Sintética Ltda");
    expect(html).toContain("Consumidor sem identificação");
  });

  it("Ver PDF e Baixar XML ficam à vista; Consultar e Cancelar ficam dentro do menu Mais", () => {
    const row = renderToStaticMarkup(<table><tbody><IssuedNoteRowView row={consumption} canWrite issuing={{ enabled: true, environment: "production" }} /></tbody></table>);
    const cell = row.match(/<td data-label="" data-actions="true">.*<\/td>/)?.[0] ?? "";
    const [visible, menu] = cell.split(/<div id="[^"]*" popover="auto"/);
    expect(visible).toMatch(/<button[^>]*data-size="sm"[^>]*>(?:<svg[\s\S]*?<\/svg>)?Ver PDF<\/button>/);
    expect(visible).toMatch(/<a[^>]*href="\/gestao\/api\/fiscal\/nfce\/doc-1\/xml"[^>]*download="nota-consumo-7\.xml"[^>]*>Baixar XML<\/a>/);
    expect(visible).toMatch(/<button[^>]*popoverTarget="[^"]+"[^>]*aria-label="Mais ações: nota de consumo nº 7"[^>]*><span[^>]*>Mais<\/span>/);
    expect(visible).not.toMatch(/Consultar resultado|>Cancelar</);
    expect(menu).toMatch(/<button[^>]*>Consultar resultado<\/button>/);
    expect(menu).toMatch(/<button[^>]*data-danger="true"[^>]*>Cancelar<\/button>/);
    // O botão "Mais" abre exatamente o menu que vem logo depois dele.
    const target = cell.match(/popoverTarget="([^"]+)"/)?.[1];
    expect(cell).toContain(`<div id="${target}" popover="auto"`);
  });

  it("nota de hospedagem: o XML do cancelamento e o caminho para a reserva também vão para o menu Mais", () => {
    const cancelled = renderToStaticMarkup(<table><tbody><IssuedNoteRowView row={{ ...lodging, state: "cancelled", current: false }} canWrite /></tbody></table>);
    const [visible, menu] = cancelled.split(/<div id="[^"]*" popover="auto"/);
    expect(visible).toContain("Ver PDF");
    expect(visible).toMatch(/>Baixar XML<\/a>/);
    expect(visible).not.toContain("Baixar XML do cancelamento");
    expect(menu).toMatch(/download="nota-hospedagem-15-cancelamento\.xml"[^>]*>Baixar XML do cancelamento<\/a>/);
    const issued = renderToStaticMarkup(<table><tbody><IssuedNoteRowView row={lodging} canWrite /></tbody></table>);
    expect(issued.split(/<div id="[^"]*" popover="auto"/)[1]).toMatch(/<a[^>]*href="\/gestao\/reservas\/RES01#notas"[^>]*>Cancelar ou conferir na reserva<\/a>/);
  });

  it("linha sem ação de uso raro não ganha menu; nota sem arquivo mostra à vista a única coisa a fazer", () => {
    const readOnly = renderToStaticMarkup(<table><tbody><IssuedNoteRowView row={{ ...lodging, reservationReference: null }} canWrite={false} /></tbody></table>);
    expect(readOnly).toContain("Ver PDF");
    expect(readOnly).not.toMatch(/popover|>Mais</);
    const waiting = renderToStaticMarkup(<table><tbody><IssuedNoteRowView row={{ ...consumption, state: "processing" }} canWrite issuing={{ enabled: true, environment: "production" }} /></tbody></table>);
    expect(waiting).toMatch(/<button[^>]*>Consultar resultado<\/button>/);
    expect(waiting).not.toMatch(/popover|>Mais</);
    const rejected = renderToStaticMarkup(<table><tbody><IssuedNoteRowView row={{ ...lodging, number: null, state: "rejected", archiveEventId: null }} canWrite /></tbody></table>);
    expect(rejected).toMatch(/<a[^>]*href="\/gestao\/reservas\/RES01#notas"[^>]*>Resolver na reserva<\/a>/);
    expect(rejected).not.toMatch(/popover|>Mais</);
  });

  it("quando a tela é estreita, número e para quem descem para dentro de outras colunas, sem sumir", () => {
    const row = renderToStaticMarkup(<table><tbody><IssuedNoteRowView row={lodging} canWrite /></tbody></table>);
    expect(row).toMatch(/<small>NFS-e<span class="[^"]*numberInline[^"]*"> nº 15<\/span><\/small>/);
    expect(row).toMatch(/<small class="[^"]*recipientInline[^"]*">Para: Empresa Sintética Ltda<\/small>/);
    const css = readFileSync(path.resolve(__dirname, "issued.module.css"), "utf8");
    // Escondidos por padrão; só aparecem na faixa em que as colunas "Número" e "Para quem" são escondidas.
    expect(css).toMatch(/\.tableFit \.recipientInline, \.tableFit \.numberInline \{ display: none; \}/);
    expect(css).toMatch(/@container \(min-width: 900\.02px\) and \(max-width: 1100px\) \{[^}]*th:nth-child\(2\)[^}]*td:nth-child\(5\) \{ display: none; \}\s*\.tableFit \.recipientInline \{ display: block; \}\s*\.tableFit \.numberInline \{ display: inline; \}/);
  });
});

describe("lista vazia e conferência com o portal", () => {
  it("sem nenhuma nota convida a emitir; com filtro que não acha nada, oferece limpar", () => {
    const none = render({ rows: [], hasAnyNote: false, counts: { todas: 0, nfse: 0, nfce: 0 } });
    expect(none).toContain("Nenhuma nota nesta seleção");
    expect(none).toMatch(/<a[^>]*href="\/gestao\/fiscal\/emissao"[^>]*>Abrir Emitir notas<\/a>/);
    expect(none).not.toContain("<table");
    const filtered = render({ rows: [], search: "zzz" });
    expect(filtered).toContain("Ajuste a busca, a situação ou o período para ver outras notas.");
    expect(filtered).toMatch(/<a[^>]*href="\/gestao\/fiscal\/emitidas"[^>]*>Limpar os filtros<\/a>/);
    expect(render({ ...testTab, rows: [], hasAnyNote: false })).toContain("Notas de teste só aparecem enquanto a nota de consumo estiver no ambiente de teste.");
  });

  it("a conferência com o portal nacional continua a um clique, menos na aba de teste", () => {
    expect(render()).toMatch(/<summary>Conferir com o portal nacional de notas de serviço<\/summary>.*href="\/gestao\/fiscal\/emitidas\?origem=portal"/);
    expect(render(testTab)).not.toContain("origem=portal");
  });

  it("um título só, a ação principal é Emitir notas e o texto não usa sigla técnica nem diz quarto", () => {
    const html = render({ canWrite: false, testEnvironment: true, nameSearchLimit: 300, reservationsAvailable: false });
    expect(count(html, /<h1/g)).toBe(1);
    expect(html).toMatch(/<a[^>]*data-variant="primary"[^>]*href="\/gestao\/fiscal\/emissao"[^>]*>.*?Emitir notas<\/a>/);
    expect(count(html, /data-variant="primary"/g)).toBe(1);
    expect(html).toContain("A nota de consumo está em ambiente de teste");
    expect(html).toContain("A busca por nome de quem recebeu a nota olhou as 300 notas de hospedagem mais recentes da seleção.");
    expect(html).toContain("Reservas indisponíveis no momento");
    expect(html).toContain("Seu acesso permite consultar; cancelar, consultar resposta e baixar o XML da nota de hospedagem exigem um administrador.");
    const text = html.replace(/<[^>]+>/g, " ");
    expect(text).not.toMatch(/\b(NSU|cStat|DPS|mTLS)\b/);
    expect(text).not.toMatch(/quarto/i);
  });
});

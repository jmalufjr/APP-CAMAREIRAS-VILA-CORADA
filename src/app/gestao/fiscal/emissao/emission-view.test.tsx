import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import type { NoteState, ReservationNotesSummary } from "@/gestao/lib/integrations/fiscal/notes-contract";

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn() }) }));

import { EmissionRowActionsView, type IssueDialogProps } from "./emission-row-actions";
import { EmissionView, type EmissionListRow, type EmissionRowProps, type EmissionViewProps } from "./emission-view";

// A página de verdade liga a confirmação compartilhada com a reserva (emission-row.tsx); aqui entra uma de mentira.
function FakeDialog(props: IssueDialogProps) { return <div data-testid="confirmacao" data-kind={props.kind} />; }
function Row(props: EmissionRowProps) { return <EmissionRowActionsView {...props} Dialog={FakeDialog} />; }

function notes(lodging: string, consumption: string, extra: { lodging?: Record<string, unknown>; consumption?: Record<string, unknown> } = {}): ReservationNotesSummary {
  return {
    lodging: { state: lodging as NoteState, ...extra.lodging },
    consumption: { state: consumption as NoteState, count: 1, issuedCount: 0, pendingCount: 1, hasTestNote: false, ...extra.consumption },
  };
}
const ACCOUNT = "00000000-0000-4000-8000-00000000000a";
const split = { ownNoteCents: 14200, adjustedCents: 0, manualCents: 0, consumptionCents: [14200], accountIds: [ACCOUNT] };
const pendingRow: EmissionListRow = {
  key: "ext-1", reference: "RES01", guest: "Pessoa Teste", stay: "12/11/2026 a 15/11/2026", status: "Faltam as notas de hospedagem e de consumo", pending: true,
  notes: notes("pending", "pending"), split, expectedCents: 185000, differenceCents: null, actions: { lodging: true, consumption: true, consumptionIsTest: false },
};
const settledRow: EmissionListRow = {
  key: "ext-2", reference: "RES02", guest: "Outra Hóspede", stay: "01/11/2026 a 04/11/2026", status: "Nada pendente", pending: false,
  notes: notes("issued", "not_applicable", { lodging: { number: "15", amountCents: 90000, scope: "total" } }),
  split: { ownNoteCents: 0, adjustedCents: 0, manualCents: 0, consumptionCents: [], accountIds: [] }, expectedCents: null, differenceCents: 0, actions: { lodging: false, consumption: false, consumptionIsTest: false },
};
const base: EmissionViewProps = {
  summary: { reservations: 30, lodgingMissing: 2, consumptionAccountsMissing: 1, problemNotes: 0, unknown: 0, testNotes: 0 },
  filter: "pendentes", period: { key: "60", days: 60, label: "Últimos 60 dias" }, periodChosen: false, search: "",
  rows: [pendingRow, settledRow], total: 2, page: 1, pageCount: 1, testEnvironment: false, lodgingAvailable: true, consumptionAvailable: true,
  consumptionNoteLive: true, canWrite: true, Row,
};
const render = (props: Partial<EmissionViewProps> = {}) => renderToStaticMarkup(<EmissionView {...base} {...props} />);
const count = (text: string, pattern: RegExp) => (text.match(pattern) ?? []).length;
const stat = (html: string, label: string) => html.match(new RegExp(`<(a|div)[^>]*data-tone="[a-z]+"[^>]*>(?:(?!</\\1>).)*${label}(?:(?!</\\1>).)*</\\1>`))?.[0] ?? "";

describe("Emitir notas: cabeçalho e resumo do período", () => {
  it("tem um título só, a trilha Fiscal e nenhum menu de seções na página", () => {
    const html = render();
    expect(count(html, /<h1/g)).toBe(1);
    expect(html).toMatch(/<h1[^>]*>Emitir notas<\/h1>/);
    expect(html).toMatch(/<a[^>]*href="\/gestao\/fiscal"[^>]*>Fiscal<\/a>/);
    for (const other of ["Visão geral", "Notas recebidas", "Produtos", "Situação"]) expect(html).not.toContain(`>${other}<`);
    expect(html).toContain('href="/gestao/fiscal/emitidas"');
  });

  it("mostra os três números do período e cada cartão leva à lista já filtrada", () => {
    const html = render({ periodChosen: true, period: { key: "180", days: 180, label: "Últimos 6 meses" } });
    const lodging = stat(html, "reservas sem nota de hospedagem");
    expect(lodging).toMatch(/^<a/);
    expect(lodging).toContain('href="/gestao/fiscal/emissao?falta=hospedagem&amp;periodo=180"');
    expect(lodging).toContain('data-tone="warn"');
    expect(lodging).toMatch(/>2</);
    const consumption = stat(html, "conta de consumo sem nota");
    expect(consumption).toContain('href="/gestao/fiscal/emissao?falta=consumo&amp;periodo=180"');
    expect(consumption).toMatch(/>1</);
    // Sem nada a resolver o cartão fica verde e deixa de ser link.
    const problems = stat(html, "notas com problema");
    expect(problems).toMatch(/^<div/);
    expect(problems).toContain('data-tone="ok"');
    expect(problems).not.toContain("Mostrar");
  });

  it("avisa quando as notas de consumo são de teste, quando a consulta veio incompleta e quando a pessoa só consulta", () => {
    expect(render()).not.toMatch(/ambiente de teste|Consulta incompleta|Seu acesso permite consultar/);
    expect(render({ testEnvironment: true })).toContain("Nota de consumo em ambiente de teste");
    expect(render({ consumptionAvailable: false })).toMatch(/Consulta incompleta.*As notas de consumo não puderam ser consultadas agora/);
    expect(render({ lodgingAvailable: false })).toContain("As notas de hospedagem não puderam ser consultadas agora");
    expect(render({ canWrite: false })).toMatch(/Seu acesso permite consultar.*Emitir exige um administrador\./);
  });
});

describe("Emitir notas: filtros numa barra só", () => {
  it("busca, mostrar e período ficam no mesmo formulário, com o que está escolhido", () => {
    const html = render({ filter: "consumo", search: "maria", periodChosen: true, period: { key: "30", days: 30, label: "Últimos 30 dias" } });
    expect(count(html, /<form/g)).toBe(1);
    const form = html.match(/<form[^>]*>.*?<\/form>/)?.[0] ?? "";
    expect(form).toMatch(/^<form[^>]*role="search"[^>]*action="\/gestao\/fiscal\/emissao"[^>]*method="get"/);
    expect(form).toMatch(/<input[^>]*type="search"[^>]*name="q"[^>]*value="maria"/);
    expect(form).toMatch(/<select name="falta">.*<option value="consumo" selected="">Falta nota de consumo<\/option>/);
    expect(form).toMatch(/<select name="periodo">.*<option value="30" selected="">Últimos 30 dias<\/option>/);
    expect(form).toMatch(/<button[^>]*type="submit"[^>]*>Filtrar<\/button>/);
    expect(form).toMatch(/<a[^>]*href="\/gestao\/fiscal\/emissao"[^>]*>Limpar<\/a>/);
    // Sem filtro nenhum não há o que limpar.
    expect(render()).not.toContain(">Limpar<");
  });

  it("a paginação leva junto a busca, o filtro e o período", () => {
    const html = render({ filter: "todas", search: "maria", periodChosen: true, period: { key: "tudo", days: null, label: "Todas" }, total: 60, page: 2, pageCount: 3 });
    expect(html).toContain("Página 2 de 3");
    expect(html).toContain('href="/gestao/fiscal/emissao?q=maria&amp;falta=todas&amp;periodo=tudo"');
    expect(html).toContain('href="/gestao/fiscal/emissao?q=maria&amp;falta=todas&amp;periodo=tudo&amp;pagina=3"');
    expect(html).toContain("Todas as reservas conhecidas pelo sistema · 60 reservas nesta lista");
    expect(render()).not.toContain("Página 1 de 1");
  });
});

describe("Emitir notas: cada reserva é um cartão-linha", () => {
  const html = render();
  const list = html.match(/<ul[^>]*aria-label="Reservas encerradas"[^>]*>(.*)<\/ul>/)?.[1] ?? "";
  const cards = list.split(/(?=<li class="[^"]*row[^"]*")/).filter(Boolean);

  it("mostra hóspede, reserva, estadia e o que falta", () => {
    expect(cards).toHaveLength(2);
    expect(html).not.toContain("<table");
    expect(cards[0]).toContain("Pessoa Teste");
    expect(cards[0]).toContain("Reserva RES01");
    expect(cards[0]).toContain("12/11/2026 a 15/11/2026");
    expect(cards[0]).toMatch(/data-pending="true"[^>]*>Faltam as notas de hospedagem e de consumo</);
    expect(cards[0]).toMatch(/<a[^>]*href="\/gestao\/reservas\/RES01#notas"[^>]*>Abrir a reserva<\/a>/);
    expect(cards[1]).toMatch(/<p class="[^"]*">Nada pendente<\/p>/);
    expect(cards[1]).toContain("Ver na reserva");
  });

  it("tem as duas colunas, Hospedagem e Consumo, cada uma com valor, selo e botão de emitir quando há o que emitir", () => {
    const [who, lodging, consumption] = cards[0].split(/<div class="[^"]*col[^"]*">/);
    expect(who).not.toMatch(/<button/);
    expect(lodging).toMatch(/>Hospedagem<\/span><span[^>]*data-tone="warn"[^>]*>Pendente<\/span>/);
    expect(lodging).toMatch(/<strong[^>]*>R\$\s1\.850,00<\/strong>/);
    expect(lodging).toMatch(/<button[^>]*aria-label="Emitir a nota de hospedagem de Pessoa Teste, reserva RES01"[^>]*>Emitir hospedagem<\/button>/);
    expect(lodging).not.toContain("Emitir consumo");
    expect(consumption).toMatch(/>Consumo<\/span><span[^>]*data-tone="warn"[^>]*>Pendente<\/span>/);
    expect(consumption).toMatch(/<strong[^>]*>R\$\s142,00<\/strong>/);
    expect(consumption).toMatch(/<button[^>]*>Emitir consumo<\/button>/);
    // Reserva em dia: o valor e o selo continuam lá, sem botão de emitir. Nada é enviado antes de um clique.
    expect(cards[1]).toMatch(/data-tone="ok"[^>]*>Emitida<\/span>/);
    expect(cards[1]).toMatch(/R\$\s900,00/);
    expect(cards[1]).toContain("Não se aplica");
    expect(cards[1]).not.toMatch(/Emitir (hospedagem|consumo)/);
    expect(html).not.toContain('data-testid="confirmacao"');
  });
});

describe("Emitir notas: lista vazia", () => {
  it("comemora quando não há nada pendente, com as saídas para ver tudo", () => {
    const html = render({ rows: [], total: 0 });
    expect(html).toMatch(/role="status"[^>]*>.*Tudo emitido.*Todas as reservas encerradas deste período estão com as notas em dia\./);
    expect(html).toContain('href="/gestao/fiscal/emissao?falta=todas"');
    expect(html).toContain("Ver todas as reservas encerradas");
    expect(render({ rows: [], total: 0, filter: "hospedagem" })).toContain("Notas de hospedagem em dia");
    expect(render({ rows: [], total: 0, filter: "consumo" })).toContain("Notas de consumo em dia");
    expect(render({ rows: [], total: 0, filter: "problemas" })).toContain("Nenhuma nota com problema");
  });

  it("não comemora quando a consulta veio incompleta, quando é busca sem resultado ou quando a lista é de todas", () => {
    const partial = render({ rows: [], total: 0, consumptionAvailable: false });
    expect(partial).not.toContain("Tudo emitido");
    expect(partial).toContain("Nada pendente entre o que foi consultado");
    const searched = render({ rows: [], total: 0, search: "zzz", filter: "consumo" });
    expect(searched).not.toContain("em dia");
    expect(searched).toContain("Nenhuma reserva encontrada");
    expect(searched).toMatch(/<a[^>]*href="\/gestao\/fiscal\/emissao\?falta=consumo"[^>]*>Limpar a busca<\/a>/);
    const all = render({ rows: [], total: 0, filter: "todas" });
    expect(all).not.toContain("Tudo emitido");
    expect(all).toContain("Nenhuma reserva encerrada neste período");
  });
});

describe("Emitir notas: texto de tela", () => {
  it("fala português simples, sem siglas técnicas e sem dizer quarto", () => {
    const text = render({ testEnvironment: true, canWrite: false }).replace(/<[^>]+>/g, " ");
    expect(text).not.toMatch(/\b(NSU|cStat|DPS|mTLS|NFS-e|NFC-e|SEFIN)\b/);
    expect(text).not.toMatch(/quarto/i);
    expect(text).toContain("Cada botão mostra o valor e só envia depois da sua confirmação.");
  });
});

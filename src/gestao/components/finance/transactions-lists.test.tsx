import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import type { BreakdownLine } from "@/gestao/lib/finance/transaction-classification";
import { parseTransactionsQuery } from "@/gestao/lib/finance/transactions-view";
import { TransactionCategoryBreakdown } from "./transaction-category-breakdown";
import { TransactionsScreen } from "./transactions-screen";

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn(), replace: vi.fn() }) }));
vi.mock("next/form", () => ({ default: ({ children }: { children: React.ReactNode }) => <form>{children}</form> }));

describe("TransactionsScreen", () => {
  const line = (count: number, cents: number) => ({ count, cents });
  const totals = { all: line(3, 55000), pending: line(1, 20000), done: line(2, 35000), cancelled: line(4, 100) };
  const render = (raw: Record<string, string>, over: object = {}) => renderToStaticMarkup(<TransactionsScreen query={parseTransactionsQuery(raw)} today="2026-12-16" totals={totals}
    receipts={[]} page={1} pages={3} accounts={[]} canEdit {...over}/>).replace(/\u00a0/g, " ");
  it("abas só do sistema, com quantidade e valor, e nada do extrato", () => {
    const html = render({ month: "2026-11", situation: "pending" });
    for (const text of ["Todas", "Pendentes", "Conciliadas", "R$ 200,00", "Nova entrada", "Ver canceladas (4)", "Página 1 de 3", "está tudo conciliado"]) expect(html).toContain(text);
    for (const text of ["extrato", "Resultado", "por tipo", "view="]) expect(html).not.toContain(text);
    expect(html).toContain("/financeiro/transacoes?month=2026-11&amp;situation=done");
    expect(html.match(/aria-current="page"/g)).toHaveLength(2);
    expect(html).toContain("/financeiro/transacoes?month=2026-11&amp;flow=out");
  });
  it("abre em Tudo, com o aviso de que só há entradas; Entradas separa e guarda o lado na busca", () => {
    const current = (html: string) => [...html.matchAll(/<a\b[^>]*aria-current="page"[^>]*>.*?<b>(.*?)<\/b>/g)].map(match => match[1]);
    const all = render({}), entries = render({ flow: "in" });
    expect(current(all)).toEqual(["Tudo", "Todas"]); expect(current(entries)).toEqual(["Entradas", "Todas"]);
    expect(current(render({ flow: "out" }))).toEqual(["Saídas"]);
    expect(all).toContain("Por enquanto só há entradas"); expect(entries).not.toContain("Por enquanto só há entradas");
    expect(all).not.toContain('name="flow"'); expect(entries).toContain('name="flow" value="in"');
    expect(all).toContain("Nova entrada"); expect(entries).toContain("Nova entrada");
  });
  it("saídas: a aba existe, diz que o lançamento ainda não está disponível e leva ao extrato", () => {
    const html = render({ flow: "out", month: "2026-11" }, { totals: null });
    for (const text of ["Nenhuma saída lançada", "ainda não está disponível", "/financeiro/conciliacao?direction=debit&amp;month=2026-11"]) expect(html).toContain(text);
    for (const text of ["Nova entrada", "Pendentes", "Nenhuma transação"]) expect(html).not.toContain(text);
  });
  it("uma transação só, e leitura que falhou", () => {
    const html = render({ receiptId: "0b0e3f0a-6a55-4d0c-9a51-3c1f1f3d2a10" }, { totals: null, pages: 1 });
    expect(html).toContain("Ver todas as transações"); expect(html).not.toContain("Pendentes");
    expect(render({}, { totals: null, receipts: null, pages: 1 })).toContain("indisponíveis");
  });
});

describe("TransactionCategoryBreakdown", () => {
  const lines: BreakdownLine[] = [
    { key: "lodging_direct", label: "Hospedagem direta", source: "system", count: 3, cents: 90000, percent: 90 },
    { key: "resgate_aplicacao", label: "Resgate de aplicação", source: "statement", count: 1, cents: 10000, percent: 10 },
  ];
  it("mostra valor, quantidade, parte do total e barra; sem links", () => {
    const html = renderToStaticMarkup(<TransactionCategoryBreakdown tone="in" title="Entradas por tipo" hint="x" lines={lines} totalCents={100000} emptyText="Nada"/>);
    expect(html).toContain("R$ 1.000,00");
    expect(html).toContain("3 lançamentos");
    expect(html).toContain("1 lançamento<");
    expect(html).toContain("90%");
    expect(html).toContain("inline-size:90%");
    expect(html).toContain("só no extrato");
    expect(html).not.toContain("<a ");
  });
  it("sem linhas mostra o texto de vazio", () => {
    const html = renderToStaticMarkup(<TransactionCategoryBreakdown tone="out" title="Saídas por categoria" hint="x" lines={[]} totalCents={0} emptyText="Nenhuma saída no extrato"/>);
    expect(html).toContain("Nenhuma saída no extrato");
    expect(html).not.toContain("<ol");
  });
});

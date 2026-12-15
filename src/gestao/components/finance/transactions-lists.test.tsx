import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import type { StatementMovement } from "@/gestao/lib/finance/transactions-overview.server";
import type { BreakdownLine } from "@/gestao/lib/finance/transaction-classification";
import { StatementMovementList } from "./statement-movement-list";
import { TransactionCategoryBreakdown } from "./transaction-category-breakdown";

const movement = (over: Partial<StatementMovement>): StatementMovement => ({
  id: "e1", postedOn: "2026-08-10", amountCents: -12345, description: "Pagamento de boleto · ENEL", documentNumber: null, bankType: "Boleto", matchedAt: null,
  situation: "open", payerName: null, categoryCode: null, categoryLabel: null, categoryNote: null, reservationReference: null, differenceCents: 0,
  groupSize: 0, receipts: [], refunds: [], refundOf: null, accountId: "bank", accountName: "Banco do Brasil", ...over,
});
const pager = { page: 1, pages: 1, previousHref: null, nextHref: null };

describe("StatementMovementList", () => {
  it("mostra saídas com categoria e leva as em aberto para a conciliação", () => {
    const html = renderToStaticMarkup(<StatementMovementList direction="out" eyebrow="Extrato do banco" title="Saídas" description="Débitos" count={2} pager={pager}
      pagerLabel="Paginação de saídas" emptyText="Nada"
      movements={[movement({}), movement({ id: "e2", situation: "classified", categoryCode: "energia", categoryLabel: "Energia", categoryNote: "Conta de agosto", payerName: "ENEL" })]}/>);
    expect(html).toContain("2 movimentos");
    expect(html).toContain("-R$ 123,45");
    expect(html).toContain("Pendente");
    expect(html).toContain(">Classificar<");
    expect(html).toContain("Classificar na conciliação");
    expect(html).toContain("Energia");
    expect(html).toContain("Conta de agosto");
    expect(html.match(/\/financeiro\/conciliacao/g)!.length).toBeGreaterThanOrEqual(2);
    expect(html).not.toContain("Só no extrato");
    expect(html).not.toContain("Paginação de saídas");
  });
  it("marca créditos classificados como Só no extrato", () => {
    const html = renderToStaticMarkup(<StatementMovementList direction="in" eyebrow="Extrato do banco" title="Entradas só no extrato" description="Créditos" count={1} pager={pager}
      pagerLabel="Paginação" emptyText="Nada"
      movements={[movement({ amountCents: 90000, situation: "classified", categoryCode: "resgate_aplicacao", categoryLabel: "Resgate de aplicação", reservationReference: "AB12C" })]}/>);
    expect(html).toContain("Só no extrato");
    expect(html).toContain("Resgate de aplicação");
    expect(html).toContain("+R$ 900,00");
    expect(html).toContain("Reserva AB12C");
    expect(html).toContain("Abrir a conciliação");
  });
  it("lista vazia e paginação", () => {
    const html = renderToStaticMarkup(<StatementMovementList direction="out" eyebrow="Extrato do banco" title="Saídas" description="Débitos" count={120} movements={[]}
      pager={{ page: 2, pages: 3, previousHref: "/a?outPage=1", nextHref: "/a?outPage=3" }} pagerLabel="Paginação de saídas" emptyText="Nenhuma saída"/>);
    expect(html).toContain("Nenhuma saída");
    expect(html).toContain("Página 2 de 3");
    expect(html).toContain("/a?outPage=3");
  });
});

describe("TransactionCategoryBreakdown", () => {
  const lines: BreakdownLine[] = [
    { key: "lodging_direct", label: "Hospedagem direta", source: "system", count: 3, cents: 90000, percent: 90 },
    { key: "resgate_aplicacao", label: "Resgate de aplicação", source: "statement", count: 1, cents: 10000, percent: 10 },
  ];
  it("mostra valor, quantidade, parte do total e barra; só o que filtra vira link", () => {
    const html = renderToStaticMarkup(<TransactionCategoryBreakdown tone="in" title="Entradas por tipo" hint="x" lines={lines} totalCents={100000} emptyText="Nada"
      hrefFor={line => line.source === "statement" ? `/t?category=${line.key}` : null} activeKey="resgate_aplicacao"/>);
    expect(html).toContain("R$ 1.000,00");
    expect(html).toContain("3 lançamentos");
    expect(html).toContain("1 lançamento<");
    expect(html).toContain("90%");
    expect(html).toContain("inline-size:90%");
    expect(html).toContain("só no extrato");
    expect(html.match(/<a /g)).toHaveLength(1);
    expect(html).toContain('href="/t?category=resgate_aplicacao"');
    expect(html).toMatch(/data-active="true"><a/);
  });
  it("sem linhas mostra o texto de vazio", () => {
    const html = renderToStaticMarkup(<TransactionCategoryBreakdown tone="out" title="Saídas por categoria" hint="x" lines={[]} totalCents={0} emptyText="Nenhuma saída no extrato"/>);
    expect(html).toContain("Nenhuma saída no extrato");
    expect(html).not.toContain("<ol");
  });
});

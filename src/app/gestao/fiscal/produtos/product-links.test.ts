import { describe, expect, it } from "vitest";
import { accountantCatalog, isCatalogRowPending, isServiceChargeRow } from "@/gestao/lib/integrations/fiscal/nfce-accountant-catalog";
import {
  comparableName, describeProduct, exactMatches, matchesProductFilter, normalizeProductLinks, productCounts, suggestCatalogLine,
  type CatalogLine, type RealProduct,
} from "./product-links";

const line = (sourceRow: number, section: string, description: string, pending = false): CatalogLine => ({
  sourceRow, section, description, unit: "UN", referencePriceCents: 500, ncm: pending ? null : "22011000", cest: null, cfop: pending ? null : "5405",
  icmsOrigin: "0", csosn: "500", pisCst: "04", cofinsCst: "04", accountantNote: "Observação sintética", pending,
});
const catalog = [
  line(7, "Frigobar", "Água sem gás"), line(8, "Frigobar", "Água com gás"), line(9, "Frigobar", "Refrigerante lata"),
  line(20, "Bar da piscina", "Água sem gás"), line(21, "Bar da piscina", "Caipirinha de limão"), line(22, "Bar da piscina", "Americano", true),
];
const product = (overrides: Partial<RealProduct>): RealProduct => ({
  category: "minibar", productId: "00000000-0000-4000-8000-0000000000a1", name: "Água sem gás", active: true, priceCents: 600,
  link: null, revision: 0, routeState: null, suggestedRow: null, suggestedExact: null, ...overrides,
});

describe("sugestão de linha da planilha pelo nome", () => {
  it("nome igual (sem acento, caixa e pontuação) na seção da mesma categoria é exato", () => {
    expect(comparableName("  ÁGUA s/ Gás! ")).toBe("agua s gas");
    expect(suggestCatalogLine({ category: "minibar", name: "agua SEM gas" }, catalog)).toEqual({ sourceRow: 7, exact: true });
    // O mesmo nome no bar aponta para a linha do bar, nunca para a do frigobar.
    expect(suggestCatalogLine({ category: "pool_bar", name: "Água sem gás" }, catalog)).toEqual({ sourceRow: 20, exact: true });
  });

  it("nome parecido é sugestão, mas nunca exata; sem candidata clara não sugere nada", () => {
    expect(suggestCatalogLine({ category: "pool_bar", name: "Caipirinha limão" }, catalog)).toEqual({ sourceRow: 21, exact: false });
    expect(suggestCatalogLine({ category: "minibar", name: "Chocolate ao leite" }, catalog)).toBeNull();
    // "Água" sozinha empata entre duas linhas do frigobar: sem sugestão.
    expect(suggestCatalogLine({ category: "minibar", name: "Água gás" }, catalog)).toBeNull();
    expect(suggestCatalogLine({ category: "minibar", name: "  " }, catalog)).toBeNull();
  });

  it("a planilha real não tem mais linha aguardando a contabilidade; a taxa de rolha é serviço, pronta e sem NCM", () => {
    expect(accountantCatalog.filter(isCatalogRowPending)).toHaveLength(0);
    const corkage = accountantCatalog.filter(isServiceChargeRow);
    expect(corkage.map(item => [item.sourceRow, item.ncm])).toEqual([[38, null]]);
  });
});

describe("estado de cada produto", () => {
  it("vínculo confirmado numa linha liberada, numa linha pendente e numa linha que sumiu", () => {
    const link = { catalogVersion: "2026-11-08", status: "approved" as const, revision: 2, actor: "Pessoa Teste", updatedAt: "2026-11-20T12:00:00Z" };
    expect(describeProduct(product({ link: { ...link, catalogSourceRow: 7 } }), catalog)).toMatchObject({ state: "approved", line: { sourceRow: 7 } });
    expect(describeProduct(product({ category: "pool_bar", name: "Americano", link: { ...link, catalogSourceRow: 22 } }), catalog).state).toBe("blocked");
    expect(describeProduct(product({ link: { ...link, catalogSourceRow: 999 } }), catalog)).toMatchObject({ state: "stale", line: null });
  });

  it("vínculo removido volta a ser pendência com sugestão", () => {
    const removed = { catalogSourceRow: 7, catalogVersion: "2026-11-08", status: "removed" as const, revision: 3, actor: null, updatedAt: null };
    expect(describeProduct(product({ link: removed }), catalog)).toMatchObject({ state: "suggested", exact: true, line: { sourceRow: 7 } });
  });

  it("a sugestão da rota vale antes da local; sem nenhuma, o produto fica sem sugestão", () => {
    expect(describeProduct(product({ name: "Refri", suggestedRow: 9, suggestedExact: false }), catalog)).toMatchObject({ state: "suggested", exact: false, line: { sourceRow: 9 } });
    expect(describeProduct(product({ name: "Refrigerante lata", suggestedRow: 9 }), catalog).exact).toBe(true);
    expect(describeProduct(product({ name: "Chocolate" }), catalog)).toMatchObject({ state: "none", line: null });
  });

  it("confirmar todos só pega nome igual em linha liberada; filtros e contagens", () => {
    const views = [
      product({}),
      product({ productId: "b1", category: "pool_bar", name: "Americano" }),
      product({ productId: "c1", category: "pool_bar", name: "Caipirinha limão" }),
      product({ productId: "d1", name: "Chocolate" }),
      product({ productId: "e1", name: "Água com gás", link: { catalogSourceRow: 8, catalogVersion: null, status: "approved", revision: 1, actor: null, updatedAt: null } }),
    ].map(item => describeProduct(item, catalog));
    expect(exactMatches(views).map(view => view.product.name)).toEqual(["Água sem gás"]);
    expect(productCounts(views)).toEqual({ total: 5, approved: 1, blocked: 0, pending: 4, exact: 1 });
    expect(views.filter(view => matchesProductFilter(view, "pendentes"))).toHaveLength(4);
    expect(views.filter(view => matchesProductFilter(view, "confirmados"))).toHaveLength(1);
    expect(views.filter(view => matchesProductFilter(view, "bloqueados"))).toHaveLength(0);
    expect(views.filter(view => matchesProductFilter(view, "todos"))).toHaveLength(5);
  });
});

describe("leitura da resposta da rota de vínculos", () => {
  it("aceita camelCase com vínculo aninhado e sugestão em objeto", () => {
    const parsed = normalizeProductLinks({ ok: true, catalogVersion: "2026-11-08", products: [
      { category: "minibar", productId: "a1", name: "Água sem gás", active: true, priceCents: 600,
        link: { catalogSourceRow: 7, catalogVersion: "2026-11-08", status: "approved", revision: 2, actor: "Pessoa Teste", updatedAt: "2026-11-20T12:00:00Z" },
        suggestion: { sourceRow: 7, exact: true } },
      { category: "pool_bar", productId: "b1", name: "Caipirinha", link: null, suggestion: null },
    ] });
    expect(parsed?.catalogVersion).toBe("2026-11-08");
    expect(parsed?.products).toEqual([
      { category: "minibar", productId: "a1", name: "Água sem gás", active: true, priceCents: 600, suggestedRow: 7, suggestedExact: true, revision: 2, routeState: null,
        link: { catalogSourceRow: 7, catalogVersion: "2026-11-08", status: "approved", revision: 2, actor: "Pessoa Teste", updatedAt: "2026-11-20T12:00:00Z" } },
      { category: "pool_bar", productId: "b1", name: "Caipirinha", active: null, priceCents: null, link: null, revision: 0, routeState: null, suggestedRow: null, suggestedExact: null },
    ]);
  });

  it("lê o formato da rota de vínculos: revisão na linha do produto, situação e sugestão com match", () => {
    const parsed = normalizeProductLinks({ ok: true, catalogVersion: "2026-11-08", orphans: [], catalog: [], summary: {}, products: [
      // vínculo em vigor: a revisão vem na linha, não dentro de "link"
      { category: "minibar", categoryLabel: "Frigobar", productId: "a1", name: "Água sem gás", priceCents: 600, active: true, group: null, revision: 3,
        state: "ready", stateLabel: "Pronto para a nota", stateMessage: null, suggestion: null,
        link: { catalogSourceRow: 7, catalogVersion: "2026-11-08", catalogDescription: "Água sem gás", approvedBy: "Pessoa Teste", approvedAt: "2026-11-20T12:00:00Z", note: null } },
      // vínculo removido: sem "link", mas a revisão continua para a próxima gravação
      { category: "minibar", categoryLabel: "Frigobar", productId: "a2", name: "Refrigerante lata", priceCents: 800, active: true, group: null, revision: 4,
        state: "unlinked", stateLabel: "Sem vínculo", stateMessage: "Escolha o item.", link: null,
        suggestion: { sourceRow: 9, description: "Refrigerante lata", match: "exact", state: "ready" } },
      { category: "pool_bar", categoryLabel: "Bar da piscina", productId: "b1", name: "Caipirinha limão", priceCents: 2800, active: true, group: "Bebidas", revision: 0,
        state: "unlinked", stateLabel: "Sem vínculo", stateMessage: "Escolha o item.", link: null,
        suggestion: { sourceRow: 21, description: "Caipirinha de limão", match: "similar", state: "ready" } },
      // vínculo feito numa versão antiga da planilha
      { category: "minibar", categoryLabel: "Frigobar", productId: "a3", name: "Água com gás", priceCents: 600, active: true, group: null, revision: 2,
        state: "needs_relink", stateLabel: "Refazer o vínculo", stateMessage: "O vínculo ficou desatualizado.", suggestion: null,
        link: { catalogSourceRow: 8, catalogVersion: "2025-01-01", catalogDescription: null, approvedBy: "Pessoa Teste", approvedAt: "2026-01-20T12:00:00Z", note: null } },
    ] });
    expect(parsed?.products.map(item => [item.productId, item.revision, item.routeState, item.suggestedRow, item.suggestedExact])).toEqual([
      ["a1", 3, "ready", null, null], ["a2", 4, "unlinked", 9, true], ["b1", 0, "unlinked", 21, false], ["a3", 2, "needs_relink", null, null],
    ]);
    expect(parsed?.products[0].link).toMatchObject({ catalogSourceRow: 7, status: "approved", actor: "Pessoa Teste", updatedAt: "2026-11-20T12:00:00Z" });
    const views = parsed!.products.map(item => describeProduct(item, catalog));
    expect(views.map(view => view.state)).toEqual(["approved", "suggested", "suggested", "stale"]);
    expect(exactMatches(views).map(view => view.product.productId)).toEqual(["a2"]);
  });

  it("aceita snake_case com os campos do vínculo na própria linha", () => {
    const parsed = normalizeProductLinks({ items: [
      { category: "pool_bar", product_id: "b2", product_name: "Americano", is_active: false, price_cents: "1800",
        catalog_source_row: 22, catalog_version: "2026-11-08", status: "removed", revision: 4, updated_at: "2026-11-21T12:00:00Z", suggested_source_row: 22 },
    ] });
    expect(parsed?.products[0]).toMatchObject({ category: "pool_bar", productId: "b2", name: "Americano", active: false, priceCents: 1800, suggestedRow: 22,
      link: { catalogSourceRow: 22, status: "removed", revision: 4 } });
  });

  it("ignora linha incompleta ou repetida e recusa resposta sem lista", () => {
    const parsed = normalizeProductLinks({ products: [
      { category: "minibar", productId: "a1", name: "Água" }, { category: "minibar", productId: "A1", name: "Água repetida" },
      { category: "outra", productId: "z", name: "Sem categoria" }, { category: "minibar", name: "Sem id" }, "texto", null,
    ] });
    expect(parsed?.products.map(item => item.name)).toEqual(["Água"]);
    expect(normalizeProductLinks({ ok: true })).toBeNull();
    expect(normalizeProductLinks("erro")).toBeNull();
    expect(normalizeProductLinks(null)).toBeNull();
  });
});

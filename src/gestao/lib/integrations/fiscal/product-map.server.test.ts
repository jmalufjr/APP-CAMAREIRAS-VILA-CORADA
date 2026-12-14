import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

type Row = Record<string, unknown>;
const state = vi.hoisted(() => ({
  map: [] as Record<string, unknown>[],
  history: [] as string[],
  products: [] as Record<string, unknown>[],
  productsAvailable: true,
  mapAvailable: true,
  deletes: 0,
}));

// Tabela gestao.fiscal_product_map em memória, com as regras do gatilho do banco: revisão 1 ao criar,
// revisão anterior + 1 ao mudar, chave única por (categoria, produto) e nada de apagar.
vi.mock("@supabase/supabase-js", () => ({ createClient: () => ({ from: (table: string) => {
  const filters: [string, unknown][] = [];
  let patch: Row | null = null; let created: Row | null = null;
  const matches = (row: Row) => filters.every(([column, value]) => row[column] === value);
  const run = () => {
    if (table === "properties") return { data: { id: "property-synthetic" }, error: null };
    if (table !== "fiscal_product_map") return { data: null, error: { message: "unexpected table" } };
    if (created) {
      if (created.revision !== 1) return { data: null, error: { message: "FISCAL_PRODUCT_MAP_CHANGED" } };
      if (state.map.some(row => row.category === created!.category && row.product_id === created!.product_id)) return { data: null, error: { message: "duplicate key" } };
      const row: Row = { ...(created as Row), created_at: "2026-11-20T12:00:00Z", updated_at: "2026-11-20T12:00:00Z" };
      state.map.push(row); state.history.push(`${row.product_id}:${row.status}:${row.revision}`);
      return { data: structuredClone(row), error: null };
    }
    const found = state.map.find(matches);
    if (patch) {
      if (!found) return { data: null, error: { message: "no rows" } };
      if (patch.revision !== Number(found.revision) + 1) return { data: null, error: { message: "FISCAL_PRODUCT_MAP_CHANGED" } };
      Object.assign(found, patch, { updated_at: "2026-11-21T12:00:00Z" });
      state.history.push(`${found.product_id}:${found.status}:${found.revision}`);
    }
    return { data: found ? structuredClone(found) : null, error: null };
  };
  const query = {
    select: () => query,
    eq: (column: string, value: unknown) => { filters.push([column, value]); return query; },
    insert: (value: Row) => { created = value; return query; },
    update: (value: Row) => { patch = value; return query; },
    delete: () => { state.deletes += 1; return query; },
    single: async () => run(), maybeSingle: async () => run(),
  };
  return query;
} }) }));
vi.mock("@/gestao/lib/integrations/consumos/consumption-raw-lines.server", () => ({
  listConsumptionProducts: async () => state.productsAvailable ? { state: "ready", products: structuredClone(state.products) } : { state: "unavailable", issue: "database_error" } }));
vi.mock("./notes-read.server", () => ({
  listProductMap: async (options: { includeRemoved?: boolean } = {}) => ({ available: state.mapAvailable,
    entries: state.map.filter(row => options.includeRemoved || row.status === "approved").map(row => ({ category: row.category, productId: row.product_id,
      catalogVersion: row.catalog_version, catalogSourceRow: row.catalog_source_row, productName: row.product_name, status: row.status,
      revision: row.revision, actor: row.actor, note: row.note, updatedAt: row.updated_at })) }) }));

import { ACCOUNTANT_CATALOG_VERSION } from "./notes-contract";
import { ProductMapError, approveProductLink, listProductLinks, productMapErrorMessage, removeProductLink } from "./product-map.server";

const WATER = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const BAR_WATER = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const SANDWICH = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";
const NEW_ITEM = "dddddddd-dddd-4ddd-8ddd-dddddddddddd";
const product = (category: string, productId: string, name: string, priceCents: number, active = true) => ({ category, productId, name, priceCents, active, group: null, position: 1 });
const approve = (extra: Row = {}) => approveProductLink({ category: "minibar", productId: WATER, catalogSourceRow: 7, expectedRevision: 0, actor: "synthetic-admin", ...extra });
const code = async (promise: Promise<unknown>) => promise.then(() => "resolved", error => error instanceof ProductMapError ? error.code : `unexpected:${String(error)}`);

beforeEach(() => {
  state.map = []; state.history = []; state.productsAvailable = true; state.mapAvailable = true; state.deletes = 0;
  state.products = [product("minibar", WATER, "Água sem gás", 500), product("pool_bar", BAR_WATER, "Água sem gás", 500),
    product("pool_bar", SANDWICH, "Americano", 3000), product("pool_bar", NEW_ITEM, "Sobremesa do dia", 2500, false)];
  vi.stubEnv("SUPABASE_URL", "https://example.supabase.co");
  vi.stubEnv("SUPABASE_SERVICE_ROLE_KEY", "synthetic");
});
afterEach(() => vi.unstubAllEnvs());

describe("product links approved by a person", () => {
  it("lists the real products with a name suggestion and never links anything by itself", async () => {
    const view = await listProductLinks();
    expect(view.catalogVersion).toBe(ACCOUNTANT_CATALOG_VERSION);
    expect(view.summary).toEqual({ total: 4, ready: 0, pendingAccountant: 0, needsRelink: 0, unlinked: 4 });
    expect(view.products.map(row => [row.categoryLabel, row.name, row.state, row.revision, row.suggestion?.sourceRow ?? null, row.suggestion?.match ?? null])).toEqual([
      ["Frigobar", "Água sem gás", "unlinked", 0, 7, "exact"],
      // homônimos: cada origem recebe a sugestão da sua própria seção
      ["Bar da piscina", "Água sem gás", "unlinked", 0, 31, "exact"],
      ["Bar da piscina", "Americano", "unlinked", 0, 22, "exact"],
      // fora do cardápio e sem parecido na tabela: aparece, mas sem sugestão
      ["Bar da piscina", "Sobremesa do dia", "unlinked", 0, null, null],
    ]);
    expect(view.products[0]).toMatchObject({ stateLabel: "Sem vínculo", link: null, active: true });
    expect(view.catalog.find(option => option.sourceRow === 22)).toMatchObject({ state: "ready", category: "pool_bar", serviceCharge: false });
    expect(view.catalog.find(option => option.sourceRow === 38)).toMatchObject({ state: "ready", category: "pool_bar", serviceCharge: true });
    expect(state.map).toEqual([]);
  });

  it("approves a link with the product name read on the server and revision 1", async () => {
    const entry = await approve({ note: "  conferido com a contabilidade  " });
    expect(entry).toMatchObject({ category: "minibar", productId: WATER, catalogVersion: ACCOUNTANT_CATALOG_VERSION, catalogSourceRow: 7,
      productName: "Água sem gás", status: "approved", revision: 1, actor: "synthetic-admin", note: "conferido com a contabilidade" });
    const view = await listProductLinks();
    expect(view.products[0]).toMatchObject({ state: "ready", stateLabel: "Pronto para a nota", revision: 1, suggestion: null,
      link: { catalogSourceRow: 7, catalogDescription: "Água sem gás", approvedBy: "synthetic-admin" } });
    // o homônimo do bar continua sem vínculo: vincular é por id e origem, nunca por nome
    expect(view.products[1]).toMatchObject({ name: "Água sem gás", state: "unlinked" });
    expect(view.summary).toMatchObject({ ready: 1, unlinked: 3 });
  });

  it("refuses a row from the other origin, an unknown row and an unknown product", async () => {
    expect(await code(approve({ catalogSourceRow: 31 }))).toBe("CATALOG_ROW_INVALID");
    expect(await code(approve({ catalogSourceRow: 9999 }))).toBe("CATALOG_ROW_INVALID");
    expect(await code(approve({ productId: "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee" }))).toBe("PRODUCT_NOT_FOUND");
    // produto do bar não se vincula como se fosse do frigobar
    expect(await code(approve({ productId: BAR_WATER }))).toBe("PRODUCT_NOT_FOUND");
    expect(await code(approve({ category: "bar" }))).toBe("INVALID_INPUT");
    expect(await code(approve({ productId: "x" }))).toBe("INVALID_INPUT");
    expect(await code(approve({ catalogSourceRow: "7" }))).toBe("INVALID_INPUT");
    expect(await code(approve({ expectedRevision: -1 }))).toBe("INVALID_INPUT");
    expect(await code(approve({ note: "x".repeat(301) }))).toBe("INVALID_INPUT");
    expect(await code(approve({ note: 5 }))).toBe("INVALID_INPUT");
    expect(state.map).toEqual([]);
  });

  it("Americano, liberado pela direção em 14/12/2026, fica pronto para a nota", async () => {
    await approveProductLink({ category: "pool_bar", productId: SANDWICH, catalogSourceRow: 22, expectedRevision: 0, actor: "synthetic-admin" });
    const row = (await listProductLinks()).products.find(item => item.productId === SANDWICH)!;
    expect(row).toMatchObject({ state: "ready", stateLabel: "Pronto para a nota", stateMessage: null, link: { catalogSourceRow: 22, catalogDescription: "Americano" } });
  });

  it("taxa de rolha vinculada é serviço: pronta, fora da nota como item, nunca pendente nem para refazer", async () => {
    await approveProductLink({ category: "pool_bar", productId: SANDWICH, catalogSourceRow: 38, expectedRevision: 0, actor: "synthetic-admin" });
    const view = await listProductLinks();
    const row = view.products.find(item => item.productId === SANDWICH)!;
    expect(row).toMatchObject({ state: "ready", stateLabel: "Serviço — fora da nota como item", link: { catalogSourceRow: 38 } });
    expect(row.stateMessage).toContain("fora da nota como item");
    expect(view.summary).toMatchObject({ ready: 1, pendingAccountant: 0, needsRelink: 0 });
  });

  it("changes and removes only with the current revision, keeping every step in the history", async () => {
    await approve();
    // outra pessoa mexeu antes: a tela ainda acha que não existe vínculo
    expect(await code(approve({ catalogSourceRow: 8 }))).toBe("PRODUCT_MAP_CHANGED");
    expect(await code(removeProductLink({ category: "minibar", productId: WATER, expectedRevision: 5, actor: "synthetic-admin" }))).toBe("PRODUCT_MAP_CHANGED");
    expect(await approve({ catalogSourceRow: 8, expectedRevision: 1 })).toMatchObject({ catalogSourceRow: 8, revision: 2, status: "approved" });
    expect(await removeProductLink({ category: "minibar", productId: WATER, expectedRevision: 2, actor: "synthetic-other", note: "produto saiu do frigobar" }))
      .toMatchObject({ status: "removed", revision: 3, actor: "synthetic-other", note: "produto saiu do frigobar", catalogSourceRow: 8 });
    expect(state.history).toEqual([`${WATER}:approved:1`, `${WATER}:approved:2`, `${WATER}:removed:3`]);
    expect(state.deletes).toBe(0);
    // removido volta a "sem vínculo", com a revisão certa para vincular de novo
    expect((await listProductLinks()).products[0]).toMatchObject({ state: "unlinked", revision: 3, link: null });
    expect(await code(removeProductLink({ category: "minibar", productId: WATER, expectedRevision: 3, actor: "synthetic-admin" }))).toBe("LINK_NOT_FOUND");
    expect(await approve({ expectedRevision: 3 })).toMatchObject({ status: "approved", revision: 4, catalogSourceRow: 7 });
  });

  it("flags a link that points to an old catalog version and links whose product no longer exists", async () => {
    await approve();
    state.map[0].catalog_version = "2025-01-01";
    expect((await listProductLinks()).products[0]).toMatchObject({ state: "needs_relink", stateLabel: "Refazer o vínculo" });
    state.map[0].catalog_version = ACCOUNTANT_CATALOG_VERSION;
    state.products = state.products.filter(item => item.productId !== WATER);
    const view = await listProductLinks();
    expect(view.orphans).toEqual([{ category: "minibar", productId: WATER, name: "Água sem gás", revision: 1 }]);
    expect(view.products.some(item => item.productId === WATER)).toBe(false);
  });

  it("fails closed when the menu or the link table cannot be read", async () => {
    state.productsAvailable = false;
    expect(await code(listProductLinks())).toBe("SOURCE_UNAVAILABLE");
    expect(await code(approve())).toBe("SOURCE_UNAVAILABLE");
    state.productsAvailable = true; state.mapAvailable = false;
    expect(await code(listProductLinks())).toBe("FISCAL_UNAVAILABLE");
    expect(state.map).toEqual([]);
    expect(productMapErrorMessage(new ProductMapError("PRODUCT_MAP_CHANGED")).message).toContain("acabou de ser alterado");
    expect(productMapErrorMessage(new Error("duplicate key value violates unique constraint"))).toEqual({ code: "FISCAL_UNAVAILABLE",
      message: "Não foi possível consultar os vínculos agora. Nada foi alterado; tente de novo em instantes." });
  });
});

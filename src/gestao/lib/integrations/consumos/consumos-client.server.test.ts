import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
const mock = vi.hoisted(() => ({ createAdminClient: vi.fn() }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: mock.createAdminClient }));
// A matemática de totais do sistema principal (room-bills) roda de verdade:
// só o cliente do banco é simulado.
import { buildIntegrationAccount } from "@/lib/integration/stay-accounts";
import { getConsumptionAccount, listConsumptionAccounts, listConsumptionRooms } from "./consumos-client.server";

type Row = Record<string, unknown>;
type Tables = Record<string, Row[]>;
type Call = { table: string; method: string; args: unknown[] };

/** Banco simulado: aplica os filtros usados pelas consultas e registra toda chamada. */
function fakeDatabase(tables: Tables, failing: string[] = []) {
  const calls: Call[] = [];
  const read = (row: Row, path: string): unknown => path.split(".").reduce<unknown>(
    (value, key) => (value && typeof value === "object" ? (value as Row)[key] : undefined), row);
  const from = (table: string) => {
    let rows = [...(tables[table] ?? [])];
    let head = false;
    let limit: number | null = null;
    let window: [number, number] | null = null;
    const record = (method: string, args: unknown[]) => { calls.push({ table, method, args }); };
    const result = () => {
      if (failing.includes(table)) return { data: null, error: { message: "synthetic failure" }, count: null };
      const limited = limit === null ? rows : rows.slice(0, limit);
      const data = window ? limited.slice(window[0], window[1] + 1) : limited;
      return head ? { data: null, error: null, count: rows.length } : { data, error: null, count: rows.length };
    };
    const builder = {
      select(columns: string, options?: { head?: boolean }) { record("select", [columns, options]); head = options?.head === true; return builder; },
      eq(column: string, value: unknown) { record("eq", [column, value]); rows = rows.filter(row => read(row, column) === value); return builder; },
      neq(column: string, value: unknown) { record("neq", [column, value]); rows = rows.filter(row => read(row, column) !== value); return builder; },
      gt(column: string, value: number | string) { record("gt", [column, value]);
        rows = rows.filter(row => (read(row, column) as number | string) > value); return builder; },
      not(column: string, operator: string, value: unknown) { record("not", [column, operator, value]);
        rows = rows.filter(row => read(row, column) !== value); return builder; },
      order(column: string, options?: { ascending?: boolean }) { record("order", [column, options]);
        const direction = options?.ascending === false ? -1 : 1;
        rows = [...rows].sort((a, b) => String(read(a, column)).localeCompare(String(read(b, column))) * direction); return builder; },
      in(column: string, values: unknown[]) { record("in", [column, values]);
        rows = rows.filter(row => values.includes(read(row, column))); return builder; },
      range(start: number, end: number) { record("range", [start, end]); window = [start, end]; return builder; },
      limit(value: number) { record("limit", [value]); limit = value; return builder; },
      maybeSingle() { record("maybeSingle", []); const value = result();
        return Promise.resolve({ data: value.data?.[0] ?? null, error: value.error }); },
      then(resolve: (value: unknown) => unknown, reject?: (reason: unknown) => unknown) {
        return Promise.resolve(result()).then(resolve, reject); },
    };
    return builder;
  };
  return { client: { from }, calls };
}

const billId = (index: number) => `00000000-0000-4000-8000-${String(index).padStart(12, "0")}`;
const bill = (index: number, extra: Row = {}): Row => ({
  id: billId(index), room_id: "room-7", status: "aberta", guest_slot: "unica", guest_name_hint: null,
  stays_reservation_id: null, version: 1, service_charge_waived: false, payment_method: null,
  opened_at: "2026-09-20T10:00:00Z", updated_at: "2026-09-20T18:40:00Z", closed_at: null, paid_at: null,
  rooms: { number: "7" }, ...extra,
});
const minibar = (index: number, quantity = 2, price = 5): Row => ({
  bill_id: billId(index), minibar_item_id: "agua", quantity, price_snapshot: price, minibar_items: { name: "Água" },
});
const poolbar = (index: number, status = "original", quantity = 1, price = 30): Row => ({
  quantity, price_snapshot: price, poolbar_item_id: "porcao", poolbar_items: { name: "Porção" },
  bar_comandas: { bill_id: billId(index), status },
});
const rooms = [
  { id: "room-7", number: "7", name: "Suíte 07", active: true, stays_listing_id: "listing-7", position: 7 },
  { id: "room-8", number: "8", name: "Suíte 08", active: true, stays_listing_id: null, position: 8 },
];

function useDatabase(tables: Tables, failing: string[] = []) {
  const database = fakeDatabase(tables, failing);
  mock.createAdminClient.mockReturnValue(database.client);
  return database;
}

describe("leitura direta das contas de consumo", () => {
  beforeEach(() => {
    mock.createAdminClient.mockReset();
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "https://synthetic.invalid");
    vi.stubEnv("SUPABASE_SERVICE_ROLE_KEY", "synthetic-test-only");
    // Nenhuma variável antiga da API pode ser necessária.
    vi.stubEnv("CONSUMOS_SOURCE", "");
    vi.stubEnv("CONSUMOS_PRODUCTION_SERVICE_TOKEN", "");
    vi.stubEnv("CONSUMOS_HOMOLOGATION_SERVICE_TOKEN", "");
    vi.stubEnv("CONSUMOS_HOMOLOGATION_VERCEL_BYPASS", "");
  });
  afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); });

  it("lista as contas no mesmo formato da API, sem HTTP e sem token", async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    useDatabase({
      room_bills: [
        bill(1),
        bill(2, { status: "paga", stays_reservation_id: "stays-2", version: 4, payment_method: "pix",
          closed_at: "2026-09-21T10:00:00Z", paid_at: "2026-09-21T11:00:00Z" }),
        bill(3, { room_id: null }),
      ],
      room_bill_minibar_items: [minibar(1), minibar(2, 1, 8)],
      bar_comanda_items: [poolbar(2), poolbar(2, "cancelada", 5, 100)],
      room_bill_change_events: [],
    });
    const result = await listConsumptionAccounts();
    expect(fetchMock).not.toHaveBeenCalled();
    expect(result.state).toBe("ready");
    if (result.state !== "ready") return;
    expect(result.source).toBe("production");
    expect(result.accounts).toEqual([
      { account_id: billId(1), property_id: "vila-corada", room_id: "room-7", version: 1, status: "open",
        room_number: "7", guest_slot: "unica", reservation: { stays_id: null, link_status: "unlinked" },
        items: [{ id: "minibar:agua", product_id: "agua", category: "minibar", description: "Água", quantity: 2,
          total_cents: 1000, service_charge_cents: 0 }],
        payment_data_quality: "not_recorded",
        totals: { gross_cents: 1000, service_charge_cents: 0, total_cents: 1000, reported_paid_cents: null },
        updated_at: "2026-09-20T18:40:00Z" },
      { account_id: billId(2), property_id: "vila-corada", room_id: "room-7", version: 4, status: "paid",
        room_number: "7", guest_slot: "unica", reservation: { stays_id: "stays-2", link_status: "linked" },
        items: [
          { id: "minibar:agua", product_id: "agua", category: "minibar", description: "Água", quantity: 1,
            total_cents: 800, service_charge_cents: 0 },
          // Comanda cancelada fica de fora; o bar leva 10% de taxa de serviço.
          { id: "pool_bar:porcao", product_id: "porcao", category: "pool_bar", description: "Porção", quantity: 1,
            total_cents: 3300, service_charge_cents: 300 },
        ],
        payment_data_quality: "complete",
        totals: { gross_cents: 3800, service_charge_cents: 300, total_cents: 4100, reported_paid_cents: 4100 },
        updated_at: "2026-09-20T18:40:00Z" },
    ]);
  });

  it("só lê: nenhuma chamada de escrita chega ao banco", async () => {
    const database = useDatabase({ room_bills: [bill(1)], room_bill_minibar_items: [minibar(1)], rooms });
    await listConsumptionAccounts();
    await getConsumptionAccount(billId(1));
    await listConsumptionRooms();
    const allowed = new Set(["select", "eq", "neq", "gt", "not", "in", "range", "order", "limit", "maybeSingle"]);
    expect(database.calls.length).toBeGreaterThan(0);
    expect(database.calls.filter(call => !allowed.has(call.method))).toEqual([]);
    expect(new Set(database.calls.map(call => call.table))).toEqual(new Set([
      "room_bills", "room_bill_minibar_items", "bar_comanda_items", "rooms"]));
  });

  it("percorre todas as páginas sem repetir nem perder conta", async () => {
    const total = 120;
    useDatabase({ room_bills: Array.from({ length: total }, (_, index) => bill(index + 1)) });
    const result = await listConsumptionAccounts();
    expect(result.state).toBe("ready");
    if (result.state !== "ready") return;
    expect(result.accounts).toHaveLength(total);
    expect(new Set(result.accounts.map(account => account.account_id)).size).toBe(total);
  });

  it("aceita banco sem nenhuma conta como resposta válida", async () => {
    useDatabase({ room_bills: [] });
    expect(await listConsumptionAccounts()).toEqual({ state: "ready", source: "production", accounts: [] });
  });

  it("não mostra lista vazia quando a consulta ao banco falha", async () => {
    useDatabase({ room_bills: [bill(1)] }, ["room_bills"]);
    expect(await listConsumptionAccounts()).toEqual({ state: "unavailable", source: "production", issue: "database_error" });
  });

  it("recusa retrato parcial quando a listagem volta menor que a contagem", async () => {
    const database = fakeDatabase({ room_bills: [bill(1), bill(2)] });
    const from = database.client.from;
    let reads = 0;
    // A contagem enxerga as duas contas; a listagem seguinte volta só com uma, sem erro.
    mock.createAdminClient.mockReturnValue({ from: (table: string) => {
      if (table === "room_bills") { reads += 1; if (reads > 1) return fakeDatabase({ room_bills: [bill(1)] }).client.from(table); }
      return from(table);
    } });
    expect(await listConsumptionAccounts()).toEqual({ state: "unavailable", source: "production", issue: "accounts_incomplete" });
  });

  it("recusa conta com vínculo ou valores incoerentes", async () => {
    useDatabase({ room_bills: [bill(1, { version: 0 })] });
    expect(await listConsumptionAccounts()).toEqual({ state: "unavailable", source: "production", issue: "account_identity" });
  });

  it("informa indisponibilidade, e não falta de token, sem as chaves do banco", async () => {
    vi.stubEnv("SUPABASE_SERVICE_ROLE_KEY", "");
    expect(await listConsumptionAccounts()).toEqual({ state: "unavailable", source: "production", issue: "database_unconfigured" });
    expect(await listConsumptionRooms()).toBeNull();
    expect(await getConsumptionAccount(billId(1))).toBeNull();
    expect(mock.createAdminClient).not.toHaveBeenCalled();
  });

  it("consulta uma conta atual pelo identificador", async () => {
    useDatabase({ room_bills: [bill(1), bill(2, { stays_reservation_id: "stays-2" })], room_bill_minibar_items: [minibar(2, 3, 4)] });
    const account = await getConsumptionAccount(billId(2));
    expect(account).toMatchObject({ account_id: billId(2), reservation: { stays_id: "stays-2", link_status: "linked" },
      totals: { total_cents: 1200 } });
    expect(await getConsumptionAccount(billId(9))).toBeNull();
    expect(await getConsumptionAccount("não-é-um-id")).toBeNull();
  });

  it("devolve o mapeamento de suítes e nada quando a consulta falha", async () => {
    useDatabase({ rooms });
    expect(await listConsumptionRooms()).toEqual([
      { id: "room-7", number: "7", stays_listing_id: "listing-7" },
      { id: "room-8", number: "8", stays_listing_id: null },
    ]);
    useDatabase({ rooms }, ["rooms"]);
    expect(await listConsumptionRooms()).toBeNull();
  });
  it("lê os itens em lote: 3 consultas por página, e não 2 por conta", async () => {
    const total = 120;
    const database = useDatabase({ room_bills: Array.from({ length: total }, (_, index) => bill(index + 1)),
      room_bill_minibar_items: Array.from({ length: total }, (_, index) => minibar(index + 1)) });
    const result = await listConsumptionAccounts();
    expect(result.state).toBe("ready");
    if (result.state !== "ready") return;
    expect(result.accounts.every(account => account.totals.total_cents === 1000)).toBe(true);
    const queries = database.calls.filter(call => call.method === "select");
    // 1 contagem + 3 páginas de contas + 3 leituras de frigobar + 3 de bar (antes: 1 + 3 + 240 + 1).
    expect(queries).toHaveLength(10);
    expect(queries.filter(call => call.table !== "room_bills")).toHaveLength(6);
  });

  it.each(["room_bill_minibar_items", "bar_comanda_items"])(
    "falha na leitura de %s derruba a leitura, em vez de mostrar conta fechada com valor zero", async (table) => {
      useDatabase({ room_bills: [bill(1, { status: "fechada" })], room_bill_minibar_items: [minibar(1)],
        bar_comanda_items: [poolbar(1)] }, [table]);
      expect(await listConsumptionAccounts()).toEqual({ state: "unavailable", source: "production", issue: "items_error" });
      expect(await getConsumptionAccount(billId(1))).toBeNull();
    });

  it("segue lendo os itens em faixas quando o banco corta a resposta", async () => {
    const many = Array.from({ length: 2_300 }, (_, index) => ({ ...minibar(1, 1, 1), id: `m-${String(index).padStart(5, "0")}` }));
    const database = useDatabase({ room_bills: [bill(1)], room_bill_minibar_items: many });
    const result = await listConsumptionAccounts();
    expect(result.state === "ready" && result.accounts[0].totals.total_cents).toBe(230_000);
    expect(database.calls.filter(call => call.table === "room_bill_minibar_items" && call.method === "range")
      .map(call => call.args)).toEqual([[0, 999], [1000, 1999], [2000, 2999]]);
  });

  it("recusa a leitura quando o banco entrega menos itens do que ele mesmo contou", async () => {
    const base = fakeDatabase({ room_bills: [bill(1)] });
    let itemReads = 0;
    mock.createAdminClient.mockReturnValue({ from: (table: string) => {
      if (table !== "room_bill_minibar_items") return base.client.from(table);
      itemReads += 1;
      const data = itemReads === 1 ? [minibar(1), minibar(1)] : [];
      const chain: Record<string, unknown> = {};
      for (const method of ["select", "in", "gt", "order", "range"]) chain[method] = () => chain;
      chain.then = (resolve: (value: unknown) => unknown) => Promise.resolve({ data, error: null, count: 3 }).then(resolve);
      return chain;
    } });
    expect(await listConsumptionAccounts()).toEqual({ state: "unavailable", source: "production", issue: "items_incomplete" });
  });

  it("monta a conta igual à função do sistema principal (mesmos campos, mesmos valores)", async () => {
    const tables: Tables = {
      room_bills: [
        bill(1),
        bill(2, { status: "paga", stays_reservation_id: "stays-2", version: 4, payment_method: "pix",
          closed_at: "2026-09-21T10:00:00Z", paid_at: "2026-09-21T11:00:00Z" }),
        bill(3, { status: "fechada", service_charge_waived: true }),
        bill(4, { status: "paga", paid_at: "2026-09-21T11:00:00Z" }),
        bill(5, { status: "reaberta", rooms: null }),
      ],
      room_bill_minibar_items: [minibar(1), minibar(2, 1, 8), minibar(3, 3, 7.5), minibar(5, 0, 9)],
      bar_comanda_items: [poolbar(2), poolbar(2, "cancelada", 5, 100), poolbar(3, "editada", 2, 42.5),
        { ...poolbar(4, "original", 3, 19.9), poolbar_item_id: "suco", poolbar_items: { name: "Suco" } }, poolbar(4)],
    };
    const database = useDatabase(tables);
    const result = await listConsumptionAccounts();
    expect(result.state).toBe("ready");
    if (result.state !== "ready") return;
    expect(result.accounts).toHaveLength(5);
    for (const account of result.accounts) {
      const row = tables.room_bills.find(item => item.id === account.account_id)!;
      const reference = JSON.parse(JSON.stringify(await buildIntegrationAccount(database.client as never, row as never)));
      // Todo campo que a área devolve tem o mesmo valor na conta montada pelo sistema principal.
      expect(reference).toMatchObject(account);
      expect(account.items).toHaveLength(reference.items.length);
    }
  });

  it("leva a diferença de arredondamento da taxa de serviço para os itens, sem mudar o total da conta", async () => {
    // Dois itens de R$ 12,95: taxa por item 1,30 + 1,30 = 2,60; taxa sobre o total do bar = 2,59.
    useDatabase({ room_bills: [bill(1, { status: "fechada" })], bar_comanda_items: [
      { ...poolbar(1, "original", 1, 12.95), poolbar_item_id: "a", poolbar_items: { name: "A" } },
      { ...poolbar(1, "original", 1, 12.95), poolbar_item_id: "b", poolbar_items: { name: "B" } }] });
    const result = await listConsumptionAccounts();
    expect(result.state).toBe("ready");
    if (result.state !== "ready") return;
    const [account] = result.accounts;
    expect(account.totals).toEqual({ gross_cents: 2590, service_charge_cents: 259, total_cents: 2849, reported_paid_cents: null });
    expect(account.items.map(item => [item.service_charge_cents, item.total_cents])).toEqual([[129, 1424], [130, 1425]]);
    expect(account.items.reduce((sum, item) => sum + item.total_cents, 0)).toBe(2849);
    expect((await getConsumptionAccount(billId(1)))?.totals.total_cents).toBe(2849);
  });

  it("recusa ler de um banco quando as gravações da área apontam para outro", async () => {
    vi.stubEnv("SUPABASE_URL", "https://outro-banco.invalid");
    expect(await listConsumptionAccounts()).toEqual({ state: "unavailable", source: "production", issue: "database_mismatch" });
    expect(await getConsumptionAccount(billId(1))).toBeNull();
    expect(await listConsumptionRooms()).toBeNull();
    expect(mock.createAdminClient).not.toHaveBeenCalled();
    vi.stubEnv("SUPABASE_URL", "https://SYNTHETIC.invalid/");
    useDatabase({ room_bills: [] });
    expect((await listConsumptionAccounts()).state).toBe("ready");
  });

  it("pedidos simultâneos aproveitam a mesma leitura completa", async () => {
    const database = useDatabase({ room_bills: [bill(1)], room_bill_minibar_items: [minibar(1)] });
    const [first, second] = await Promise.all([listConsumptionAccounts(), listConsumptionAccounts()]);
    expect(second).toBe(first);
    expect(database.calls.filter(call => call.table === "room_bills" && call.method === "select")).toHaveLength(2);
    await listConsumptionAccounts();
    expect(database.calls.filter(call => call.table === "room_bills" && call.method === "select")).toHaveLength(4);
  });
});

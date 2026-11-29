import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

type Row = Record<string, unknown>;
const state = vi.hoisted(() => ({
  bills: [] as Record<string, unknown>[],
  minibar: [] as Record<string, unknown>[],
  poolbar: [] as Record<string, unknown>[],
  products: { minibar_items: [] as Record<string, unknown>[], poolbar_items: [] as Record<string, unknown>[] },
  failing: new Set<string>(),
  /** Chamado a cada leitura de room_bills: permite mudar a conta no meio da leitura. */
  onBillRead: null as null | ((read: number) => void),
  billReads: 0,
  writes: 0,
}));

// Banco do sistema principal em memória, com os filtros que o leitor usa. Qualquer tentativa de gravar é contada.
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: () => ({ from: (table: string) => {
  const filters: ((row: Row) => boolean)[] = [];
  let maximum: number | null = null;
  const source = () => table === "room_bills" ? state.bills : table === "room_bill_minibar_items" ? state.minibar
    : table === "bar_comanda_items" ? state.poolbar : state.products[table as "minibar_items" | "poolbar_items"] ?? [];
  const value = (row: Row, column: string) => column.split(".").reduce<unknown>((current, key) => (current as Row | null)?.[key], row);
  const run = () => {
    if (table === "room_bills") { state.billReads += 1; state.onBillRead?.(state.billReads); }
    if (state.failing.has(table)) return { data: null, error: { message: "synthetic failure" }, count: null };
    const rows = source().filter(row => filters.every(filter => filter(row)));
    return { data: structuredClone(maximum === null ? rows : rows.slice(0, maximum)), error: null, count: rows.length };
  };
  const write = () => { state.writes += 1; return query; };
  const query = {
    select: () => query,
    eq: (column: string, expected: unknown) => { filters.push(row => value(row, column) === expected); return query; },
    neq: (column: string, expected: unknown) => { filters.push(row => value(row, column) !== expected); return query; },
    gt: (column: string, expected: number) => { filters.push(row => Number(value(row, column)) > expected); return query; },
    in: (column: string, expected: unknown[]) => { filters.push(row => expected.includes(value(row, column))); return query; },
    not: (column: string, _operator: string, expected: unknown) => { filters.push(row => value(row, column) !== expected); return query; },
    order: () => query,
    limit: (count: number) => { maximum = count; return query; },
    range: (from: number, to: number) => { const result = run(); return Promise.resolve({ ...result, data: result.data?.slice(from, to + 1) ?? null }); },
    insert: write, update: write, upsert: write, delete: write,
    then: (resolve: (result: ReturnType<typeof run>) => unknown) => Promise.resolve(run()).then(resolve),
  };
  return query;
} }) }));

import type { MinibarRow, PoolbarRow } from "@/lib/room-bills";
import type { BillRow } from "./consumos-direct-reader.server";
import {
  buildRawBill, listConsumptionBillIdsForReservation, listConsumptionBillPayments, listConsumptionProducts, listUnpaidConsumptionBills, readConsumptionBillVersion,
  readRawConsumptionBill,
} from "./consumption-raw-lines.server";

const BILL = "11111111-1111-4111-8111-111111111111";
const OTHER_BILL = "22222222-2222-4222-8222-222222222222";
const WATER = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const SNACK = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const bill = (extra: Row = {}) => ({ id: BILL, room_id: "room-synthetic", status: "paga", guest_slot: "unica", stays_reservation_id: "stays-synthetic",
  version: 9, service_charge_waived: false, payment_method: "pix", updated_at: "2026-11-20T15:00:00Z", paid_at: "2026-11-20T15:00:00Z",
  rooms: { number: "07" }, opened_at: "2026-11-18T12:00:00Z", ...extra });
const minibar = (billId: string, productId: string, name: string, quantity: number, price: number) =>
  ({ id: `${billId}-${productId}`, bill_id: billId, minibar_item_id: productId, quantity, price_snapshot: price, minibar_items: { name } });
const poolbar = (billId: string, productId: string, name: string, quantity: number, price: number, status = "original") =>
  ({ id: `${billId}-${productId}-${price}-${status}`, poolbar_item_id: productId, quantity, price_snapshot: price, poolbar_items: { name }, bar_comandas: { bill_id: billId, status } });

beforeEach(() => {
  state.bills = [bill()];
  state.minibar = [minibar(BILL, WATER, "Água sem gás", 3, 5)];
  state.poolbar = [poolbar(BILL, SNACK, "Bolinho", 1, 60), poolbar(BILL, SNACK, "Bolinho", 2, 65, "editada"), poolbar(BILL, SNACK, "Bolinho", 4, 60, "cancelada"),
    poolbar(OTHER_BILL, SNACK, "Bolinho", 9, 60)];
  state.products = { minibar_items: [], poolbar_items: [] };
  state.failing.clear(); state.onBillRead = null; state.billReads = 0; state.writes = 0;
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "https://example.supabase.co");
  vi.stubEnv("SUPABASE_URL", "https://example.supabase.co/");
  vi.stubEnv("SUPABASE_SERVICE_ROLE_KEY", "synthetic");
});
afterEach(() => vi.unstubAllEnvs());

describe("raw consumption lines for the NFC-e", () => {
  it("keeps each launch with its own price and leaves cancelled orders and other accounts out", async () => {
    const read = await readRawConsumptionBill(BILL);
    expect(read.state).toBe("ready");
    if (read.state !== "ready") return;
    expect(read.bill.lines).toEqual([
      { category: "minibar", productId: WATER, description: "Água sem gás", quantity: 3, unitPriceCents: 500 },
      { category: "pool_bar", productId: SNACK, description: "Bolinho", quantity: 1, unitPriceCents: 6000 },
      { category: "pool_bar", productId: SNACK, description: "Bolinho", quantity: 2, unitPriceCents: 6500 },
    ]);
    // 15,00 de frigobar + 190,00 de bar; a taxa de 10% incide só sobre o bar
    expect(read.bill.totals).toEqual({ productsCents: 20500, serviceFeeCents: 1900, totalCents: 22400, consistent: true });
    expect(read.bill).toMatchObject({ accountId: BILL, version: 9, status: "paid", staysReservationId: "stays-synthetic", suiteLabel: "Suíte 07",
      paymentMethod: "pix", paidAt: "2026-11-20T15:00:00Z", serviceChargeWaived: false });
    expect(state.writes).toBe(0);
  });

  it("charges no service fee when the account was exempted, and keeps the paid total", () => {
    const raw = buildRawBill(bill({ service_charge_waived: true }) as unknown as BillRow, state.minibar as unknown as MinibarRow[], state.poolbar as unknown as PoolbarRow[]);
    expect(raw.totals).toEqual({ productsCents: 20500, serviceFeeCents: 0, totalCents: 20500, consistent: true });
  });

  it("accepts the one-cent rounding of the service fee and nothing beyond it", () => {
    // 12,95 de bar: 10% = 1,295 -> o total cobrado arredonda para 14,25 (taxa de 1,30)
    const raw = buildRawBill(bill() as unknown as BillRow, [], [poolbar(BILL, SNACK, "Bolinho", 1, 12.95)] as unknown as PoolbarRow[]);
    expect(raw.totals).toMatchObject({ productsCents: 1295, totalCents: 1425, serviceFeeCents: 130, consistent: true });
  });

  it("maps the account status without guessing payment", async () => {
    for (const [status, mapped] of [["aberta", "open"], ["reaberta", "open"], ["fechada", "closed_pending_payment"], ["paga", "paid"]] as const) {
      state.bills = [bill({ status, payment_method: null, paid_at: null })];
      const read = await readRawConsumptionBill(BILL);
      expect(read).toMatchObject({ state: "ready", bill: { status: mapped, paymentMethod: null, paidAt: null } });
    }
  });

  it("refuses the read when the account changes while its items are being read", async () => {
    state.onBillRead = read => { if (read === 2) state.bills = [bill({ version: 10 })]; };
    expect(await readRawConsumptionBill(BILL)).toEqual({ state: "unavailable", issue: "changed_during_read" });
  });

  it("never turns a failed read into an empty account", async () => {
    state.failing.add("bar_comanda_items");
    expect(await readRawConsumptionBill(BILL)).toEqual({ state: "unavailable", issue: "items_error" });
    state.failing.clear(); state.failing.add("room_bills");
    expect(await readRawConsumptionBill(BILL)).toEqual({ state: "unavailable", issue: "database_error" });
    expect(await readConsumptionBillVersion(BILL)).toEqual({ state: "unavailable", issue: "database_error" });
    expect(await listConsumptionBillIdsForReservation("stays-synthetic")).toEqual({ state: "unavailable", issue: "database_error" });
  });

  it("refuses malformed lines instead of rounding prices or quantities", async () => {
    state.minibar = [minibar(BILL, WATER, "Água sem gás", 1, 4.999)];
    expect(await readRawConsumptionBill(BILL)).toEqual({ state: "unavailable", issue: "items_shape" });
    state.minibar = [minibar(BILL, "not-a-uuid", "Água sem gás", 1, 5)];
    expect(await readRawConsumptionBill(BILL)).toEqual({ state: "unavailable", issue: "items_shape" });
    state.minibar = [{ ...minibar(BILL, WATER, "Água sem gás", 1, 5), minibar_items: null }];
    expect(await readRawConsumptionBill(BILL)).toEqual({ state: "unavailable", issue: "items_shape" });
  });

  it("refuses to read when the area writes to a different database", async () => {
    vi.stubEnv("SUPABASE_URL", "https://other.supabase.co");
    expect(await readRawConsumptionBill(BILL)).toEqual({ state: "unavailable", issue: "database_mismatch" });
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "");
    expect(await readRawConsumptionBill(BILL)).toEqual({ state: "unavailable", issue: "database_unconfigured" });
    expect(state.billReads).toBe(0);
  });

  it("reports unknown accounts and walk-in accounts as not found", async () => {
    expect(await readRawConsumptionBill("33333333-3333-4333-8333-333333333333")).toEqual({ state: "not_found" });
    expect(await readRawConsumptionBill("not-a-uuid")).toEqual({ state: "not_found" });
    state.bills = [bill({ room_id: null })];
    expect(await readRawConsumptionBill(BILL)).toEqual({ state: "not_found" });
  });

  it("re-reads only version and status for the check right before sending", async () => {
    expect(await readConsumptionBillVersion(BILL)).toEqual({ state: "ready", version: 9, status: "paid" });
    state.bills = [bill({ version: 12, status: "aberta" })];
    expect(await readConsumptionBillVersion(BILL)).toEqual({ state: "ready", version: 12, status: "open" });
    expect(state.billReads).toBe(2);
  });

  it("lists every account the main system ties to a reservation", async () => {
    state.bills = [bill(), bill({ id: OTHER_BILL }), bill({ id: "44444444-4444-4444-8444-444444444444", stays_reservation_id: "another-stay" })];
    expect(await listConsumptionBillIdsForReservation("stays-synthetic")).toEqual({ state: "ready", accountIds: [BILL, OTHER_BILL] });
    expect(await listConsumptionBillIdsForReservation("")).toEqual({ state: "ready", accountIds: [] });
  });

  it("lista em lote as contas ainda sem pagamento das reservas pedidas, dizendo se já têm consumo", async () => {
    const CLOSED = "33333333-3333-4333-8333-333333333333";
    const EMPTY = "44444444-4444-4444-8444-444444444444";
    const CANCELLED_ONLY = "55555555-5555-4555-8555-555555555555";
    state.bills = [
      bill({ status: "aberta" }),                                                     // aberta, com frigobar e bar
      bill({ id: CLOSED, status: "fechada", stays_reservation_id: "stays-other" }),   // fechada, com frigobar
      bill({ id: EMPTY, status: "reaberta", stays_reservation_id: "stays-other" }),   // sem nenhum item
      bill({ id: CANCELLED_ONLY, status: "aberta", stays_reservation_id: "stays-third" }), // só comanda cancelada
      bill({ id: OTHER_BILL, status: "paga", stays_reservation_id: "stays-other" }),  // paga: não entra
      bill({ id: "66666666-6666-4666-8666-666666666666", status: "aberta", stays_reservation_id: "stays-not-asked" }),
      bill({ id: "77777777-7777-4777-8777-777777777777", status: "aberta", room_id: null }), // avulsa, sem suíte
    ];
    state.minibar = [minibar(BILL, WATER, "Água sem gás", 3, 5), minibar(CLOSED, WATER, "Água sem gás", 1, 5)];
    state.poolbar = [poolbar(BILL, SNACK, "Bolinho", 1, 60), poolbar(CANCELLED_ONLY, SNACK, "Bolinho", 4, 60, "cancelada")];
    const result = await listUnpaidConsumptionBills(["stays-synthetic", "stays-other", "stays-third", "stays-synthetic", ""]);
    expect(result).toEqual({ state: "ready", bills: [
      { accountId: BILL, staysReservationId: "stays-synthetic", status: "open", hasConsumption: true },
      { accountId: CLOSED, staysReservationId: "stays-other", status: "closed_pending_payment", hasConsumption: true },
      { accountId: EMPTY, staysReservationId: "stays-other", status: "open", hasConsumption: false },
      { accountId: CANCELLED_ONLY, staysReservationId: "stays-third", status: "open", hasConsumption: false },
    ] });
    expect(await listUnpaidConsumptionBills([])).toEqual({ state: "ready", bills: [] });
    expect(state.writes).toBe(0);
  });

  it("pagamento das contas em lote: situação, data e forma, só das contas pedidas e sem gravar nada", async () => {
    state.bills = [
      bill(),
      bill({ id: OTHER_BILL, status: "paga", payment_method: null, paid_at: "2026-09-10T15:00:00Z" }),
      bill({ id: "33333333-3333-4333-8333-333333333333", status: "fechada", payment_method: null, paid_at: null }),
      bill({ id: "44444444-4444-4444-8444-444444444444" }),
    ];
    const result = await listConsumptionBillPayments([BILL.toUpperCase(), OTHER_BILL, "33333333-3333-4333-8333-333333333333", "99999999-9999-4999-8999-999999999999", "not-an-id", BILL]);
    expect(result).toEqual({ state: "ready", payments: [
      { accountId: BILL, paid: true, paidAt: "2026-11-20T15:00:00Z", paymentMethod: "pix" },
      { accountId: OTHER_BILL, paid: true, paidAt: "2026-09-10T15:00:00Z", paymentMethod: null },
      { accountId: "33333333-3333-4333-8333-333333333333", paid: false, paidAt: null, paymentMethod: null },
    ] });
    expect(await listConsumptionBillPayments([])).toEqual({ state: "ready", payments: [] });
    expect(state.writes).toBe(0);
    // falha de leitura nunca vira lista vazia
    state.failing.add("room_bills");
    expect(await listConsumptionBillPayments([BILL])).toEqual({ state: "unavailable", issue: "database_error" });
  });

  it("falha de leitura das contas sem pagamento nunca vira 'nenhuma conta'", async () => {
    state.bills = [bill({ status: "aberta" })];
    state.failing.add("room_bills");
    expect(await listUnpaidConsumptionBills(["stays-synthetic"])).toEqual({ state: "unavailable", issue: "database_error" });
    state.failing.clear(); state.failing.add("room_bill_minibar_items");
    expect((await listUnpaidConsumptionBills(["stays-synthetic"])).state).toBe("unavailable");
    state.failing.clear();
    vi.stubEnv("SUPABASE_URL", "https://other.supabase.co");
    expect(await listUnpaidConsumptionBills(["stays-synthetic"])).toEqual({ state: "unavailable", issue: "database_mismatch" });
    vi.stubEnv("SUPABASE_URL", "https://example.supabase.co");
    vi.stubEnv("SUPABASE_SERVICE_ROLE_KEY", "");
    expect(await listUnpaidConsumptionBills(["stays-synthetic"])).toEqual({ state: "unavailable", issue: "database_unconfigured" });
  });

  it("lists the real products of both menus, active or not", async () => {
    state.products = {
      minibar_items: [{ id: WATER, name: "Água sem gás", price: 5, active: true, position: 1 }],
      poolbar_items: [{ id: SNACK, category: "Petiscos", name: "Bolinho", price: 60, active: false, position: 3 }],
    };
    expect(await listConsumptionProducts()).toEqual({ state: "ready", products: [
      { category: "minibar", productId: WATER, name: "Água sem gás", priceCents: 500, active: true, group: null, position: 1 },
      { category: "pool_bar", productId: SNACK, name: "Bolinho", priceCents: 6000, active: false, group: "Petiscos", position: 3 },
    ] });
    state.failing.add("poolbar_items");
    expect(await listConsumptionProducts()).toEqual({ state: "unavailable", issue: "database_error" });
    expect(state.writes).toBe(0);
  });
});

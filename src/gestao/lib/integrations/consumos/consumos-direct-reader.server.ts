import "server-only";

import { computeBillTotals, SERVICE_CHARGE_RATE, type MinibarRow, type PoolbarRow } from "@/lib/room-bills";
import type { createAdminClient } from "@/lib/supabase/admin";

// Leitura em lote das contas de consumo, direto do banco do sistema principal (schema public).
//
// A função do sistema principal (src/lib/integration/stay-accounts.ts) faz 2 consultas POR CONTA
// e ignora erro na leitura dos itens (a conta sai com total zero). Aqui a área lê os itens de
// uma página inteira de contas em 2 consultas, confere erro e quantidade de linhas, e monta a
// conta no mesmo formato. A matemática dos totais continua sendo a do sistema principal
// (computeBillTotals); a igualdade com a função dele é conferida por teste.
// Somente leitura: nada aqui grava em tabela nenhuma.

type DirectClient = ReturnType<typeof createAdminClient>;

export const BILL_SELECT =
  "id, room_id, status, guest_slot, guest_name_hint, stays_reservation_id, version, service_charge_waived, payment_method, opened_at, updated_at, closed_at, paid_at, rooms(number)";
const MINIBAR_SELECT = "bill_id, minibar_item_id, quantity, price_snapshot, minibar_items(name)";
const POOLBAR_SELECT =
  "quantity, price_snapshot, poolbar_item_id, poolbar_items(name), bar_comandas!inner(bill_id, status)";
const ITEM_PAGE = 1_000;
const ITEM_MAX_PAGES = 50;

export class ConsumptionReadError extends Error {
  constructor(readonly issue: string) {
    super(issue);
    this.name = "ConsumptionReadError";
  }
}

export type BillRow = {
  id: string;
  room_id: string;
  status: string;
  guest_slot: string;
  stays_reservation_id: string | null;
  version: number;
  service_charge_waived: boolean;
  payment_method: string | null;
  updated_at: string;
  paid_at: string | null;
  rooms: { number: string } | null;
};

export type RawConsumptionItem = {
  id: string;
  category: "minibar" | "pool_bar";
  product_id: string;
  description: string;
  quantity: number;
  service_charge_cents: number;
  total_cents: number;
};

export type RawConsumptionAccount = {
  account_id: string;
  property_id: "vila-corada";
  version: number;
  status: "open" | "closed_pending_payment" | "paid";
  currency: "BRL";
  room_id: string;
  room_number: string;
  guest_slot: string;
  reservation: { stays_id: string | null; link_status: "linked" | "unlinked" };
  items: RawConsumptionItem[];
  payment_data_quality: "complete" | "not_recorded";
  totals: { gross_cents: number; service_charge_cents: number; total_cents: number; reported_paid_cents: number | null };
  updated_at: string;
};

const toCents = (value: number) => Math.round(value * 100);

/** Uma página de contas (ordem crescente de id). Erro do banco vira exceção, nunca lista vazia. */
export async function readBillsPage(client: DirectClient, cursor: string | null, limit: number): Promise<BillRow[]> {
  let query = client.from("room_bills").select(BILL_SELECT).not("room_id", "is", null)
    .order("id", { ascending: true }).limit(limit);
  if (cursor) query = query.gt("id", cursor);
  const { data, error } = await query;
  if (error || !Array.isArray(data)) throw new ConsumptionReadError("database_error");
  return data as unknown as BillRow[];
}

export async function readBillById(client: DirectClient, billId: string): Promise<BillRow | null> {
  const { data, error } = await client.from("room_bills").select(BILL_SELECT).eq("id", billId)
    .not("room_id", "is", null).limit(1);
  if (error || !Array.isArray(data)) throw new ConsumptionReadError("database_error");
  return (data[0] as unknown as BillRow | undefined) ?? null;
}

/**
 * Lê todas as linhas de uma consulta de itens. O banco limita linhas por resposta; por isso
 * a leitura segue em faixas até alcançar a contagem exata informada pelo próprio banco.
 * Se a contagem não fecha, a leitura falha: conta com item faltando nunca é devolvida.
 */
async function readAllRows<T>(
  run: (from: number, to: number) => PromiseLike<{ data: unknown; error: unknown; count: number | null }>,
): Promise<T[]> {
  const rows: T[] = [];
  for (let page = 0; page < ITEM_MAX_PAGES; page += 1) {
    const { data, error, count } = await run(rows.length, rows.length + ITEM_PAGE - 1);
    if (error || !Array.isArray(data) || typeof count !== "number") throw new ConsumptionReadError("items_error");
    rows.push(...(data as T[]));
    if (rows.length === count) return rows;
    if (rows.length > count || data.length === 0) throw new ConsumptionReadError("items_incomplete");
  }
  throw new ConsumptionReadError("items_limit");
}

/** Itens de frigobar e de bar de várias contas, em 2 consultas (mais faixas extras só se houver muitas linhas). */
export async function readItemRows(client: DirectClient, billIds: readonly string[]) {
  if (billIds.length === 0) return { minibar: [] as MinibarRow[], poolbar: [] as PoolbarRow[] };
  const ids = [...billIds];
  const [minibar, poolbar] = await Promise.all([
    readAllRows<MinibarRow>((from, to) => client.from("room_bill_minibar_items")
      .select(MINIBAR_SELECT, { count: "exact" }).in("bill_id", ids).gt("quantity", 0)
      .order("id", { ascending: true }).range(from, to)),
    readAllRows<PoolbarRow>((from, to) => client.from("bar_comanda_items")
      .select(POOLBAR_SELECT, { count: "exact" }).in("bar_comandas.bill_id", ids)
      .neq("bar_comandas.status", "cancelada").gt("quantity", 0)
      .order("id", { ascending: true }).range(from, to)),
  ]);
  // Uma linha de bar sem a comanda embutida não pode ser atribuída a conta nenhuma.
  if (poolbar.some(row => !row.bar_comandas || typeof row.bar_comandas.bill_id !== "string"))
    throw new ConsumptionReadError("items_shape");
  return { minibar, poolbar };
}

function mapStatus(status: string): RawConsumptionAccount["status"] {
  if (status === "fechada") return "closed_pending_payment";
  if (status === "paga") return "paid";
  return "open";
}

/**
 * Monta a conta com as mesmas regras do sistema principal (buildIntegrationAccount).
 * Só entram os campos que a área usa.
 */
export function buildAccount(bill: BillRow, minibar: MinibarRow[], poolbar: PoolbarRow[]): RawConsumptionAccount {
  const waived = bill.service_charge_waived;
  const totals = computeBillTotals(bill.id, minibar, poolbar, waived);
  const items: RawConsumptionItem[] = [
    ...totals.minibarItems.map(item => ({
      id: `minibar:${item.id}`, category: "minibar" as const, product_id: item.id, description: item.name,
      quantity: item.quantity, service_charge_cents: 0, total_cents: toCents(item.subtotal),
    })),
    ...totals.poolbarItems.map(item => {
      const gross = toCents(item.subtotal);
      const service = waived ? 0 : Math.round(gross * SERVICE_CHARGE_RATE);
      return { id: `pool_bar:${item.id}`, category: "pool_bar" as const, product_id: item.id, description: item.name,
        quantity: item.quantity, service_charge_cents: service, total_cents: gross + service };
    }),
  ];
  const totalCents = toCents(totals.grandTotal);
  const paid = bill.status === "paga" && Boolean(bill.payment_method) && Boolean(bill.paid_at);
  return {
    account_id: bill.id, property_id: "vila-corada", version: bill.version, status: mapStatus(bill.status),
    currency: "BRL", room_id: bill.room_id, room_number: bill.rooms?.number ?? "—", guest_slot: bill.guest_slot,
    reservation: { stays_id: bill.stays_reservation_id, link_status: bill.stays_reservation_id ? "linked" : "unlinked" },
    items, payment_data_quality: paid ? "complete" : "not_recorded",
    totals: { gross_cents: toCents(totals.minibarTotal + totals.poolbarSubtotal),
      service_charge_cents: toCents(totals.serviceCharge), total_cents: totalCents,
      reported_paid_cents: paid ? totalCents : null },
    updated_at: bill.updated_at,
  };
}

/**
 * O sistema principal arredonda a taxa de serviço duas vezes: por item e sobre o total do bar.
 * Com preços como R$ 12,95 as duas contas diferem em centavos e a soma dos itens deixa de bater
 * com o total cobrado do hóspede. O total da conta é o que vale (é o que o hóspede paga); aqui a
 * diferença de arredondamento é levada para a taxa de serviço dos itens de bar, no máximo 1 centavo
 * por item. Diferença maior que isso não é arredondamento e fica como está, para ser recusada.
 */
export function reconcileRounding(account: RawConsumptionAccount): RawConsumptionAccount {
  const { gross_cents: gross, total_cents: total } = account.totals;
  let service = account.totals.service_charge_cents;
  if (gross + service !== total && Math.abs(total - gross - service) <= 1 && total - gross >= 0) service = total - gross;
  const difference = total - account.items.reduce((sum, item) => sum + item.total_cents, 0);
  const adjustable = account.items
    .map((item, index) => ({ item, index }))
    .filter(({ item }) => item.category === "pool_bar" && item.service_charge_cents > 0)
    .sort((a, b) => b.item.total_cents - a.item.total_cents || a.index - b.index);
  if (service === account.totals.service_charge_cents && difference === 0) return account;
  if (difference !== 0 && Math.abs(difference) > adjustable.length) return account;
  const step = Math.sign(difference);
  const chosen = new Set(adjustable.slice(0, Math.abs(difference)).map(({ index }) => index));
  return {
    ...account,
    items: account.items.map((item, index) => chosen.has(index)
      ? { ...item, service_charge_cents: item.service_charge_cents + step, total_cents: item.total_cents + step }
      : item),
    totals: { ...account.totals, service_charge_cents: service },
  };
}

/** Contas prontas de uma lista de linhas de room_bills, com os itens lidos em lote. */
export async function readAccountsFor(client: DirectClient, bills: readonly BillRow[]): Promise<RawConsumptionAccount[]> {
  const { minibar, poolbar } = await readItemRows(client, bills.map(bill => bill.id));
  return bills.map(bill => reconcileRounding(buildAccount(bill, minibar, poolbar)));
}

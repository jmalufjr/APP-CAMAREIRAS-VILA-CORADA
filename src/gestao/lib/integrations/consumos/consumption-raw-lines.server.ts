import "server-only";

import { computeBillTotals, type MinibarRow, type PoolbarRow } from "@/lib/room-bills";
import { createAdminClient } from "@/lib/supabase/admin";
import { ConsumptionReadError, readBillById, readItemRows, type BillRow } from "./consumos-direct-reader.server";

// LINHAS CRUAS de uma conta de consumo, para a nota de consumo (NFC-e).
//
// O leitor das telas (consumos-direct-reader.server.ts) soma por produto e perde o preço de cada lançamento.
// A nota precisa de quantidade x preço cobrado, linha a linha; por isso este arquivo devolve as linhas como
// estão no banco do sistema principal (schema public): room_bill_minibar_items e bar_comanda_items de comandas
// não canceladas. As consultas são as MESMAS do leitor das telas (readBillById / readItemRows), que continua
// igual. O total pago pelo hóspede continua vindo da conta do sistema principal (computeBillTotals).
// Somente leitura: nada aqui grava em tabela nenhuma. Nunca registrar dados da conta em log.

type DirectClient = ReturnType<typeof createAdminClient>;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const BILL_SELECT =
  "id, room_id, status, guest_slot, guest_name_hint, stays_reservation_id, version, service_charge_waived, payment_method, opened_at, updated_at, closed_at, paid_at, rooms(number)";
const MAX_BILLS_PER_RESERVATION = 20;

export type RawConsumptionLine = {
  category: "minibar" | "pool_bar";
  /** minibar_items.id ou poolbar_items.id */
  productId: string;
  /** Nome do produto hoje no cardápio. */
  description: string;
  quantity: number;
  /** price_snapshot do lançamento, em centavos. */
  unitPriceCents: number;
};

export type RawConsumptionBill = {
  accountId: string;
  /** room_bills.version: sobe a cada mudança na conta, em item ou em comanda. */
  version: number;
  status: "open" | "closed_pending_payment" | "paid";
  /** Reserva da Stays informada pelo sistema principal (_id), quando há. */
  staysReservationId: string | null;
  suiteLabel: string | null;
  serviceChargeWaived: boolean;
  paymentMethod: string | null;
  paidAt: string | null;
  updatedAt: string;
  lines: RawConsumptionLine[];
  totals: {
    /** Soma exata de quantidade x preço de todas as linhas. */
    productsCents: number;
    /** Taxa de serviço cobrada (só sobre o bar; zero quando isenta). */
    serviceFeeCents: number;
    /** Total da conta no sistema principal: é o que o hóspede pagou. */
    totalCents: number;
    /** true quando linhas, taxa e total fecham entre si. */
    consistent: boolean;
  };
};

export type RawConsumptionRead =
  | { state: "ready"; bill: RawConsumptionBill }
  | { state: "not_found" }
  | { state: "unavailable"; issue: string };

export type ConsumptionProduct = {
  category: "minibar" | "pool_bar";
  productId: string;
  name: string;
  priceCents: number;
  active: boolean;
  /** Grupo do cardápio do bar (Petiscos, Drinks...), quando há. */
  group: string | null;
  position: number;
};

const sameAddress = (a: string, b: string) => a.trim().replace(/\/+$/, "").toLowerCase() === b.trim().replace(/\/+$/, "").toLowerCase();

/** Mesma regra do leitor das telas: ler de um banco e gravar em outro nunca pode passar em silêncio. */
function directClient(): DirectClient | "mismatch" | null {
  const address = process.env.NEXT_PUBLIC_SUPABASE_URL?.trim();
  if (!address || !process.env.SUPABASE_SERVICE_ROLE_KEY?.trim()) return null;
  const writeAddress = process.env.SUPABASE_URL?.trim();
  if (writeAddress && !sameAddress(writeAddress, address)) return "mismatch";
  return createAdminClient();
}

function mapStatus(status: string): RawConsumptionBill["status"] {
  if (status === "fechada") return "closed_pending_payment";
  if (status === "paga") return "paid";
  return "open";
}

function priceCents(value: unknown): number {
  const price = Number(value);
  const cents = Math.round(price * 100);
  if (value === null || value === "" || !Number.isFinite(price) || price < 0 || !Number.isSafeInteger(cents) || Math.abs(price * 100 - cents) > 1e-6)
    throw new ConsumptionReadError("items_shape");
  return cents;
}
function line(category: RawConsumptionLine["category"], productId: unknown, name: unknown, quantity: unknown, price: unknown): RawConsumptionLine {
  if (typeof productId !== "string" || !UUID.test(productId) || typeof name !== "string"
    || typeof quantity !== "number" || !Number.isSafeInteger(quantity) || quantity <= 0) throw new ConsumptionReadError("items_shape");
  return { category, productId: productId.toLowerCase(), description: name, quantity, unitPriceCents: priceCents(price) };
}

/** Monta a conta com as linhas como estão no banco. Exportada para teste. */
export function buildRawBill(bill: BillRow, minibar: readonly MinibarRow[], poolbar: readonly PoolbarRow[]): RawConsumptionBill {
  if (!Number.isSafeInteger(bill.version) || bill.version < 0) throw new ConsumptionReadError("bill_shape");
  const ownMinibar = minibar.filter(row => row.bill_id === bill.id);
  const ownPoolbar = poolbar.filter(row => row.bar_comandas.bill_id === bill.id && row.bar_comandas.status !== "cancelada");
  const lines = [
    ...ownMinibar.map(row => line("minibar", row.minibar_item_id, row.minibar_items?.name, row.quantity, row.price_snapshot)),
    ...ownPoolbar.map(row => line("pool_bar", row.poolbar_item_id, row.poolbar_items?.name, row.quantity, row.price_snapshot)),
  ];
  const productsCents = lines.reduce((sum, item) => sum + item.quantity * item.unitPriceCents, 0);
  const barCents = lines.filter(item => item.category === "pool_bar").reduce((sum, item) => sum + item.quantity * item.unitPriceCents, 0);
  const waived = bill.service_charge_waived === true;
  const totals = computeBillTotals(bill.id, [...ownMinibar], [...ownPoolbar], waived);
  const totalCents = Math.round(totals.grandTotal * 100);
  const serviceFeeCents = totalCents - productsCents;
  // A taxa é 10% do bar, arredondada sobre o total: aceita-se 1 centavo de diferença de arredondamento, não mais.
  const expectedFee = waived ? 0 : Math.round(barCents / 10);
  const consistent = Number.isSafeInteger(totalCents) && serviceFeeCents >= 0 && Math.abs(serviceFeeCents - expectedFee) <= 1
    && (!waived || serviceFeeCents === 0);
  return {
    accountId: bill.id.toLowerCase(), version: bill.version, status: mapStatus(bill.status),
    staysReservationId: bill.stays_reservation_id || null,
    suiteLabel: bill.rooms?.number ? `Suíte ${bill.rooms.number}` : null,
    serviceChargeWaived: waived, paymentMethod: bill.payment_method || null, paidAt: bill.paid_at || null, updatedAt: bill.updated_at,
    lines, totals: { productsCents, serviceFeeCents, totalCents, consistent },
  };
}

function issueOf(error: unknown): string {
  // Sem detalhe de conexão nem dado da conta: só o código curto.
  return error instanceof ConsumptionReadError ? error.issue : "database_error";
}

/**
 * A conta AO VIVO, com as linhas cruas. A versão é lida antes e depois dos itens: se a conta mudou no meio da
 * leitura, a leitura é recusada (nunca devolve itens de uma versão com cabeçalho de outra).
 */
export async function readRawConsumptionBill(accountId: string): Promise<RawConsumptionRead> {
  if (!UUID.test(accountId)) return { state: "not_found" };
  try {
    const client = directClient();
    if (client === "mismatch") return { state: "unavailable", issue: "database_mismatch" };
    if (!client) return { state: "unavailable", issue: "database_unconfigured" };
    const before = await readBillById(client, accountId);
    if (!before) return { state: "not_found" };
    const { minibar, poolbar } = await readItemRows(client, [before.id]);
    const after = await readBillById(client, accountId);
    if (!after || after.version !== before.version || after.status !== before.status) return { state: "unavailable", issue: "changed_during_read" };
    return { state: "ready", bill: buildRawBill(after, minibar, poolbar) };
  } catch (error) {
    return { state: "unavailable", issue: issueOf(error) };
  }
}

/** Só o cabeçalho da conta (versão e situação), para reconferir no instante de emitir. */
export async function readConsumptionBillVersion(accountId: string): Promise<{ state: "ready"; version: number; status: RawConsumptionBill["status"] } | { state: "not_found" } | { state: "unavailable"; issue: string }> {
  if (!UUID.test(accountId)) return { state: "not_found" };
  try {
    const client = directClient();
    if (client === "mismatch") return { state: "unavailable", issue: "database_mismatch" };
    if (!client) return { state: "unavailable", issue: "database_unconfigured" };
    const bill = await readBillById(client, accountId);
    if (!bill) return { state: "not_found" };
    if (!Number.isSafeInteger(bill.version)) return { state: "unavailable", issue: "bill_shape" };
    return { state: "ready", version: bill.version, status: mapStatus(bill.status) };
  } catch (error) {
    return { state: "unavailable", issue: issueOf(error) };
  }
}

/** Ids das contas de consumo que o sistema principal liga a uma reserva da Stays (pode haver mais de uma). */
export async function listConsumptionBillIdsForReservation(staysReservationId: string): Promise<{ state: "ready"; accountIds: string[] } | { state: "unavailable"; issue: string }> {
  if (!staysReservationId || staysReservationId.length > 120) return { state: "ready", accountIds: [] };
  try {
    const client = directClient();
    if (client === "mismatch") return { state: "unavailable", issue: "database_mismatch" };
    if (!client) return { state: "unavailable", issue: "database_unconfigured" };
    const { data, error, count } = await client.from("room_bills").select(BILL_SELECT, { count: "exact" })
      .eq("stays_reservation_id", staysReservationId).not("room_id", "is", null)
      .order("opened_at", { ascending: true }).order("id", { ascending: true }).limit(MAX_BILLS_PER_RESERVATION);
    if (error || !Array.isArray(data) || typeof count !== "number") throw new ConsumptionReadError("database_error");
    // Lista cortada não pode parecer completa.
    if (count !== data.length) throw new ConsumptionReadError("accounts_incomplete");
    return { state: "ready", accountIds: (data as unknown as BillRow[]).map(bill => bill.id.toLowerCase()) };
  } catch (error) {
    return { state: "unavailable", issue: issueOf(error) };
  }
}

export type UnpaidConsumptionBill = {
  accountId: string;
  staysReservationId: string;
  status: "open" | "closed_pending_payment";
  /** true quando a conta tem pelo menos um item lançado (frigobar ou comanda não cancelada). */
  hasConsumption: boolean;
};
const UNPAID_CHUNK = 100;
const UNPAID_MAX_BILLS = 1000;

/**
 * Contas ainda SEM pagamento (abertas ou fechadas) das reservas pedidas, em lote, dizendo se já têm consumo
 * lançado. Serve aos selos das reservas ("Aguardando pagamento da conta"). Somente leitura.
 * Lista cortada ou erro de leitura nunca vira "nenhuma conta": devolve unavailable.
 */
export async function listUnpaidConsumptionBills(staysReservationIds: readonly string[]): Promise<{ state: "ready"; bills: UnpaidConsumptionBill[] } | { state: "unavailable"; issue: string }> {
  const ids = [...new Set(staysReservationIds.filter(id => typeof id === "string" && id.length > 0 && id.length <= 120))];
  if (!ids.length) return { state: "ready", bills: [] };
  try {
    const client = directClient();
    if (client === "mismatch") return { state: "unavailable", issue: "database_mismatch" };
    if (!client) return { state: "unavailable", issue: "database_unconfigured" };
    const rows: { id: string; status: string; stays_reservation_id: string }[] = [];
    for (let start = 0; start < ids.length; start += UNPAID_CHUNK) {
      const { data, error, count } = await client.from("room_bills").select("id, status, stays_reservation_id", { count: "exact" })
        .in("stays_reservation_id", ids.slice(start, start + UNPAID_CHUNK)).neq("status", "paga").not("room_id", "is", null)
        .order("id", { ascending: true }).limit(UNPAID_MAX_BILLS);
      if (error || !Array.isArray(data) || typeof count !== "number") throw new ConsumptionReadError("database_error");
      if (count !== data.length) throw new ConsumptionReadError("accounts_incomplete");
      rows.push(...(data as unknown as { id: string; status: string; stays_reservation_id: string }[]));
    }
    const withConsumption = new Set<string>();
    for (let start = 0; start < rows.length; start += UNPAID_CHUNK) {
      const { minibar, poolbar } = await readItemRows(client, rows.slice(start, start + UNPAID_CHUNK).map(row => row.id));
      for (const row of minibar) withConsumption.add(row.bill_id);
      for (const row of poolbar) if (row.bar_comandas.status !== "cancelada") withConsumption.add(row.bar_comandas.bill_id);
    }
    return { state: "ready", bills: rows.filter(row => typeof row.id === "string" && typeof row.stays_reservation_id === "string").map(row => ({
      accountId: row.id.toLowerCase(), staysReservationId: row.stays_reservation_id,
      status: mapStatus(row.status) === "closed_pending_payment" ? "closed_pending_payment" as const : "open" as const,
      hasConsumption: withConsumption.has(row.id),
    })) };
  } catch (error) {
    return { state: "unavailable", issue: issueOf(error) };
  }
}

export type ConsumptionBillPayment = {
  accountId: string;
  /** A conta está paga no aplicativo. */
  paid: boolean;
  paidAt: string | null;
  /** Forma de pagamento como está no aplicativo (pix, cartao_credito...); null quando não foi registrada. */
  paymentMethod: string | null;
};

/**
 * Pagamento (situação, data e forma) das contas pedidas, em lote. Serve à regra de "em qual nota o consumo sai":
 * conta paga antes do início da nota de consumo e conta paga sem forma de pagamento saem na nota de hospedagem.
 * Somente leitura. Conta que não existe fica fora da lista; erro de leitura nunca vira lista vazia.
 */
export async function listConsumptionBillPayments(accountIds: readonly string[]): Promise<{ state: "ready"; payments: ConsumptionBillPayment[] } | { state: "unavailable"; issue: string }> {
  const ids = [...new Set(accountIds.filter(id => typeof id === "string" && UUID.test(id)).map(id => id.toLowerCase()))];
  if (!ids.length) return { state: "ready", payments: [] };
  try {
    const client = directClient();
    if (client === "mismatch") return { state: "unavailable", issue: "database_mismatch" };
    if (!client) return { state: "unavailable", issue: "database_unconfigured" };
    const payments: ConsumptionBillPayment[] = [];
    for (let start = 0; start < ids.length; start += UNPAID_CHUNK) {
      const { data, error, count } = await client.from("room_bills").select("id, status, payment_method, paid_at", { count: "exact" })
        .in("id", ids.slice(start, start + UNPAID_CHUNK)).order("id", { ascending: true }).limit(UNPAID_CHUNK);
      if (error || !Array.isArray(data) || typeof count !== "number") throw new ConsumptionReadError("database_error");
      if (count !== data.length) throw new ConsumptionReadError("accounts_incomplete");
      for (const row of data as unknown as { id: unknown; status: unknown; payment_method: unknown; paid_at: unknown }[]) {
        if (typeof row.id !== "string" || typeof row.status !== "string") throw new ConsumptionReadError("bill_shape");
        payments.push({ accountId: row.id.toLowerCase(), paid: mapStatus(row.status) === "paid",
          paidAt: typeof row.paid_at === "string" && row.paid_at ? row.paid_at : null,
          paymentMethod: typeof row.payment_method === "string" && row.payment_method ? row.payment_method : null });
      }
    }
    return { state: "ready", payments };
  } catch (error) {
    return { state: "unavailable", issue: issueOf(error) };
  }
}

/** Produtos reais do frigobar e do bar da piscina (ativos e inativos), para a tela de vínculos. */
export async function listConsumptionProducts(): Promise<{ state: "ready"; products: ConsumptionProduct[] } | { state: "unavailable"; issue: string }> {
  try {
    const client = directClient();
    if (client === "mismatch") return { state: "unavailable", issue: "database_mismatch" };
    if (!client) return { state: "unavailable", issue: "database_unconfigured" };
    const [minibar, poolbar] = await Promise.all([
      client.from("minibar_items").select("id, name, price, active, position", { count: "exact" }).order("position", { ascending: true }).limit(1000),
      client.from("poolbar_items").select("id, category, name, price, active, position", { count: "exact" }).order("position", { ascending: true }).limit(1000),
    ]);
    if (minibar.error || poolbar.error || !Array.isArray(minibar.data) || !Array.isArray(poolbar.data)
      || minibar.count !== minibar.data.length || poolbar.count !== poolbar.data.length) throw new ConsumptionReadError("database_error");
    const product = (category: ConsumptionProduct["category"], raw: Record<string, unknown>): ConsumptionProduct => {
      if (typeof raw.id !== "string" || !UUID.test(raw.id) || typeof raw.name !== "string") throw new ConsumptionReadError("items_shape");
      return { category, productId: raw.id.toLowerCase(), name: raw.name, priceCents: priceCents(raw.price), active: raw.active === true,
        group: typeof raw.category === "string" && raw.category ? raw.category : null, position: Number(raw.position) || 0 };
    };
    return { state: "ready", products: [
      ...(minibar.data as unknown as Record<string, unknown>[]).map(raw => product("minibar", raw)),
      ...(poolbar.data as unknown as Record<string, unknown>[]).map(raw => product("pool_bar", raw)),
    ] };
  } catch (error) {
    return { state: "unavailable", issue: issueOf(error) };
  }
}

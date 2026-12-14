import "server-only";

import { directClient } from "./consumos-client.server";
import { BILL_SELECT, ConsumptionReadError, readAccountsFor, type BillRow } from "./consumos-direct-reader.server";
import { listImportedConsumptionCharges } from "./consumption-charge.server";
import { listConsumptionExclusions } from "./consumption-review.server";

// Contas de consumo do app das camareiras que ainda NÃO foram pagas (aberta, fechada ou reaberta) e têm valor.
// Uma conta só vira cobrança na gestão depois de fechada e associada; até lá ela não aparece em reserva
// nenhuma. Este leitor existe para que esse consumo nunca fique invisível: na página da reserva e no alerta
// de "conta aberta depois do check-out". Somente leitura; erro de leitura vira "unavailable", nunca lista vazia.

export type UnpaidConsumptionBill = {
  accountId: string;
  roomNumber: string;
  status: "open" | "closed_pending_payment";
  reservationExternalId: string | null;
  guestName: string | null;
  stayCheckIn: string | null;
  stayCheckOut: string | null;
  totalCents: number;
  items: { id: string; description: string; quantity: number; totalCents: number }[];
};

export type UnpaidConsumptionRead =
  | { state: "ready"; bills: UnpaidConsumptionBill[] }
  | { state: "unavailable"; issue: string };

type UnpaidBillRow = BillRow & { guest_name_hint: string | null; stay_check_in: string | null; stay_check_out: string | null };

const MAX_BILLS = 500;
const UNPAID_SELECT = `${BILL_SELECT}, stay_check_in, stay_check_out`;

async function readUnpaid(filter: { reservationExternalIds: readonly string[] } | { checkedOutBefore: string }): Promise<UnpaidConsumptionRead> {
  try {
    const client = directClient();
    if (client === "mismatch") return { state: "unavailable", issue: "database_mismatch" };
    if (!client) return { state: "unavailable", issue: "database_unconfigured" };
    let query = client.from("room_bills").select(UNPAID_SELECT, { count: "exact" })
      .neq("status", "paga").not("room_id", "is", null);
    query = "reservationExternalIds" in filter
      ? query.in("stays_reservation_id", [...filter.reservationExternalIds])
      : query.lt("stay_check_out", filter.checkedOutBefore);
    const { data, error, count } = await query.order("id", { ascending: true }).limit(MAX_BILLS);
    if (error || !Array.isArray(data) || typeof count !== "number") return { state: "unavailable", issue: "database_error" };
    // Lista cortada nunca é apresentada como completa.
    if (count !== data.length) return { state: "unavailable", issue: "bills_incomplete" };
    const rows = data as unknown as UnpaidBillRow[];
    const accounts = await readAccountsFor(client, rows);
    const byId = new Map(rows.map(row => [row.id, row]));
    const bills: UnpaidConsumptionBill[] = [];
    for (const account of accounts) {
      const row = byId.get(account.account_id);
      if (!row || account.status === "paid" || account.totals.total_cents <= 0) continue;
      bills.push({
        accountId: account.account_id, roomNumber: account.room_number, status: account.status,
        reservationExternalId: row.stays_reservation_id, guestName: row.guest_name_hint?.trim() || null,
        stayCheckIn: row.stay_check_in, stayCheckOut: row.stay_check_out, totalCents: account.totals.total_cents,
        items: account.items.map(item => ({ id: item.id, description: item.description, quantity: item.quantity, totalCents: item.total_cents })),
      });
    }
    return { state: "ready", bills };
  } catch (error) {
    return { state: "unavailable", issue: error instanceof ConsumptionReadError ? error.issue : "database_error" };
  }
}

/**
 * Contas não pagas, com valor, ligadas às reservas pedidas (room_bills.stays_reservation_id) e que ainda não
 * viraram cobrança de consumo na gestão nem foram excluídas localmente — ou seja, o consumo que nenhuma
 * cobrança da reserva representa ainda. Uma conta já importada não entra (evita contar o mesmo valor duas vezes).
 */
export async function listPendingConsumptionForReservations(reservationExternalIds: readonly string[]): Promise<UnpaidConsumptionRead> {
  const ids = [...new Set(reservationExternalIds.filter(Boolean))];
  if (!ids.length) return { state: "ready", bills: [] };
  const read = await readUnpaid({ reservationExternalIds: ids });
  if (read.state !== "ready" || !read.bills.length) return read;
  const accountIds = read.bills.map(bill => bill.accountId);
  const [imported, exclusions] = await Promise.all([listImportedConsumptionCharges(accountIds), listConsumptionExclusions(accountIds)]);
  if (imported.state !== "connected" || exclusions.state !== "connected") return { state: "unavailable", issue: "finance_unavailable" };
  const charged = new Set(imported.charges.filter(charge => charge.status === "active").map(charge => charge.accountId));
  const excluded = new Set(exclusions.exclusions.filter(item => item.excluded).map(item => item.accountId));
  return { state: "ready", bills: read.bills.filter(bill => !charged.has(bill.accountId) && !excluded.has(bill.accountId)) };
}

/** Contas não pagas, com valor, cujo check-out (data de Brasília) já passou: o hóspede saiu sem pagar. */
export function listUnpaidConsumptionAfterCheckout(today: string): Promise<UnpaidConsumptionRead> {
  return readUnpaid({ checkedOutBefore: today });
}

/** Soma por reserva; reserva sem conta pendente fica de fora. */
export function pendingConsumptionCentsByReservation(bills: readonly UnpaidConsumptionBill[]) {
  const totals = new Map<string, number>();
  for (const bill of bills) if (bill.reservationExternalId)
    totals.set(bill.reservationExternalId, (totals.get(bill.reservationExternalId) ?? 0) + bill.totalCents);
  return totals;
}

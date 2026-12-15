import "server-only";
import { bankScope, readByIds } from "./bank-statements.server";
import type { ReservationReceiptLink } from "./reservation-receipt-state";

export type ReservationReceiptLinks =
  | { state: "connected"; links: Map<string, ReservationReceiptLink[]> }
  | { state: "unavailable"; links: Map<string, ReservationReceiptLink[]> };

/**
 * Para a lista de Reservas: as entradas do sistema distribuídas para cada reserva e se cada uma já está ligada a um
 * crédito do extrato do banco. Recebe as cobranças ativas de cada reserva (as mesmas já lidas para o cartão).
 * Falha de leitura devolve "unavailable" — nunca "sem extrato". Entradas canceladas ficam de fora.
 */
export async function listReservationReceiptLinks(chargeIdsByReservation: ReadonlyMap<string, readonly string[]>): Promise<ReservationReceiptLinks> {
  const links = new Map<string, ReservationReceiptLink[]>();
  const reservationOfCharge = new Map<string, string>();
  for (const [reservation, chargeIds] of chargeIdsByReservation) for (const chargeId of chargeIds) reservationOfCharge.set(chargeId, reservation);
  if (!reservationOfCharge.size) return { state: "connected", links };
  try {
    const { db, property } = await bankScope();
    const distributions = await readByIds<{ charge_id: string; receipt_id: string; amount_cents: number | string }>([...reservationOfCharge.keys()],
      (chunk, from, to) => db.from("receipt_distributions").select("charge_id,receipt_id,amount_cents").eq("property_id", property)
        .eq("status", "active").in("charge_id", chunk).order("id").range(from, to));
    const receiptIds = [...new Set(distributions.map(row => row.receipt_id))];
    if (!receiptIds.length) return { state: "connected", links };
    const [receipts, matches, accounts] = await Promise.all([
      readByIds<{ id: string; receipt_code: string; method: string; description: string | null; account_id: string | null }>(receiptIds, (chunk, from, to) => db.from("financial_receipts")
        .select("id,receipt_code,method,description,account_id").eq("property_id", property).neq("status", "cancelled").in("id", chunk).order("id").range(from, to)),
      readByIds<{ receipt_id: string }>(receiptIds, (chunk, from, to) => db.from("bank_statement_matches").select("receipt_id")
        .eq("property_id", property).is("revoked_at", null).in("receipt_id", chunk).order("id").range(from, to)),
      db.from("financial_accounts").select("id,kind").eq("property_id", property).limit(500),
    ]);
    if (accounts.error) throw new Error("BANK_UNAVAILABLE");
    const accountKind = new Map((accounts.data ?? []).map(row => [row.id as string, row.kind as string]));
    const receiptById = new Map(receipts.map(row => [row.id, row]));
    // Um grupo de N créditos gera N linhas de vínculo para a mesma entrada: o Set tira a repetição.
    const matched = new Set(matches.map(row => row.receipt_id));
    const byReservation = new Map<string, Map<string, ReservationReceiptLink>>();
    for (const row of distributions) {
      const reservation = reservationOfCharge.get(row.charge_id), receipt = receiptById.get(row.receipt_id);
      if (!reservation || !receipt) continue;
      const perReceipt = byReservation.get(reservation) ?? new Map<string, ReservationReceiptLink>();
      const link = perReceipt.get(receipt.id) ?? { receiptId: receipt.id, code: receipt.receipt_code, cents: 0, method: receipt.method, description: receipt.description,
        accountKind: receipt.account_id ? accountKind.get(receipt.account_id) ?? null : null, matched: matched.has(receipt.id) };
      link.cents += Number(row.amount_cents);
      perReceipt.set(receipt.id, link);
      byReservation.set(reservation, perReceipt);
    }
    for (const [reservation, perReceipt] of byReservation) links.set(reservation, [...perReceipt.values()].sort((a, b) => a.code.localeCompare(b.code)));
    return { state: "connected", links };
  } catch { return { state: "unavailable", links: new Map() }; }
}

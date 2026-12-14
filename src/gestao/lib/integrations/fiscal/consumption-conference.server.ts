import "server-only";
import { createClient } from "@supabase/supabase-js";
import { readItemRows } from "@/gestao/lib/integrations/consumos/consumos-direct-reader.server";
import { computeBillTotals } from "@/lib/room-bills";
import { createAdminClient } from "@/lib/supabase/admin";
import {
  buildConsumptionConference, type ConferenceBill, type ConferenceCharge, type ConferenceNote, type ConsumptionConferenceRead,
} from "./consumption-conference";
import { nfceProductionActive, nfceStartDate } from "./consumption-note-routing";
import { onlyServiceChargeLines } from "./nfce-items";
import { productMapKey, type ProductMapEntry } from "./notes-contract";
import { listProductMap } from "./notes-read.server";

/**
 * Leitura da "Conferência do consumo" (Fiscal > Contabilidade). Somente leitura, nos dois bancos:
 *  - contas PAGAS do aplicativo (public.room_bills) dos últimos CONFERENCE_DAYS dias, com o total calculado pela
 *    mesma conta do sistema principal (computeBillTotals);
 *  - cobranças de consumo ativas (gestao.stay_charges) dessas contas e das notas, com o recebido (distributed_cents);
 *  - notas de consumo de PRODUÇÃO vivas (gestao.nfce_documents), de qualquer data.
 * Lista cortada nunca parece completa: vira "incomplete". Nunca registrar dados de conta ou de hóspede em log.
 */
export const CONFERENCE_DAYS = 30;
const CHUNK = 100;
const MAX_BILLS = 1000;
const MAX_NOTES = 2000;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export type { ConsumptionConferenceRead };

type BillRow = { id: string; status: string; stays_reservation_id: string | null; service_charge_waived: boolean | null; paid_at: string | null;
  guest_name_hint: string | null; rooms: { number: string } | null };
type ChargeRow = { id: string; source: string; source_key: string; reservation_external_id: string; reservation_reference: string;
  listing_name: string | null; amount_cents: number | string; distributed_cents: number | string };
type NoteRow = { account_id: string; status: string; number: number; reservation_external_id: string; reservation_reference: string;
  amount_cents: number | string; service_fee_cents: number | string; service_fee_mode: string; issued_at: string | null; created_at: string };

const chunks = <T,>(items: readonly T[]) => Array.from({ length: Math.ceil(items.length / CHUNK) }, (_, index) => items.slice(index * CHUNK, (index + 1) * CHUNK));
const sameAddress = (a: string, b: string) => a.trim().replace(/\/+$/, "").toLowerCase() === b.trim().replace(/\/+$/, "").toLowerCase();

/** O banco das camareiras, com a mesma conferência de endereço do leitor do consumo (ler de um banco e gravar em outro nunca passa calado). */
function housekeepingClient() {
  const address = process.env.NEXT_PUBLIC_SUPABASE_URL?.trim();
  const writeAddress = process.env.SUPABASE_URL?.trim();
  if (!address || !process.env.SUPABASE_SERVICE_ROLE_KEY?.trim() || (writeAddress && !sameAddress(writeAddress, address))) throw new Error("SOURCE_UNAVAILABLE");
  return createAdminClient();
}

async function readPaidBills(since: string, links: ReadonlyMap<string, ProductMapEntry> | null): Promise<{ bills: ConferenceBill[]; incomplete: boolean }> {
  const client = housekeepingClient();
  const { data, error, count } = await client.from("room_bills")
    .select("id, status, stays_reservation_id, service_charge_waived, paid_at, guest_name_hint, rooms(number)", { count: "exact" })
    .eq("status", "paga").not("room_id", "is", null).gte("paid_at", since)
    .order("paid_at", { ascending: false }).order("id", { ascending: true }).limit(MAX_BILLS);
  if (error || !Array.isArray(data) || typeof count !== "number") throw new Error("SOURCE_UNAVAILABLE");
  const rows = data as unknown as BillRow[];
  const bills: ConferenceBill[] = [];
  for (const part of chunks(rows)) {
    const { minibar, poolbar } = await readItemRows(client, part.map(row => row.id));
    for (const row of part) {
      const totals = computeBillTotals(row.id, minibar, poolbar, row.service_charge_waived === true);
      // Conta só com taxa de rolha (serviço): sem mercadoria, nunca terá nota de consumo.
      const lines = [
        ...minibar.filter(item => item.bill_id === row.id).map(item => ({ category: "minibar" as const, productId: item.minibar_item_id,
          totalCents: Math.round(item.quantity * item.price_snapshot * 100) })),
        ...poolbar.filter(item => item.bar_comandas.bill_id === row.id).map(item => ({ category: "pool_bar" as const, productId: item.poolbar_item_id,
          totalCents: Math.round(item.quantity * item.price_snapshot * 100) })),
      ];
      const serviceOnly = !!links && onlyServiceChargeLines(lines, links);
      bills.push({ ...(serviceOnly ? { serviceOnly: true } : {}), accountId: row.id.toLowerCase(), reservationExternalId: row.stays_reservation_id || null,
        suiteLabel: row.rooms?.number ? `Suíte ${row.rooms.number}` : null, guestName: row.guest_name_hint?.trim() || null,
        totalCents: Math.round(totals.grandTotal * 100), paidAt: row.paid_at });
    }
  }
  return { bills, incomplete: count !== rows.length };
}

export async function readConsumptionConference(now: Date = new Date()): Promise<ConsumptionConferenceRead> {
  const days = CONFERENCE_DAYS;
  try {
    if (!process.env.SUPABASE_URL || !process.env.SUPABASE_SERVICE_ROLE_KEY) throw new Error("FISCAL_UNAVAILABLE");
    const db = createClient(process.env.SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY,
      { db: { schema: "gestao" }, auth: { autoRefreshToken: false, persistSession: false } });
    const { data: property, error: propertyError } = await db.from("properties").select("id").eq("name", "Vila Corada").single();
    if (propertyError || !property) throw new Error("FISCAL_UNAVAILABLE");
    const since = new Date(now.getTime() - days * 24 * 60 * 60 * 1000).toISOString();
    // Vínculos aprovados (melhor esforço): só servem para reconhecer conta só com taxa de rolha.
    const productMap = await listProductMap();
    const links = productMap.available ? new Map(productMap.entries.map(entry => [productMapKey(entry.category, entry.productId), entry])) : null;
    const [paid, notesRead] = await Promise.all([
      readPaidBills(since, links),
      db.from("nfce_documents").select("account_id,status,number,reservation_external_id,reservation_reference,amount_cents,service_fee_cents,service_fee_mode,issued_at,created_at", { count: "exact" })
        .eq("property_id", property.id).eq("environment", "production").in("status", ["issued", "submitting", "unknown"])
        .order("created_at", { ascending: false }).limit(MAX_NOTES),
    ]);
    if (notesRead.error || !notesRead.data || typeof notesRead.count !== "number") throw new Error("FISCAL_UNAVAILABLE");
    const notes: ConferenceNote[] = (notesRead.data as unknown as NoteRow[]).map(row => ({ accountId: row.account_id.toLowerCase(),
      status: row.status as ConferenceNote["status"], number: Number(row.number), reservationExternalId: row.reservation_external_id,
      reservationReference: row.reservation_reference, amountCents: Number(row.amount_cents), serviceFeeCents: Number(row.service_fee_cents),
      serviceFeeMode: row.service_fee_mode, issuedAt: row.issued_at, createdAt: row.created_at }));

    // Cobranças ativas: as do aplicativo pela conta (contas pagas e contas com nota), as lançadas à mão pela própria cobrança.
    const accountKeys = [...new Set([...paid.bills.map(bill => bill.accountId), ...notes.map(note => note.accountId)])];
    const manualIds = [...new Set(notes.map(note => note.accountId))].filter(id => UUID.test(id));
    const select = "id,source,source_key,reservation_external_id,reservation_reference,listing_name,amount_cents,distributed_cents";
    const base = () => db.from("stay_charges").select(select, { count: "exact" }).eq("property_id", property.id).eq("status", "active").eq("kind", "consumption");
    const pages = await Promise.all([
      ...chunks(accountKeys).map(part => base().eq("source", "consumption_api").in("source_key", part.map(id => `consumption-account:${id}`))),
      ...chunks(manualIds).map(part => base().eq("source", "manual").in("id", part)),
    ]);
    const charges = new Map<string, ConferenceCharge>();
    for (const page of pages) {
      if (page.error || !page.data || page.count !== page.data.length) throw new Error("FISCAL_UNAVAILABLE");
      for (const row of page.data as unknown as ChargeRow[]) {
        const imported = row.source === "consumption_api";
        const key = (imported ? row.source_key.slice("consumption-account:".length) : row.id).toLowerCase();
        charges.set(key, { key, source: imported ? "consumption_api" : "manual", reservationExternalId: row.reservation_external_id,
          reservationReference: row.reservation_reference, listingName: row.listing_name ?? null,
          amountCents: Number(row.amount_cents), distributedCents: Number(row.distributed_cents) });
      }
    }

    // Código da reserva e nome do hóspede (melhor esforço: sem eles a linha sai só com o que se sabe).
    const reservations = [...new Set([...paid.bills.flatMap(bill => bill.reservationExternalId ? [bill.reservationExternalId] : []),
      ...notes.map(note => note.reservationExternalId), ...[...charges.values()].map(charge => charge.reservationExternalId)])];
    const references = new Map<string, string>();
    const guestNames = new Map<string, string>();
    try {
      const receivables = await Promise.all(chunks(reservations).map(part => db.from("reservation_receivables")
        .select("reservation_external_id,reservation_reference,guest_name").eq("property_id", property.id).in("reservation_external_id", part).limit(5000)));
      for (const page of receivables) {
        if (page.error || !page.data) continue;
        for (const row of page.data as { reservation_external_id: string; reservation_reference: string | null; guest_name: string | null }[]) {
          if (row.reservation_reference && !references.has(row.reservation_external_id)) references.set(row.reservation_external_id, row.reservation_reference);
          if (row.guest_name?.trim() && !guestNames.has(row.reservation_external_id)) guestNames.set(row.reservation_external_id, row.guest_name.trim());
        }
      }
    } catch { /* a conferência não depende disto */ }

    const conference = buildConsumptionConference({ bills: paid.bills, charges, notes, productionActive: nfceProductionActive(),
      startDate: nfceStartDate(), references, guestNames });
    return { available: true, conference, days, incomplete: paid.incomplete || notesRead.count !== notesRead.data.length };
  } catch {
    return { available: false, days };
  }
}

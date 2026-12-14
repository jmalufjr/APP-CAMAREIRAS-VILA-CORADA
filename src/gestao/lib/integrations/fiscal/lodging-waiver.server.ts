import "server-only";
import { createClient } from "@supabase/supabase-js";
import { InvoiceNoAmountError, invoiceSource } from "./invoice.server";
import type { InvoiceState } from "./invoice";
import {
  cleanLodgingWaiverNote, lodgingWaiverEligibility, type LodgingWaiverErrorCode, type LodgingWaiverView,
} from "./lodging-waiver";

/**
 * Cortesia 100% sem nota de hospedagem: leitura e as duas escritas (marcar e desfazer). As escritas passam pelas
 * funções do banco (gestao.lodging_waiver_set / lodging_waiver_remove, 11-gestao-cortesia-hospedagem.sql), que
 * conferem de novo, na mesma transação, a nota viva e a marcação repetida. O valor (exatamente R$ 0,00) é conferido
 * aqui, recalculado agora com a mesma regra da nota (invoiceSource), nunca o que a tela mandou.
 * Leitura que falha nunca vira "não tem cortesia escondendo nota": devolve available=false e as telas seguem como antes.
 */

const PROPERTY_NAME = "Vila Corada";
const REFERENCE = /^[A-Za-z0-9_-]{1,80}$/;
const CHUNK = 150;
const TABLE = "reservation_invoice_waivers";
const COLUMNS = "reservation_external_id,reason,note,created_by,created_at";

export class LodgingWaiverError extends Error {
  constructor(readonly code: LodgingWaiverErrorCode) { super(code); this.name = "LodgingWaiverError"; }
}

async function context() {
  if (!process.env.SUPABASE_URL || !process.env.SUPABASE_SERVICE_ROLE_KEY) throw new LodgingWaiverError("WAIVER_UNAVAILABLE");
  const db = createClient(process.env.SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY,
    { db: { schema: "gestao" }, auth: { persistSession: false, autoRefreshToken: false } });
  const { data, error } = await db.from("properties").select("id").eq("name", PROPERTY_NAME).single();
  if (error || !data) throw new LodgingWaiverError("WAIVER_UNAVAILABLE");
  return { db, property: data.id as string };
}

type Row = { reservation_external_id: string; reason: string; note: string | null; created_by: string; created_at: string };
const view = (row: Row): LodgingWaiverView => ({ reason: "courtesy", note: row.note ?? null, createdBy: row.created_by, createdAt: row.created_at });

/** Tabela ou função ainda não criada (o 11 não foi aplicado neste banco). */
function notInstalled(error: { code?: string; message?: string } | null | undefined): boolean {
  return !!error && (error.code === "42P01" || error.code === "42883" || error.code === "PGRST202" || error.code === "PGRST205");
}

export type LodgingWaiverStore = { available: boolean; waivers: Map<string, LodgingWaiverView> };

/** As marcações ATIVAS das reservas pedidas (por id externo). Falha de leitura: available=false, mapa vazio. */
export async function listLodgingWaivers(externalIds: readonly string[]): Promise<LodgingWaiverStore> {
  const ids = [...new Set(externalIds.filter(id => typeof id === "string" && id.length > 0 && id.length <= 120))];
  const waivers = new Map<string, LodgingWaiverView>();
  if (!ids.length) return { available: true, waivers };
  try {
    const { db, property } = await context();
    for (let start = 0; start < ids.length; start += CHUNK) {
      const { data, error } = await db.from(TABLE).select(COLUMNS).eq("property_id", property)
        .in("reservation_external_id", ids.slice(start, start + CHUNK)).is("removed_at", null);
      if (error || !Array.isArray(data)) return { available: false, waivers: new Map() };
      for (const row of data as Row[]) if (row.reason === "courtesy") waivers.set(row.reservation_external_id, view(row));
    }
    return { available: true, waivers };
  } catch {
    return { available: false, waivers: new Map() };
  }
}

/** A marcação ativa de uma reserva; undefined = não foi possível ler (a tela segue como antes). */
export async function getLodgingWaiver(externalId: string): Promise<LodgingWaiverView | null | undefined> {
  const store = await listLodgingWaivers([externalId]);
  return store.available ? store.waivers.get(externalId) ?? null : undefined;
}

/**
 * Marca a reserva como cortesia 100% (sem nota de hospedagem). Só com a nota de hospedagem valendo exatamente
 * R$ 0,00 agora e sem nota viva. Lança LodgingWaiverError com o código da recusa.
 */
export async function markLodgingWaiver(reference: string, actor: string, rawNote: unknown): Promise<LodgingWaiverView> {
  if (typeof reference !== "string" || !REFERENCE.test(reference)) throw new LodgingWaiverError("RESERVATION_NOT_FOUND");
  const note = cleanLodgingWaiverNote(rawNote);
  if (note === undefined) throw new LodgingWaiverError("WAIVER_NOTE_INVALID");
  let externalId: string;
  let amountCents: number | null;
  try {
    const source = await invoiceSource(reference);
    externalId = source.reservation.externalId;
    amountCents = source.amountCents;
  } catch (error) {
    if (error instanceof InvoiceNoAmountError) {
      // Sem valor para a nota (zero ou negativo): a recusa traz o valor calculado e a reserva.
      amountCents = error.amountCents;
      externalId = error.reservationExternalId;
    } else {
      const code = error instanceof Error ? error.message : "";
      if (code === "RESERVATION_NOT_FOUND" || code === "INVOICE_NOT_APPLICABLE") throw new LodgingWaiverError(code);
      throw new LodgingWaiverError("WAIVER_AMOUNT_UNKNOWN");
    }
  }
  const { db, property } = await context();
  const [invoice, active] = await Promise.all([
    db.from("reservation_invoices").select("status").eq("property_id", property).eq("reservation_external_id", externalId).maybeSingle(),
    db.from(TABLE).select("id").eq("property_id", property).eq("reservation_external_id", externalId).is("removed_at", null).limit(1),
  ]);
  if (notInstalled(active.error)) throw new LodgingWaiverError("WAIVER_NOT_INSTALLED");
  if (invoice.error || active.error) throw new LodgingWaiverError("WAIVER_UNAVAILABLE");
  const status = (invoice.data as { status?: InvoiceState } | null)?.status ?? null;
  const eligible = lodgingWaiverEligibility({ amountCents, invoiceStatus: status, waived: Array.isArray(active.data) && active.data.length > 0 });
  if (!eligible.ok) throw new LodgingWaiverError(eligible.code);
  const { error } = await db.rpc("lodging_waiver_set", { p_property: property, p_external: externalId, p_reference: reference, p_note: note, p_actor: actor.slice(0, 120) });
  if (error) throw new LodgingWaiverError(databaseCode(error));
  return { reason: "courtesy", note, createdBy: actor.slice(0, 120), createdAt: new Date().toISOString() };
}

/** Desfaz a marcação ativa da reserva. A linha fica no histórico (removed_at/removed_by). */
export async function removeLodgingWaiver(reference: string, actor: string): Promise<void> {
  if (typeof reference !== "string" || !REFERENCE.test(reference)) throw new LodgingWaiverError("RESERVATION_NOT_FOUND");
  const { db, property } = await context();
  const { error } = await db.rpc("lodging_waiver_remove", { p_property: property, p_reference: reference, p_actor: actor.slice(0, 120) });
  if (error) throw new LodgingWaiverError(databaseCode(error));
}

/** Código da recusa a partir do erro do banco (as funções levantam LODGING_WAIVER_*). */
function databaseCode(error: { code?: string; message?: string }): LodgingWaiverErrorCode {
  if (notInstalled(error)) return "WAIVER_NOT_INSTALLED";
  const message = error.message ?? "";
  if (message.includes("LODGING_WAIVER_LIVE_INVOICE")) return "WAIVER_LIVE_INVOICE";
  if (message.includes("LODGING_WAIVER_EXISTS") || error.code === "23505") return "WAIVER_EXISTS";
  if (message.includes("LODGING_WAIVER_NOT_FOUND")) return "WAIVER_NOT_FOUND";
  return "WAIVER_UNAVAILABLE";
}


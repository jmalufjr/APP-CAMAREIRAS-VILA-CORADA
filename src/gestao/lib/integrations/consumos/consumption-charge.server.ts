import "server-only";
import { createClient } from "@supabase/supabase-js";
import { getStaysHospitalitySnapshot } from "@/gestao/lib/integrations/stays/stays-hospitality.server";
import { getConsumptionAccount, listConsumptionRooms } from "./consumos-client.server";

export type ImportedConsumptionCharge = { accountId: string; reservationExternalId: string; reservationReference: string;
  amountCents: number; sourceAmountCents: number; distributedCents: number; sourceVersion: number; status: string;
  /**
   * Itens (ou valor) corrigidos à mão na reserva. A nota de consumo só sai com os itens corrigidos quando eles são
   * produtos de verdade e a soma fecha (regra de consumption-note-routing.ts); senão o consumo fica pendente.
   */
  locallyAdjusted: boolean;
  /** Itens corrigidos à mão (gestao.stay_charges.local_items), como estão gravados; null = sem correção de itens. */
  localItems?: unknown[] | null;
  /** Itens como vieram do aplicativo (gestao.stay_charges.source_items), quando gravados. */
  sourceItems?: unknown[] | null };

/** Consumo lançado à mão na reserva (gestao.stay_charges, source "manual"): não tem conta no aplicativo. */
export type ManualConsumptionCharge = { chargeId: string; reservationExternalId: string; reservationReference: string; listingName: string;
  description: string; amountCents: number; status: string; revision: number;
  /** Produtos do lançamento, quando gravados na cobrança; hoje o banco não grava (null). */
  localItems: unknown[] | null };

function gestaoClient() {
  if (!process.env.SUPABASE_URL || !process.env.SUPABASE_SERVICE_ROLE_KEY) throw new Error("FINANCE_UNAVAILABLE");
  return createClient(process.env.SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY,
    { db: { schema: "gestao" }, auth: { autoRefreshToken: false, persistSession: false } });
}

/** Lê UM consumo lançado à mão pelo id da cobrança. charge null = não existe (ou não é consumo lançado à mão). */
export async function getManualConsumptionCharge(chargeId: string): Promise<{ state: "connected"; charge: ManualConsumptionCharge | null } | { state: "unavailable" }> {
  try {
    const client = gestaoClient();
    const { data: property, error: propertyError } = await client.from("properties").select("id").eq("name", "Vila Corada").single();
    if (propertyError || !property) throw new Error("FINANCE_UNAVAILABLE");
    const { data, error } = await client.from("stay_charges")
      .select("id,reservation_external_id,reservation_reference,listing_name,description,amount_cents,status,revision,local_items")
      .eq("property_id", property.id).eq("source", "manual").eq("kind", "consumption").eq("id", chargeId).maybeSingle();
    if (error) throw new Error("FINANCE_UNAVAILABLE");
    if (!data) return { state: "connected", charge: null };
    return { state: "connected", charge: { chargeId: String(data.id).toLowerCase(), reservationExternalId: data.reservation_external_id,
      reservationReference: data.reservation_reference, listingName: data.listing_name, description: data.description,
      amountCents: Number(data.amount_cents), status: data.status, revision: Number(data.revision),
      localItems: Array.isArray(data.local_items) ? data.local_items : null } };
  } catch { return { state: "unavailable" }; }
}

export async function listImportedConsumptionCharges(accountIds: readonly string[]) {
  if (!accountIds.length) return { state: "connected" as const, charges: [] as ImportedConsumptionCharge[] };
  try {
    if (!process.env.SUPABASE_URL || !process.env.SUPABASE_SERVICE_ROLE_KEY) throw new Error("FINANCE_UNAVAILABLE");
    const client = createClient(process.env.SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY,
      { db: { schema: "gestao" }, auth: { autoRefreshToken: false, persistSession: false } });
    const { data: property, error: propertyError } = await client.from("properties").select("id").eq("name", "Vila Corada").single();
    if (propertyError || !property) throw new Error("FINANCE_UNAVAILABLE");
    const keys = accountIds.map(id => `consumption-account:${id}`);
    const { data, error, count } = await client.from("stay_charges")
      .select("source_key,reservation_external_id,reservation_reference,amount_cents,source_amount_cents,distributed_cents,source_version,status,local_items,source_items", { count: "exact" })
      .eq("property_id", property.id).eq("source", "consumption_api").in("source_key", keys);
    if (error || count !== data?.length) throw new Error("FINANCE_UNAVAILABLE");
    return { state: "connected" as const, charges: data.map(row => ({ accountId: row.source_key.slice("consumption-account:".length),
      reservationExternalId: row.reservation_external_id, reservationReference: row.reservation_reference,
      amountCents: Number(row.amount_cents), sourceAmountCents: Number(row.source_amount_cents ?? row.amount_cents), distributedCents: Number(row.distributed_cents),
      sourceVersion: Number(row.source_version), status: row.status,
      locallyAdjusted: (row.local_items !== null && row.local_items !== undefined)
        || (row.source_amount_cents !== null && row.source_amount_cents !== undefined && Number(row.source_amount_cents) !== Number(row.amount_cents)),
      localItems: Array.isArray(row.local_items) ? row.local_items as unknown[] : null,
      sourceItems: Array.isArray(row.source_items) ? row.source_items as unknown[] : null })) };
  } catch { return { state: "unavailable" as const, charges: [] as ImportedConsumptionCharge[] }; }
}

/** Existing manual consumption or an equal-valued extra may already represent the account. */
export async function listPotentialConsumptionDuplicates(reservationIds: readonly string[]) {
  if (!reservationIds.length) return { state: "connected" as const,
    manualReservationIds: new Set<string>(), extraAmountKeys: new Set<string>() };
  try {
    if (!process.env.SUPABASE_URL || !process.env.SUPABASE_SERVICE_ROLE_KEY) throw new Error("FINANCE_UNAVAILABLE");
    const client = createClient(process.env.SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY,
      { db: { schema: "gestao" }, auth: { autoRefreshToken: false, persistSession: false } });
    const { data: property, error: propertyError } = await client.from("properties").select("id")
      .eq("name", "Vila Corada").single();
    if (propertyError || !property) throw new Error("FINANCE_UNAVAILABLE");
    const { data, error, count } = await client.from("stay_charges")
      .select("reservation_external_id,kind,amount_cents", { count: "exact" }).eq("property_id", property.id)
      .in("kind", ["consumption", "extra"]).eq("status", "active").neq("source", "consumption_api")
      .in("reservation_external_id", [...new Set(reservationIds)]);
    if (error || count !== data?.length) throw new Error("FINANCE_UNAVAILABLE");
    return { state: "connected" as const,
      manualReservationIds: new Set(data.filter(item => item.kind === "consumption")
        .map(item => String(item.reservation_external_id))),
      extraAmountKeys: new Set(data.filter(item => item.kind === "extra")
        .map(item => `${item.reservation_external_id}:${item.amount_cents}`)) };
  } catch { return { state: "unavailable" as const,
    manualReservationIds: new Set<string>(), extraAmountKeys: new Set<string>() }; }
}

/** Import is an explicit local billing action, never an external payment or Stays write. */
export async function importConsumptionAccountCharge(reference: string, accountId: string,
  expectedVersion: number, expectedTotalCents: number, actor: string, reviewReason: string) {
  if (process.env.CONSUMOS_CHARGE_IMPORT_ENABLED !== "true")
    throw new Error("CONSUMPTION_IMPORT_DISABLED");
  const [source, account, rooms] = await Promise.all([
    getStaysHospitalitySnapshot(), getConsumptionAccount(accountId), listConsumptionRooms(),
  ]);
  if (source.state !== "connected" || !source.complete || !account || !rooms) throw new Error("CONSUMPTION_SOURCE_UNAVAILABLE");
  if (account.version !== expectedVersion || account.totals.total_cents !== expectedTotalCents)
    throw new Error("CONSUMPTION_SOURCE_CHANGED");
  const reservation = source.reservations.find(item => item.reference === reference);
  if (!reservation || !["reserved", "booked", "contract"].includes(reservation.status)
    || reservation.currency !== "BRL") throw new Error("CONSUMPTION_RESERVATION_UNAVAILABLE");
  const listing = source.listings.find(item => item.externalId === reservation.listingId);
  const room = rooms.find(item => item.id === account.room_id);
  if (!listing || !room?.stays_listing_id || room.number !== account.room_number
    || room.stays_listing_id !== reservation.listingId) throw new Error("CONSUMPTION_LINK_UNVERIFIED");
  if (reviewReason.trim().length < 10 || reviewReason.trim().length > 300) throw new Error("CONSUMPTION_REVIEW_REQUIRED");
  if (account.status === "open" || account.totals.total_cents < 1) throw new Error("CONSUMPTION_ACCOUNT_NOT_CLOSED");
  if (!process.env.SUPABASE_URL || !process.env.SUPABASE_SERVICE_ROLE_KEY) throw new Error("FINANCE_UNAVAILABLE");
  const client = createClient(process.env.SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY,
    { db: { schema: "gestao" }, auth: { autoRefreshToken: false, persistSession: false } });
  const { data: property, error: propertyError } = await client.from("properties").select("id").eq("name", "Vila Corada").single();
  if (propertyError || !property) throw new Error("FINANCE_UNAVAILABLE");
  const { data, error } = await client.rpc("import_consumption_account_charge", {
    target_property: property.id, actor_name: actor,
    snapshot: {
      account_id: account.account_id, reservation_external_id: reservation.externalId,
      reservation_reference: reservation.reference, listing_name: listing.internalName,
      source_version: account.version, source_observed_at: account.updated_at,
      amount_cents: account.totals.total_cents, competence_date: reservation.checkOutDate,
      items: account.items.map(item => ({ id: item.id, category: item.category, description: item.description,
        quantity: item.quantity, totalCents: item.total_cents, serviceChargeCents: item.service_charge_cents })),
      source_reservation_external_id: account.reservation.stays_id, review_reason: reviewReason.trim(),
    },
  });
  if (error || !data) throw new Error("CONSUMPTION_IMPORT_FAILED");
  return data as string;
}

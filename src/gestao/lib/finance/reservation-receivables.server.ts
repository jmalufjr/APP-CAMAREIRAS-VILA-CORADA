import "server-only";
import { requireIndependentFinance } from "./independent-finance.server";

import { randomUUID } from "node:crypto";
import { createClient } from "@supabase/supabase-js";
import {
  financialAmounts,
  staysReceivableRow,
  type ReceivableCreateInput,
  type ReceivableEditInput,
  type ReceivableHistory,
  type ReservationReceivable,
} from "./reservation-receivables";
import type { StaysReceivable } from "../integrations/stays/stays-receivables";

const PROPERTY_NAME = "Vila Corada";
type Client = NonNullable<ReturnType<typeof getClient>>;

type ReceivableRow = {
  id: string; transaction_code: string | null; legacy_transaction_id: string | null;
  reservation_external_id: string; reservation_reference: string; listing_external_id: string; listing_name: string; guest_name: string | null;
  channel: ReservationReceivable["channel"]; nature: ReservationReceivable["nature"];
  payment_method?: ReservationReceivable["paymentMethod"];
  gross_cents: number | string; commission_cents: number | string | null; deduction_cents: number | string; adjustment_cents: number | string;
  net_expected_cents: number | string | null;
  competence_date: string; expected_payment_date_imported: string | null; expected_payment_date: string | null; expected_payment_window_end: string | null;
  expected_payment_source: ReservationReceivable["expectedPaymentSource"]; platform_event_date: string | null; platform_status: ReservationReceivable["platformStatus"];
  source: ReservationReceivable["source"]; source_key: string; source_external_id: string | null; source_status: string | null;
  commission_source: ReservationReceivable["commissionSource"]; data_quality: ReservationReceivable["dataQuality"];
  status: ReservationReceivable["status"];
  created_at: string; updated_at: string;
};

type HistoryRow = { id: string; entity_type: ReceivableHistory["entityType"]; entity_id: string; action: ReceivableHistory["action"]; actor: string | null; reason: string | null; occurred_at: string };

export type ReceivableFilters = {
  channel?: string; reservation?: string; listing?: string; competenceFrom?: string; competenceTo?: string;
  expectedFrom?: string; expectedTo?: string; status?: string;
};

export type ReceivableTotals = {
  itemCount: number; grossCents: number; commissionCents: number; deductionCents: number;
  netExpectedCents: number; platformConfirmedCents: number; commissionPendingCount: number;
};

function getClient(environment: Readonly<Record<string, string | undefined>> = process.env) {
  if (!environment.SUPABASE_URL || !environment.SUPABASE_SERVICE_ROLE_KEY) return null;
  return createClient(environment.SUPABASE_URL, environment.SUPABASE_SERVICE_ROLE_KEY, { db: { schema: "gestao" }, auth: { autoRefreshToken: false, persistSession: false } });
}

async function propertyId(client: Client) {
  const { data, error } = await client.from("properties").select("id").eq("name", PROPERTY_NAME).maybeSingle();
  if (error || !data?.id) throw new Error("SUPABASE_PROPERTY_UNAVAILABLE");
  return data.id as string;
}

function number(value: number | string) { return Number(value); }
function nullableNumber(value: number | string | null) { return value === null ? null : Number(value); }

function mapReceivable(row: ReceivableRow): ReservationReceivable {
  return {
    id: row.id, transactionCode: row.transaction_code, legacyTransactionId: row.legacy_transaction_id,
    reservationExternalId: row.reservation_external_id, reservationReference: row.reservation_reference,
    listingExternalId: row.listing_external_id, listingName: row.listing_name, guestName: row.guest_name,
    channel: row.channel, paymentMethod: row.payment_method ?? null, nature: row.nature, grossCents: number(row.gross_cents), commissionCents: nullableNumber(row.commission_cents),
    deductionCents: number(row.deduction_cents), adjustmentCents: number(row.adjustment_cents), netExpectedCents: nullableNumber(row.net_expected_cents),
    platformConfirmedCents: ["cancelled", "reversed"].includes(row.status) ? 0 : row.platform_status === "confirmed" ? number(row.gross_cents) : 0, openCents: row.platform_status === "confirmed" ? 0 : number(row.gross_cents),
    competenceDate: row.competence_date, expectedPaymentDateImported: row.expected_payment_date_imported,
    expectedPaymentDate: row.expected_payment_date, expectedPaymentWindowEnd: row.expected_payment_window_end,
    expectedPaymentSource: row.expected_payment_source, platformEventDate: row.platform_event_date, platformStatus: row.platform_status,
    source: row.source, sourceKey: row.source_key, sourceExternalId: row.source_external_id, sourceStatus: row.source_status,
    commissionSource: row.commission_source, dataQuality: row.data_quality, status: row.status,
    createdAt: row.created_at, updatedAt: row.updated_at,
  };
}

function applyFilters<T>(query: T, filters: ReceivableFilters) {
  let scoped = query as T & {
    eq(column: string, value: string): typeof scoped;
    ilike(column: string, value: string): typeof scoped;
    gte(column: string, value: string): typeof scoped;
    lte(column: string, value: string): typeof scoped;
  };
  if (filters.channel) scoped = scoped.eq("channel", filters.channel);
  if (filters.reservation) scoped = scoped.ilike("reservation_reference", `%${filters.reservation}%`);
  if (filters.listing) scoped = scoped.eq("listing_external_id", filters.listing);
  if (filters.competenceFrom) scoped = scoped.gte("competence_date", filters.competenceFrom);
  if (filters.competenceTo) scoped = scoped.lte("competence_date", filters.competenceTo);
  if (filters.expectedFrom) scoped = scoped.gte("expected_payment_date", filters.expectedFrom);
  if (filters.expectedTo) scoped = scoped.lte("expected_payment_date", filters.expectedTo);
  if (filters.status) scoped = scoped.eq("status", filters.status);
  return scoped;
}

export async function listReservationReceivables(input: { reservationExternalId?: string; page?: number; pageSize?: number; filters?: ReceivableFilters } = {}) {
  const client = getClient();
  if (!client) return { state: "unavailable" as const, reason: "SUPABASE_NOT_CONFIGURED" };
  try {
    const scopedPropertyId = await propertyId(client);
    const page = Math.max(1, input.page ?? 1);
    const pageSize = Math.min(100, Math.max(1, input.pageSize ?? 50));
    let query = client.from("reservation_receivables").select("*", { count: "exact" }).eq("property_id", scopedPropertyId);
    if (input.reservationExternalId) query = query.eq("reservation_external_id", input.reservationExternalId);
    query = applyFilters(query, input.filters ?? {});
    const { data, error, count } = await query.order("created_at", { ascending: false }).order("id", { ascending: false }).range((page - 1) * pageSize, page * pageSize - 1);
    if (error) throw error;
    return { state: "connected" as const, receivables: (data as ReceivableRow[]).map(mapReceivable), count: count ?? 0, page, pageSize };
  } catch (error) {
    console.error("RESERVATION_RECEIVABLES_LIST_FAILED", error instanceof Error ? error.message : "UNKNOWN");
    return { state: "unavailable" as const, reason: "SUPABASE_RECEIVABLES_UNAVAILABLE" };
  }
}

export async function receivableTotals(filters: ReceivableFilters = {}): Promise<{ state: "connected"; totals: ReceivableTotals } | { state: "unavailable" }> {
  const client = getClient();
  if (!client) return { state: "unavailable" };
  try {
    const scopedPropertyId = await propertyId(client);
    const { data, error } = await client.rpc("independent_revenue_totals", {
      target_property_id: scopedPropertyId, filter_channel: filters.channel || null,
      filter_reservation: filters.reservation || null, filter_listing: filters.listing || null,
      filter_competence_from: filters.competenceFrom || null, filter_competence_to: filters.competenceTo || null,
      filter_expected_from: filters.expectedFrom || null, filter_expected_to: filters.expectedTo || null, filter_status: filters.status || null,
    });
    if (error || !data?.[0]) throw error ?? new Error("TOTALS_UNAVAILABLE");
    const row = data[0];
    const totals: ReceivableTotals = { itemCount: Number(row.item_count), grossCents: Number(row.gross_cents), commissionCents: Number(row.commission_cents), deductionCents: Number(row.deduction_cents), netExpectedCents: Number(row.net_expected_cents), platformConfirmedCents: Number(row.platform_confirmed_cents), commissionPendingCount: Number(row.commission_pending_count) };
    return { state: "connected", totals };
  } catch { return { state: "unavailable" }; }
}

export async function listReceivableFilterOptions() {
  const client = getClient();
  if (!client) return { listings: [], channels: [] };
  try {
    const scopedPropertyId = await propertyId(client);
    const { data, error } = await client.from("reservation_receivables").select("listing_external_id,listing_name,channel").eq("property_id", scopedPropertyId).limit(1000);
    if (error) throw error;
    const rows = data as Array<{ listing_external_id: string; listing_name: string; channel: string }>;
    return {
      listings: [...new Map(rows.map((row) => [row.listing_external_id, { id: row.listing_external_id, name: row.listing_name }])).values()].sort((a, b) => a.name.localeCompare(b.name, "pt-BR", { numeric: true })),
      channels: [...new Set(rows.map((row) => row.channel))].sort(),
    };
  } catch { return { listings: [], channels: [] }; }
}

export async function listReceivableHistory(entityIds: readonly string[]): Promise<readonly ReceivableHistory[]> {
  const client = getClient();
  if (!client || !entityIds.length) return [];
  try {
    const scopedPropertyId = await propertyId(client);
    const { data, error } = await client.from("financial_event_history").select("id,entity_type,entity_id,action,actor,reason,occurred_at")
      .eq("property_id", scopedPropertyId).in("entity_id", [...new Set(entityIds)]).order("occurred_at", { ascending: false }).limit(100);
    if (error) throw error;
    return (data as HistoryRow[]).map((row) => ({ id: row.id, entityType: row.entity_type, entityId: row.entity_id, action: row.action, actor: row.actor, reason: row.reason, occurredAt: row.occurred_at }));
  } catch { return []; }
}

export async function createManualReservationReceivable(identity: {
  reservationExternalId: string; reservationReference: string; listingExternalId: string;
  listingName: string; guestName: string | null;
}, input: ReceivableCreateInput, actor: string) {
  const client = getClient();
  if (!client) throw new Error("SUPABASE_NOT_CONFIGURED");
  await requireIndependentFinance(client);
  const scopedPropertyId = await propertyId(client);
  const totals = financialAmounts(input);
  const { data, error } = await client.from("reservation_receivables").insert({
    property_id: scopedPropertyId, reservation_external_id: identity.reservationExternalId,
    reservation_reference: identity.reservationReference, listing_external_id: identity.listingExternalId,
    listing_name: identity.listingName, guest_name: identity.guestName, channel: input.channel,
    ...(input.paymentMethod !== undefined ? { payment_method: input.paymentMethod } : {}),
    nature: ["direct", "site"].includes(input.channel) ? "direct_charge" : "ota_charge",
    gross_cents: input.grossCents, commission_cents: input.commissionCents, deduction_cents: input.deductionCents,
    adjustment_cents: input.adjustmentCents, net_expected_cents: totals.netExpectedCents,
    competence_date: input.competenceDate, expected_payment_date: input.expectedPaymentDate,
    expected_payment_window_end: input.expectedPaymentWindowEnd, expected_payment_source: "manual",
    platform_event_date: input.platformEventDate, platform_status: input.platformStatus,
    source: "manual", source_key: `manual:${randomUUID()}`, commission_source: input.commissionCents === null ? "unavailable" : ["direct", "site"].includes(input.channel) ? "not_applicable" : "manual",
    data_quality: input.commissionCents === null ? "commission_pending" : input.expectedPaymentDate === null ? "date_pending" : "complete",
    status: input.status, last_modified_by: actor, last_modified_reason: input.reason,
  }).select("id").single();
  if (error && ["42703", "PGRST204"].includes(error.code)) throw new Error("PAYMENT_METHOD_MIGRATION_REQUIRED");
  if (error || !data) throw new Error(error?.code ?? "SUPABASE_RECEIVABLE_WRITE_FAILED");
  const result = await listReservationReceivables({ reservationExternalId: identity.reservationExternalId, pageSize: 100 });
  const receivable = result.state === "connected" ? result.receivables.find((item) => item.id === data.id) : null;
  if (!receivable) throw new Error("SUPABASE_RECEIVABLE_WRITE_FAILED");
  return receivable;
}

export async function updateReservationReceivable(id: string, input: ReceivableEditInput, actor: string) {
  const client = getClient();
  if (!client) throw new Error("SUPABASE_NOT_CONFIGURED");
  await requireIndependentFinance(client);
  const scopedPropertyId = await propertyId(client);
  const totals = financialAmounts(input);
  const { data, error } = await client.from("reservation_receivables").update({
    ...(input.paymentMethod !== undefined ? { payment_method: input.paymentMethod } : {}),
    gross_cents: input.grossCents, commission_cents: input.commissionCents, deduction_cents: input.deductionCents,
    adjustment_cents: input.adjustmentCents, net_expected_cents: totals.netExpectedCents,
    competence_date: input.competenceDate, expected_payment_date: input.expectedPaymentDate,
    expected_payment_window_end: input.expectedPaymentWindowEnd, expected_payment_source: "manual",
    platform_event_date: input.platformEventDate, platform_status: input.platformStatus, status: input.status,
    commission_source: input.commissionCents === null ? "unavailable" : "manual",
    data_quality: input.commissionCents === null ? "commission_pending" : input.expectedPaymentDate === null ? "date_pending" : "complete",
    last_modified_by: actor, last_modified_reason: input.reason, updated_at: new Date().toISOString(),
  }).eq("property_id", scopedPropertyId).eq("id", id).select("id,reservation_external_id").maybeSingle();
  if (error && ["42703", "PGRST204"].includes(error.code)) throw new Error("PAYMENT_METHOD_MIGRATION_REQUIRED");
  if (error || !data) throw new Error(error?.code ?? "RECEIVABLE_NOT_FOUND");
  const result = await listReservationReceivables({ reservationExternalId: data.reservation_external_id, pageSize: 100 });
  const receivable = result.state === "connected" ? result.receivables.find((item) => item.id === id) : null;
  if (!receivable) throw new Error("RECEIVABLE_NOT_FOUND");
  return receivable;
}

export async function synchronizeCanonicalStaysReceivables(items: readonly StaysReceivable[]) {
  const client = getClient();
  if (!client || !items.length) return;
  try {
    await requireIndependentFinance(client);
    const scopedPropertyId = await propertyId(client);
    const rows = items.map((item) => ({ property_id: scopedPropertyId, ...staysReceivableRow(item) }));
    const { error: insertError } = await client.from("reservation_receivables").upsert(rows, { onConflict: "property_id,source_key", ignoreDuplicates: true });
    if (insertError) {
      // A migration pode ainda não existir durante rollout; o livro legado continua íntegro.
      if (["42P01", "PGRST205"].includes(insertError.code ?? "")) return;
      throw insertError;
    }
    const { data, error } = await client.from("reservation_receivables").select("id,source_key,commission_source,expected_payment_source")
      .eq("property_id", scopedPropertyId).in("source_key", rows.map((row) => row.source_key));
    if (error) throw error;
    const current = new Map((data as Array<{ id: string; source_key: string; commission_source: string; expected_payment_source: string }>).map((row) => [row.source_key, row]));
    for (const row of rows) {
      const existing = current.get(row.source_key);
      if (!existing) continue;
      const update: Record<string, unknown> = {
        source_status: row.source_status, source_external_id: row.source_external_id,
        listing_external_id: row.listing_external_id, listing_name: row.listing_name,
        guest_name: row.guest_name, updated_at: new Date().toISOString(),
      };
      if (existing.commission_source !== "manual") Object.assign(update, {
        gross_cents: row.gross_cents, commission_cents: row.commission_cents,
        net_expected_cents: row.net_expected_cents, commission_source: row.commission_source,
        data_quality: row.data_quality,
      });
      if (existing.expected_payment_source !== "manual") Object.assign(update, {
        platform_event_date: row.platform_event_date, platform_status: row.platform_status,
      });
      if (existing.expected_payment_source !== "manual" && existing.expected_payment_source !== "extranet") Object.assign(update, {
        expected_payment_date_imported: row.expected_payment_date_imported,
        expected_payment_date: row.expected_payment_date, expected_payment_window_end: row.expected_payment_window_end,
        expected_payment_source: row.expected_payment_source,
      });
      const updated = await client.from("reservation_receivables").update(update).eq("property_id", scopedPropertyId).eq("id", existing.id);
      if (updated.error) console.error("STAYS_RECEIVABLE_SYNC_ITEM_FAILED", updated.error.code ?? "UNKNOWN");
    }
  } catch (error) {
    console.error("STAYS_RECEIVABLE_SYNC_FAILED", error instanceof Error ? error.message : "UNKNOWN");
  }
}

import "server-only";

import { createClient } from "@supabase/supabase-js";
import {
  type ManualReservationTransaction,
  type ManualTransactionInput,
  type ManualTransactionOrigin,
  type ManualTransactionStatus,
  type ReservationTransactionHistory,
} from "./manual-reservation-transactions";
import type { StaysReceivable } from "../integrations/stays/stays-receivables";
import { synchronizeCanonicalStaysReceivables } from "./reservation-receivables.server";

type TransactionRow = {
  id: string;
  transaction_code: string;
  source: "manual" | "stays";
  source_key: string;
  reservation_external_id: string;
  reservation_reference: string;
  listing_external_id: string;
  listing_name: string;
  guest_name: string | null;
  description: string;
  amount_cents: number | string;
  commission_cents: number | string | null;
  commission_source: "stays" | "manual" | "unavailable";
  origin: ManualTransactionOrigin;
  origin_detail: string | null;
  status: ManualTransactionStatus;
  payment_date: string | null;
  expected_payment_date: string | null;
  expected_payment_date_source: "policy" | "stays" | "manual" | null;
  canceled_at: string | null;
  canceled_reason: string | null;
  competence_date: string;
  created_at: string;
  updated_at: string;
};

type HistoryRow = { id: string; transaction_id: string; action: ReservationTransactionHistory["action"]; occurred_at: string };

type TransactionStore =
  | { state: "connected"; transactions: readonly ManualReservationTransaction[] }
  | { state: "unavailable"; reason: string };

export type ReservationFinancialSummary = { totalCents: number; paidCents: number; pendingCents: number; transactionCount: number };

const PROPERTY_NAME = "Vila Corada";

function getClient(environment: Readonly<Record<string, string | undefined>> = process.env) {
  if (!environment.SUPABASE_URL || !environment.SUPABASE_SERVICE_ROLE_KEY) return null;
  return createClient(environment.SUPABASE_URL, environment.SUPABASE_SERVICE_ROLE_KEY, {
    db: { schema: "gestao" },
    auth: { autoRefreshToken: false, persistSession: false },
  });
}

function mapRow(row: TransactionRow): ManualReservationTransaction {
  return {
    id: row.id, transactionCode: row.transaction_code, source: row.source, sourceKey: row.source_key, reservationExternalId: row.reservation_external_id, reservationReference: row.reservation_reference,
    listingExternalId: row.listing_external_id, listingName: row.listing_name, guestName: row.guest_name,
    description: row.description, amountCents: Number(row.amount_cents), commissionCents: row.commission_cents === null ? null : Number(row.commission_cents), commissionSource: row.commission_source, origin: row.origin,
    originDetail: row.origin_detail, status: row.status, paymentDate: row.payment_date,
    expectedPaymentDate: row.expected_payment_date, expectedPaymentDateSource: row.expected_payment_date_source,
    canceledAt: row.canceled_at, canceledReason: row.canceled_reason,
    competenceDate: row.competence_date, createdAt: row.created_at, updatedAt: row.updated_at,
  };
}

async function propertyId(client: NonNullable<ReturnType<typeof getClient>>) {
  const { data, error } = await client.from("properties").select("id").eq("name", PROPERTY_NAME).maybeSingle();
  if (error || !data?.id) throw new Error("SUPABASE_PROPERTY_UNAVAILABLE");
  return data.id as string;
}

export async function listManualReservationTransactions(reservationExternalId?: string): Promise<TransactionStore> {
  const client = getClient();
  if (!client) return { state: "unavailable", reason: "SUPABASE_NOT_CONFIGURED" };
  try {
    const scopedPropertyId = await propertyId(client);
    let query = client.from("reservation_transactions").select("*").eq("property_id", scopedPropertyId).is("deleted_at", null).order("created_at", { ascending: false });
    if (reservationExternalId) query = query.eq("reservation_external_id", reservationExternalId);
    const { data, error } = await query;
    if (error) throw error;
    return { state: "connected", transactions: (data as TransactionRow[]).map(mapRow) };
  } catch {
    return { state: "unavailable", reason: "SUPABASE_TRANSACTION_UNAVAILABLE" };
  }
}

export async function listReservationFinancialSummaries(reservationExternalIds: readonly string[]): Promise<
  { state: "connected"; summaries: ReadonlyMap<string, ReservationFinancialSummary> } | { state: "unavailable"; reason: string }
> {
  const client = getClient();
  const uniqueIds = [...new Set(reservationExternalIds)];
  if (!client) return { state: "unavailable", reason: "SUPABASE_NOT_CONFIGURED" };
  if (!uniqueIds.length) return { state: "connected", summaries: new Map() };
  try {
    const scopedPropertyId = await propertyId(client);
    const { data, error } = await client.from("reservation_transactions")
      .select("reservation_external_id,amount_cents,status")
      .eq("property_id", scopedPropertyId)
      .is("deleted_at", null)
      .in("reservation_external_id", uniqueIds);
    if (error) throw error;
    const summaries = new Map<string, ReservationFinancialSummary>();
    for (const row of data as Array<{ reservation_external_id: string; amount_cents: number | string; status: ManualTransactionStatus }>) {
      if (row.status === "canceled") continue;
      const current = summaries.get(row.reservation_external_id) ?? { totalCents: 0, paidCents: 0, pendingCents: 0, transactionCount: 0 };
      const amountCents = Number(row.amount_cents);
      current.totalCents += amountCents;
      current.paidCents += row.status === "received" ? amountCents : 0;
      current.pendingCents = Math.max(current.totalCents - current.paidCents, 0);
      current.transactionCount += 1;
      summaries.set(row.reservation_external_id, current);
    }
    return { state: "connected", summaries };
  } catch {
    return { state: "unavailable", reason: "SUPABASE_TRANSACTION_UNAVAILABLE" };
  }
}

export async function listReservationCardReadModels(reservationExternalIds: readonly string[]): Promise<
  | {
    state: "connected";
    guestNames: ReadonlyMap<string, string>;
    summaries: ReadonlyMap<string, ReservationFinancialSummary>;
  }
  | { state: "unavailable"; reason: string; guestNames: ReadonlyMap<string, string> }
> {
  const client = getClient();
  const uniqueIds = [...new Set(reservationExternalIds)];
  const guestNames = new Map<string, string>();
  if (!client) return { state: "unavailable", reason: "SUPABASE_NOT_CONFIGURED", guestNames };
  if (!uniqueIds.length) return { state: "connected", guestNames, summaries: new Map() };
  try {
    const scopedPropertyId = await propertyId(client);
    const rows: Array<{ reservation_external_id: string; guest_name: string | null; amount_cents: number | string; status: ManualTransactionStatus }> = [];
    for (let offset = 0; offset < uniqueIds.length; offset += 100) {
      const { data, error, count } = await client.from("reservation_transactions")
        .select("reservation_external_id,guest_name,amount_cents,status", { count: "exact" })
        .eq("property_id", scopedPropertyId)
        .is("deleted_at", null)
        .in("reservation_external_id", uniqueIds.slice(offset, offset + 100));
      if (error || count !== data?.length) throw error ?? new Error("GUEST_NAMES_INCOMPLETE");
      rows.push(...data as typeof rows);
    }
    const summaries = new Map<string, ReservationFinancialSummary>();
    for (const row of rows) {
      if (row.guest_name) guestNames.set(row.reservation_external_id, row.guest_name);
      if (row.status === "canceled") continue;
      const current = summaries.get(row.reservation_external_id)
        ?? { totalCents: 0, paidCents: 0, pendingCents: 0, transactionCount: 0 };
      const amountCents = Number(row.amount_cents);
      current.totalCents += amountCents;
      current.paidCents += row.status === "received" ? amountCents : 0;
      current.pendingCents = Math.max(current.totalCents - current.paidCents, 0);
      current.transactionCount += 1;
      summaries.set(row.reservation_external_id, current);
    }
    return { state: "connected", guestNames, summaries };
  } catch {
    return { state: "unavailable", reason: "SUPABASE_TRANSACTION_UNAVAILABLE", guestNames };
  }
}

export async function createManualReservationTransaction(
  identity: { reservationExternalId: string; reservationReference: string; listingExternalId: string; listingName: string; guestName: string | null; description: string },
  input: ManualTransactionInput,
) {
  const client = getClient();
  if (!client) throw new Error("SUPABASE_NOT_CONFIGURED");
  const scopedPropertyId = await propertyId(client);
  const { data, error } = await client.from("reservation_transactions").insert({
    property_id: scopedPropertyId, reservation_external_id: identity.reservationExternalId,
    reservation_reference: identity.reservationReference, listing_external_id: identity.listingExternalId,
    listing_name: identity.listingName, guest_name: identity.guestName, description: identity.description,
    source: "manual", amount_cents: input.amountCents, commission_cents: input.commissionCents,
    commission_source: input.commissionCents === null ? "unavailable" : "manual", origin: input.origin, origin_detail: input.originDetail,
    status: input.status, payment_date: input.paymentDate, competence_date: input.competenceDate,
    expected_payment_date: input.expectedPaymentDate, expected_payment_date_source: input.expectedPaymentDateSource,
    canceled_at: input.status === "canceled" ? new Date().toISOString() : null,
    canceled_reason: input.status === "canceled" ? input.canceledReason : null,
  }).select("*").single();
  if (error || !data) throw new Error("SUPABASE_TRANSACTION_WRITE_FAILED");
  return mapRow(data as TransactionRow);
}

export async function updateManualReservationTransaction(id: string, reservationReference: string, input: ManualTransactionInput) {
  const client = getClient();
  if (!client) throw new Error("SUPABASE_NOT_CONFIGURED");
  const scopedPropertyId = await propertyId(client);
  const { data: current, error: currentError } = await client.from("reservation_transactions")
    .select("expected_payment_date,expected_payment_date_source")
    .eq("property_id", scopedPropertyId).eq("reservation_reference", reservationReference).eq("id", id).is("deleted_at", null).maybeSingle();
  if (currentError || !current) throw new Error("SUPABASE_TRANSACTION_NOT_FOUND");
  const unchangedExpectedPaymentDate = (current as { expected_payment_date: string | null }).expected_payment_date === input.expectedPaymentDate;
  const expectedPaymentDateSource = unchangedExpectedPaymentDate
    ? (current as { expected_payment_date_source: "policy" | "stays" | "manual" | null }).expected_payment_date_source
    : input.expectedPaymentDate === null ? "policy" : "manual";
  const { data, error } = await client.from("reservation_transactions").update({
    amount_cents: input.amountCents, commission_cents: input.commissionCents,
    commission_source: input.commissionCents === null ? "unavailable" : "manual", origin: input.origin, origin_detail: input.originDetail,
    status: input.status, payment_date: input.paymentDate, competence_date: input.competenceDate,
    expected_payment_date: input.expectedPaymentDate, expected_payment_date_source: expectedPaymentDateSource,
    canceled_at: input.status === "canceled" ? new Date().toISOString() : null,
    canceled_reason: input.status === "canceled" ? input.canceledReason : null,
    updated_at: new Date().toISOString(),
  }).eq("property_id", scopedPropertyId).eq("reservation_reference", reservationReference).eq("id", id).is("deleted_at", null).select("*").maybeSingle();
  if (error || !data) throw new Error("SUPABASE_TRANSACTION_NOT_FOUND");
  return mapRow(data as TransactionRow);
}

export async function deleteManualReservationTransaction(id: string, reservationReference: string) {
  const client = getClient();
  if (!client) throw new Error("SUPABASE_NOT_CONFIGURED");
  const scopedPropertyId = await propertyId(client);
  const { data, error } = await client.from("reservation_transactions").update({ deleted_at: new Date().toISOString(), updated_at: new Date().toISOString() })
    .eq("property_id", scopedPropertyId).eq("reservation_reference", reservationReference).eq("id", id).is("deleted_at", null).select("id").maybeSingle();
  if (error || !data) throw new Error("SUPABASE_TRANSACTION_NOT_FOUND");
}

export async function listReservationTransactionHistory(reservationExternalId: string): Promise<readonly ReservationTransactionHistory[]> {
  const client = getClient();
  if (!client) return [];
  try {
    const scopedPropertyId = await propertyId(client);
    const { data, error } = await client.from("reservation_transaction_history").select("id,transaction_id,action,occurred_at")
      .eq("property_id", scopedPropertyId).eq("reservation_external_id", reservationExternalId).order("occurred_at", { ascending: false }).limit(30);
    if (error) throw error;
    return (data as HistoryRow[]).map((item) => ({ id: item.id, transactionId: item.transaction_id, action: item.action, occurredAt: item.occurred_at }));
  } catch { return []; }
}

function staysOrigin(item: StaysReceivable): ManualTransactionOrigin {
  const raw = `${item.type} ${item.channel}`.toLowerCase();
  if (raw.includes("pix")) return "pix";
  if (raw.includes("virtual")) return "virtual_card";
  if (raw.includes("debit") || raw.includes("débito")) return "debit_card";
  if (raw.includes("credit") || raw.includes("crédito")) return "credit_card";
  if (raw.includes("link")) return "payment_link";
  if (!/direta|site vila corada/i.test(item.channel)) return "ota";
  return "other";
}

function expectedPaymentFields(item: StaysReceivable) {
  if (item.dueDate) return { expected_payment_date: item.dueDate, expected_payment_date_source: "stays" as const };
  if (item.expectedPayment.kind === "date") return { expected_payment_date: item.expectedPayment.date, expected_payment_date_source: "policy" as const };
  if (item.expectedPayment.kind === "window") return { expected_payment_date: item.expectedPayment.from, expected_payment_date_source: "policy" as const };
  return { expected_payment_date: null, expected_payment_date_source: "policy" as const };
}

export async function synchronizeStaysReservationTransactions(items: readonly StaysReceivable[], options: { reconcileStale?: boolean } = {}) {
  const client = getClient();
  if (!client || !items.length) return;
  try {
    const scopedPropertyId = await propertyId(client);
    const rows = items.map((item) => ({
      property_id: scopedPropertyId, source: "stays", source_key: `stays:${item.reservationExternalId}:${item.sourceIdentity}`,
      source_status: item.sourceStatus, reservation_external_id: item.reservationExternalId,
      reservation_reference: item.reservationReference, listing_external_id: item.listingId, listing_name: item.listingName,
      guest_name: item.guestName, description: `Entrada · ${item.guestName ?? "Hóspede não informado"} · reserva ${item.reservationReference}`,
      amount_cents: item.amountCents, commission_cents: item.commissionCents, commission_source: item.commissionSource,
      origin: staysOrigin(item), origin_detail: `${item.channel} · ${item.type}`,
      // A Stays pode sinalizar pago sem fornecer data efetiva. Nesse caso não
      // inventamos uma data: a confirmação fica pendente até revisão autorizada.
      status: item.status === "canceled" ? "canceled" : item.status === "paid" && item.paymentDate ? "received" : "pending", payment_date: item.paymentDate,
      canceled_at: item.status === "canceled" ? new Date().toISOString() : null,
      canceled_reason: item.status === "canceled" ? "Cancelado na Stays" : null,
      competence_date: item.competenceDate ?? item.dueDate ?? new Date().toISOString().slice(0, 10),
      ...expectedPaymentFields(item),
    }));
    // Uma parcela inválida não pode impedir a importação de todas as outras.
    // Primeiro tentamos lotes pequenos; se um lote for rejeitado, isolamos seus itens.
    for (let start = 0; start < rows.length; start += 12) {
      const batch = rows.slice(start, start + 12);
      const { error } = await client.from("reservation_transactions").upsert(batch, { onConflict: "property_id,source_key", ignoreDuplicates: true });
      if (!error) continue;
      await Promise.all(batch.map(async (row) => {
        // O tipo da linha e uma uniao (origem do vencimento); a conversao so satisfaz a tipagem do cliente, o conteudo enviado e o mesmo.
        const isolated = await client.from("reservation_transactions").upsert(row as Record<string, unknown>, { onConflict: "property_id,source_key", ignoreDuplicates: true });
        if (isolated.error) console.error("STAYS_TRANSACTION_SYNC_ITEM_FAILED", isolated.error.code ?? "UNKNOWN");
      }));
    }
    if (options.reconcileStale) {
      const expectedByReservation = new Map<string, Set<string>>();
      for (const row of rows) expectedByReservation.set(row.reservation_external_id, new Set([...(expectedByReservation.get(row.reservation_external_id) ?? []), row.source_key]));
      for (const [reservationExternalId, expectedSourceKeys] of expectedByReservation) {
        const { data, error } = await client.from("reservation_transactions").select("id,source_key")
          .eq("property_id", scopedPropertyId).eq("reservation_external_id", reservationExternalId).eq("source", "stays").is("deleted_at", null);
        if (error) { console.error("STAYS_TRANSACTION_RECONCILIATION_LOOKUP_FAILED", error.code ?? "UNKNOWN"); continue; }
        const staleIds = (data as Array<{ id: string; source_key: string }>).filter((row) => !expectedSourceKeys.has(row.source_key)).map((row) => row.id);
        if (!staleIds.length) continue;
        const stale = await client.from("reservation_transactions").update({ deleted_at: new Date().toISOString(), updated_at: new Date().toISOString() })
          .eq("property_id", scopedPropertyId).in("id", staleIds).is("deleted_at", null);
        if (stale.error) console.error("STAYS_TRANSACTION_RECONCILIATION_ARCHIVE_FAILED", stale.error.code ?? "UNKNOWN");
      }
    }
    const automaticCommissions = rows.filter((row) => row.commission_source === "stays" && row.commission_cents !== null);
    const automaticExpectedPayments = rows.filter((row) => row.expected_payment_date !== null);
    if (automaticCommissions.length || automaticExpectedPayments.length) {
      const { data, error } = await client.from("reservation_transactions")
        .select("id,source_key,commission_source,expected_payment_date_source")
        .eq("property_id", scopedPropertyId)
        .is("deleted_at", null)
        .in("source_key", rows.map((row) => row.source_key));
      if (!error) {
        const existing = new Map((data as Array<{
          id: string; source_key: string; commission_source: "stays" | "manual" | "unavailable";
          expected_payment_date_source: "policy" | "stays" | "manual" | null;
        }>)
          .map((row) => [row.source_key, row]));
        await Promise.all(automaticCommissions.map(async (row) => {
          const current = existing.get(row.source_key);
          if (!current || current.commission_source === "manual") return;
          const update = await client.from("reservation_transactions").update({
            commission_cents: row.commission_cents, commission_source: "stays", updated_at: new Date().toISOString(),
          }).eq("property_id", scopedPropertyId).eq("id", current.id).is("deleted_at", null);
          if (update.error) console.error("STAYS_TRANSACTION_COMMISSION_SYNC_FAILED", update.error.code ?? "UNKNOWN");
        }));
        await Promise.all(automaticExpectedPayments.map(async (row) => {
          const current = existing.get(row.source_key);
          if (!current || current.expected_payment_date_source === "manual") return;
          const update = await client.from("reservation_transactions").update({
            expected_payment_date: row.expected_payment_date,
            expected_payment_date_source: row.expected_payment_date_source,
            updated_at: new Date().toISOString(),
          }).eq("property_id", scopedPropertyId).eq("id", current.id).is("deleted_at", null);
          if (update.error) console.error("STAYS_TRANSACTION_EXPECTED_PAYMENT_SYNC_FAILED", update.error.code ?? "UNKNOWN");
        }));
      }
    }
    const guests = rows.filter((row) => typeof row.guest_name === "string" && row.guest_name.length > 0)
      .map((row) => ({ source_key: row.source_key, guest_name: row.guest_name }));
    if (guests.length) {
      const { error } = await client.rpc("backfill_stays_transaction_guest_names", { items: guests });
      if (error) console.error("STAYS_TRANSACTION_GUEST_BACKFILL_FAILED", error.code ?? "UNKNOWN");
    }
    // O legado permanece alimentado durante a homologação, mas toda nova leitura
    // financeira nasce também no sublivro canônico. Nenhuma das duas rotas cria
    // crédito bancário.
    await synchronizeCanonicalStaysReceivables(items);
  } catch (error) {
    const code = error instanceof Error ? error.message : "UNKNOWN";
    console.error("STAYS_TRANSACTION_SYNC_FAILED", code);
  }
}

export async function backfillReservationTransactionGuests(items: readonly { reservationExternalId: string; guestName: string }[]) {
  const client = getClient();
  if (!client || !items.length) return 0;
  try {
    const { data, error } = await client.rpc("backfill_stays_transaction_guest_names_by_reservation", {
      items: items.map((item) => ({ reservation_external_id: item.reservationExternalId, guest_name: item.guestName })),
    });
    if (error) throw error;
    return typeof data === "number" ? data : 0;
  } catch (error) {
    console.error("STAYS_TRANSACTION_GUEST_RESERVATION_BACKFILL_FAILED", error instanceof Error ? error.message : "UNKNOWN");
    return 0;
  }
}

export async function listStaysReservationIdsWithoutGuestNames(): Promise<ReadonlySet<string>> {
  const client = getClient();
  if (!client) return new Set();
  try {
    const scopedPropertyId = await propertyId(client);
    const { data, error } = await client.from("reservation_transactions")
      .select("reservation_external_id")
      .eq("property_id", scopedPropertyId)
      .eq("source", "stays")
      .is("deleted_at", null)
      .is("guest_name", null);
    if (error) throw error;
    return new Set((data as Array<{ reservation_external_id: string }>).map((item) => item.reservation_external_id));
  } catch (error) {
    console.error("STAYS_TRANSACTION_MISSING_GUESTS_LOOKUP_FAILED", error instanceof Error ? error.message : "UNKNOWN");
    return new Set();
  }
}

export async function listKnownGuestNamesByReservation(reservationExternalIds: readonly string[]): Promise<ReadonlyMap<string, string>> {
  const client = getClient();
  const uniqueIds = [...new Set(reservationExternalIds)];
  if (!client || !uniqueIds.length) return new Map();
  try {
    const scopedPropertyId = await propertyId(client);
    const names = new Map<string, string>();
    for (let index = 0; index < uniqueIds.length; index += 100) {
      const ids = uniqueIds.slice(index, index + 100);
      for (let offset = 0; ; offset += 500) {
        const { data, error, count } = await client.from("reservation_transactions")
          .select("reservation_external_id,guest_name", { count: "exact" })
          .eq("property_id", scopedPropertyId).is("deleted_at", null)
          .in("reservation_external_id", ids).not("guest_name", "is", null)
          .order("id").range(offset, offset + 499);
        if (error || count === null || !data) throw error ?? new Error("GUEST_NAMES_INCOMPLETE");
        for (const item of data as Array<{ reservation_external_id: string; guest_name: string }>)
          if (item.guest_name.trim()) names.set(item.reservation_external_id, item.guest_name);
        if (offset + data.length >= count) break;
        if (data.length !== 500) throw new Error("GUEST_NAMES_INCOMPLETE");
      }
    }
    return names;
  } catch (error) {
    console.error("TRANSACTION_GUEST_NAMES_LOOKUP_FAILED", error instanceof Error ? error.message : "UNKNOWN");
    return new Map();
  }
}

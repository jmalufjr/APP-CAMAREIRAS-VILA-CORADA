import "server-only";
import { randomUUID } from "node:crypto";
import { createClient } from "@supabase/supabase-js";
import type { FinancialReceipt, FinancialReceiptInput, ReceiptTransitionInput } from "./financial-receipts";
import { requireIndependentFinance } from "./independent-finance.server";
import { prepareReservationCharge, listStayCharges } from "./receipt-distributions.server";
import { allocateReservationReceipt } from "./reservation-receipt-allocation";
import { batchDisplayTitle } from "./ota-batch-policy";

type Client = NonNullable<ReturnType<typeof getClient>>;
const accountErrors = ["FINANCIAL_ACCOUNT_REQUIRED", "FINANCIAL_ACCOUNT_METHOD_MISMATCH", "RECEIPT_BEFORE_OPENING_DATE", "ACCOUNT_CHANGE_DISTRIBUTED", "BANK_MATCH_LOCKED",
  "RESERVATION_DIRECT_BALANCE_INSUFFICIENT", "CHARGE_OVERDISTRIBUTED", "DISTRIBUTION_CONFLICT", "IDEMPOTENCY_CONFLICT", "OTA_LODGING_REQUIRES_BATCH"];
function receiptWriteError(message: string | undefined) {
  return new Error(accountErrors.find(code => message?.includes(code)) ?? "FINANCIAL_RECEIPT_WRITE_FAILED");
}
type ReceiptRow = {
  id: string; receipt_code: string; effective_date: string; amount_cents: number | string;
  method: FinancialReceipt["method"]; financial_account: string; external_reference: string | null;
  description: string | null; source: "manual"; status: FinancialReceipt["status"];
  reconciliation_note: string | null; reconciled_at: string | null; reopened_at: string | null;
  cancelled_at: string | null; created_at: string; updated_at: string;
  distributed_cents?: number | string; distribution_version?: number;
};
export type FinancialReceiptFilters = { dateFrom?: string; dateTo?: string; method?: string; status?: string; receiptId?: string };
function getClient() {
  if (!process.env.SUPABASE_URL || !process.env.SUPABASE_SERVICE_ROLE_KEY) return null;
  return createClient(process.env.SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY, { db: { schema: "gestao" }, auth: { autoRefreshToken: false, persistSession: false } });
}
async function propertyId(client: Client) {
  const { data, error } = await client.from("properties").select("id").eq("name", "Vila Corada").maybeSingle();
  if (error || !data?.id) throw new Error("SUPABASE_PROPERTY_UNAVAILABLE");
  return data.id as string;
}
function queryReceipts(client: Client, property: string, filters: FinancialReceiptFilters) {
  let query = client.from("financial_receipts").select("*", { count: "exact" }).eq("property_id", property);
  if (filters.dateFrom) query = query.gte("effective_date", filters.dateFrom);
  if (filters.dateTo) query = query.lte("effective_date", filters.dateTo);
  if (filters.method) query = query.eq("method", filters.method);
  if (filters.status) query = query.eq("status", filters.status);
  if (filters.receiptId) query = query.eq("id", filters.receiptId);
  return query;
}
function mapReceipt(row: ReceiptRow): FinancialReceipt {
  return {
    id: row.id, receiptCode: row.receipt_code, effectiveDate: row.effective_date, amountCents: Number(row.amount_cents),
    method: row.method, financialAccount: row.financial_account, externalReference: row.external_reference,
    description: row.description, source: row.source, status: row.status, reconciliationNote: row.reconciliation_note,
    reconciledAt: row.reconciled_at, reopenedAt: row.reopened_at, cancelledAt: row.cancelled_at,
    createdAt: row.created_at, updatedAt: row.updated_at,
    distributedCents: row.distributed_cents === undefined ? undefined : Number(row.distributed_cents),
    distributionVersion: row.distribution_version,
  };
}
export async function listReservationFinancialReceipts(reservationExternalId: string) {
  const client = getClient();
  if (!client) return { state: "unavailable" as const, receipts: [] as FinancialReceipt[] };
  try {
    const property = await propertyId(client);
    const { data: charges, error } = await client.from("stay_charges").select("id").eq("property_id", property).eq("reservation_external_id", reservationExternalId);
    if (error) throw error;
    if (!charges?.length) return { state: "connected" as const, receipts: [] as FinancialReceipt[] };
    const result = await client.from("receipt_distributions").select("amount_cents,receipt:financial_receipts(*)", { count: "exact" }).eq("property_id", property).eq("status", "active").in("charge_id", charges.map(c => c.id)).range(0, 999);
    if (result.error || (result.count ?? 0) > 1000) throw new Error("RECEIPTS_UNAVAILABLE");
    const receipts = new Map<string, FinancialReceipt>();
    for (const row of result.data as unknown as { amount_cents: number; receipt: ReceiptRow }[]) {
      const receipt = receipts.get(row.receipt.id) ?? { ...mapReceipt(row.receipt), reservationDistributedCents: 0 };
      receipt.reservationDistributedCents = (receipt.reservationDistributedCents ?? 0) + Number(row.amount_cents);
      receipts.set(receipt.id, receipt);
    }
    if (receipts.size) {
      const batches = await client.from("ota_settlement_batches").select("id,receipt_id,title,automation_key").eq("property_id", property).in("receipt_id", [...receipts.keys()]);
      if (batches.error) throw batches.error;
      for (const batch of batches.data ?? []) Object.assign(receipts.get(batch.receipt_id)!, { batchId: batch.id, batchTitle: batchDisplayTitle(batch.title, batch.automation_key) });
    }
    return { state: "connected" as const, receipts: [...receipts.values()].sort((a, b) => b.effectiveDate.localeCompare(a.effectiveDate)) };
  } catch { return { state: "unavailable" as const, receipts: [] as FinancialReceipt[] }; }
}
/**
 * ids: quando a página já foi escolhida por outro filtro (situação no extrato, busca), lista exatamente essas entradas
 * (no máximo 100), na mesma ordem de sempre; page e filters são ignorados e count é a quantidade devolvida.
 */
export async function listFinancialReceipts(input: { page?: number; pageSize?: number; filters?: FinancialReceiptFilters; ids?: readonly string[] } = {}) {
  const client = getClient();
  if (!client) return { state: "unavailable" as const };
  try {
    const property = await propertyId(client);
    const page = Math.max(1, input.page ?? 1), pageSize = Math.min(100, Math.max(1, input.pageSize ?? 50));
    const ids = input.ids ? [...new Set(input.ids)].slice(0, 100) : null;
    if (ids && !ids.length) return { state: "connected" as const, receipts: [] as FinancialReceipt[], count: 0, page: 1, pageSize };
    const { data, error, count } = ids
      ? await queryReceipts(client, property, {}).in("id", ids).order("effective_date", { ascending: false }).order("id", { ascending: false }).range(0, ids.length - 1)
      : await queryReceipts(client, property, input.filters ?? {})
        .order("effective_date", { ascending: false }).order("id", { ascending: false }).range((page - 1) * pageSize, page * pageSize - 1);
    if (error) throw error;
    const receipts = (data as ReceiptRow[]).map(mapReceipt);
    if (receipts.length) {
      const { data: batches, error: batchError } = await client.from("ota_settlement_batches").select("id,receipt_id,title,automation_key").eq("property_id", property).in("receipt_id", receipts.map(r => r.id));
      if (batchError) throw batchError;
      for (const receipt of receipts) {
        const batch = batches?.find(b => b.receipt_id === receipt.id);
        receipt.batchId = batch?.id;
        receipt.batchTitle = batch ? batchDisplayTitle(batch.title, batch.automation_key) : undefined;
      }
    }
    return { state: "connected" as const, receipts, count: count ?? 0, page, pageSize };
  } catch { return { state: "unavailable" as const }; }
}
export async function financialReceiptTotals(filters: FinancialReceiptFilters = {}) {
  const client = getClient();
  if (!client) return { state: "unavailable" as const };
  try {
    const property = await propertyId(client);
    if (filters.receiptId) {
      const { data, error } = await queryReceipts(client, property, filters);
      if (error) throw error;
      const active = (data ?? []).filter(r => r.status !== "cancelled");
      return { state: "connected" as const, totals: { itemCount: active.length, amountCents: active.reduce((s, r) => s + Number(r.amount_cents), 0), reconciledCents: active.filter(r => r.status === "reconciled").reduce((s, r) => s + Number(r.amount_cents), 0), divergentCount: active.filter(r => r.status === "divergent").length } };
    }
    const { data, error } = await client.rpc("independent_receipt_totals", {
      target_property_id: property, filter_date_from: filters.dateFrom || null, filter_date_to: filters.dateTo || null,
      filter_method: filters.method || null, filter_status: filters.status || null,
    });
    if (error || !data?.[0]) throw error ?? new Error("TOTALS_UNAVAILABLE");
    const row = data[0];
    const totals = { itemCount: Number(row.item_count), amountCents: Number(row.amount_cents), reconciledCents: Number(row.reconciled_cents), divergentCount: Number(row.divergent_count) };
    return { state: "connected" as const, totals };
  } catch { return { state: "unavailable" as const }; }
}
export async function createFinancialReceipt(input: FinancialReceiptInput, actor: string) {
  const client = getClient();
  if (!client) throw new Error("SUPABASE_NOT_CONFIGURED");
  await requireIndependentFinance(client);
  const property = await propertyId(client);
  const sourceKey = `manual:${input.requestId ?? randomUUID()}`;
  const { error } = await client.from("financial_receipts").upsert({
    property_id: property, effective_date: input.effectiveDate, amount_cents: input.amountCents,
    method: input.method, financial_account: input.financialAccount, external_reference: input.externalReference,
    description: input.description, source: "manual", source_key: sourceKey,
    last_modified_by: actor, last_modified_reason: input.reason,
  }, { onConflict: "property_id,source,source_key", ignoreDuplicates: true });
  if (error) throw receiptWriteError(error.message);
  const { data, error: readError } = await client.from("financial_receipts").select("id,effective_date,amount_cents,method,financial_account,external_reference,description")
    .eq("property_id", property).eq("source", "manual").eq("source_key", sourceKey).single();
  if (readError || !data) throw new Error("FINANCIAL_RECEIPT_WRITE_FAILED");
  if (data.effective_date !== input.effectiveDate || Number(data.amount_cents) !== input.amountCents || data.method !== input.method
    || data.financial_account !== input.financialAccount || data.external_reference !== input.externalReference || data.description !== input.description) throw new Error("IDEMPOTENCY_CONFLICT");
  return data.id as string;
}

/** One atomic receipt and distribution. A failed allocation cannot leave an orphan financial entry. */
export async function createReservationFinancialReceipt(reference: string, input: FinancialReceiptInput, actor: string) {
  if (!input.requestId) throw new Error("RECEIPT_REQUEST_ID_REQUIRED");
  const client = getClient();
  if (!client) throw new Error("SUPABASE_NOT_CONFIGURED");
  await requireIndependentFinance(client);
  const property = await propertyId(client);
  const existing = await client.from("financial_receipts")
    .select("id,effective_date,amount_cents,method,financial_account,description,status,distributed_cents")
    .eq("property_id", property).eq("source", "manual").eq("source_key", `manual:${input.requestId}`).maybeSingle();
  if (existing.error) throw new Error("FINANCIAL_RECEIPT_UNAVAILABLE");
  if (existing.data) {
    const receipt = existing.data;
    if (receipt.effective_date !== input.effectiveDate || Number(receipt.amount_cents) !== input.amountCents
      || receipt.method !== input.method || receipt.financial_account !== input.financialAccount
      || receipt.description !== (input.description ?? `Recebimento da reserva ${reference}`)
      || receipt.status === "cancelled" || Number(receipt.distributed_cents) !== input.amountCents)
      throw new Error("IDEMPOTENCY_CONFLICT");
    const allocations = await client.from("receipt_distributions").select("charge_id,amount_cents")
      .eq("property_id", property).eq("receipt_id", receipt.id).eq("status", "active");
    if (allocations.error || !allocations.data?.length) throw new Error("FINANCIAL_RECEIPT_UNAVAILABLE");
    const chargeIds = allocations.data.map(item => item.charge_id);
    const linked = await client.from("stay_charges").select("id,reservation_reference")
      .eq("property_id", property).in("id", chargeIds);
    if (linked.error || !linked.data) throw new Error("FINANCIAL_RECEIPT_UNAVAILABLE");
    if (linked.data.length !== chargeIds.length || linked.data.some(item => item.reservation_reference !== reference)
      || allocations.data.reduce((sum, item) => sum + Number(item.amount_cents), 0) !== input.amountCents)
      throw new Error("IDEMPOTENCY_CONFLICT");
    return receipt.id as string;
  }
  const prepared = await prepareReservationCharge(reference, actor);
  const chargeStore = await listStayCharges(prepared.reservationExternalId);
  if (chargeStore.state !== "connected") throw new Error("CHARGE_UNAVAILABLE");
  const items = allocateReservationReceipt(input.amountCents, chargeStore.charges);
  if (!items?.length) throw new Error("RESERVATION_DIRECT_BALANCE_INSUFFICIENT");
  const { data, error } = await client.rpc("create_reservation_financial_receipt", {
    target_property: property, reservation_external_id_text: prepared.reservationExternalId,
    request_key: input.requestId, receipt_data: { effective_date: input.effectiveDate,
      amount_cents: input.amountCents, method: input.method, financial_account: input.financialAccount,
      description: input.description ?? `Recebimento da reserva ${reference}` },
    desired_items: items.map(item => ({ charge_id: item.chargeId, amount_cents: item.amountCents, revision: item.revision })),
    actor_name: actor,
  });
  if (error || typeof data !== "string") throw receiptWriteError(error?.message);
  return data;
}
export async function updateFinancialReceipt(id: string, input: FinancialReceiptInput, actor: string) {
  const client = getClient();
  if (!client) throw new Error("SUPABASE_NOT_CONFIGURED");
  await requireIndependentFinance(client);
  const property = await propertyId(client);
  const { data: current, error: readError } = await client.from("financial_receipts").select("status").eq("property_id", property).eq("id", id).maybeSingle();
  if (readError || !current) throw new Error("FINANCIAL_RECEIPT_NOT_FOUND");
  if (["reconciled", "cancelled"].includes(current.status)) throw new Error("FINANCIAL_RECEIPT_REOPEN_REQUIRED");
  const { data, error } = await client.from("financial_receipts").update({
    effective_date: input.effectiveDate, amount_cents: input.amountCents, method: input.method,
    financial_account: input.financialAccount, description: input.description,
    last_modified_by: actor, last_modified_reason: input.reason, updated_at: new Date().toISOString(),
  }).eq("property_id", property).eq("id", id).eq("status", current.status).select("id").maybeSingle();
  if (error || !data) throw new Error(error?.message.includes("BATCH_LOCKED") ? "BATCH_LOCKED" : error?.message.includes("receipt_distribution_amount_check") ? "receipt_distribution_amount_check" : receiptWriteError(error?.message).message);
}
export async function transitionFinancialReceipt(id: string, input: ReceiptTransitionInput, actor: string) {
  const client = getClient();
  if (!client) throw new Error("SUPABASE_NOT_CONFIGURED");
  await requireIndependentFinance(client);
  const property = await propertyId(client);
  const { data: current, error: readError } = await client.from("financial_receipts").select("status").eq("property_id", property).eq("id", id).maybeSingle();
  if (readError || !current) throw new Error("FINANCIAL_RECEIPT_NOT_FOUND");
  if (current.status === "cancelled") throw new Error("FINANCIAL_RECEIPT_CANCELLED");
  if (input.action === "reopen" && current.status !== "reconciled") throw new Error("FINANCIAL_RECEIPT_NOT_RECONCILED");
  const now = new Date().toISOString();
  const { data, error } = await client.from("financial_receipts").update({
    status: input.action === "cancel" ? "cancelled" : input.action === "reconcile" ? "reconciled" : "unmatched",
    reconciled_at: input.action === "reconcile" ? now : null,
    ...(current.status === "reconciled" && input.action !== "reconcile" ? { reopened_at: now, reopened_by: actor } : {}),
    ...(input.action === "cancel" ? { cancelled_at: now } : {}),
    reconciliation_note: input.reason, last_modified_by: actor, last_modified_reason: input.reason, updated_at: now,
  }).eq("property_id", property).eq("id", id).eq("status", current.status).select("id").maybeSingle();
  if (error || !data) throw new Error(error?.message.includes("BANK_MATCH_LOCKED") ? "BANK_MATCH_LOCKED" : error?.message.includes("BATCH_LOCKED") ? "BATCH_LOCKED" : error?.message.includes("cancelled_receipt_distribution_check") ? "cancelled_receipt_distribution_check" : "FINANCIAL_RECEIPT_TRANSITION_FAILED");
}

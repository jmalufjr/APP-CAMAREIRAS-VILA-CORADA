import "server-only";
import { isDeepStrictEqual } from "node:util";
import { createClient } from "@supabase/supabase-js";
import { getStaysHospitalitySnapshot } from "@/gestao/lib/integrations/stays/stays-hospitality.server";
import { listKnownGuestNamesByReservation } from "./manual-reservation-transactions.server";
import { canonicalChannel } from "./reservation-receivables";
import { staysChargeSnapshot } from "./receipt-distributions";
import { batchAmounts, otaChannels, type BatchInput, type BatchLine, type OtaBatch, type OtaChannel } from "./ota-batches";
import { listPriceBooks } from "./reservation-pricing.server";
import { listReservationCommissions } from "./reservation-commission.server";
import { priceBookSplit, pricingSourceKey, sourcePriceBook } from "./reservation-pricing";

async function context() {
  if (!process.env.SUPABASE_URL || !process.env.SUPABASE_SERVICE_ROLE_KEY) throw new Error("SUPABASE_NOT_CONFIGURED");
  const client = createClient(process.env.SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY, { db: { schema: "gestao" }, auth: { autoRefreshToken: false, persistSession: false } });
  const { data, error } = await client.from("properties").select("id").eq("name", "Vila Corada").single();
  if (error || !data) throw new Error("PROPERTY_UNAVAILABLE");
  return { client, property: data.id as string };
}
const fail = (error: { message: string } | null) => { throw new Error(error?.message ?? "BATCH_UNAVAILABLE"); };
export async function listOtaBatches(page = 1, status = "open") {
  return readOtaBatches({ status, from: (page - 1) * 50, to: page * 50 - 1 });
}
/** Um lote pelo id, em qualquer situação. null = não existe nesta propriedade. */
export async function getOtaBatch(id: string): Promise<OtaBatch | null> {
  return (await readOtaBatches({ id, from: 0, to: 0 })).batches[0] ?? null;
}
async function readOtaBatches({ from, to, ...filter }: ({ status: string } | { id: string }) & { from: number; to: number }) {
  const { client, property } = await context();
  const [column, value] = "id" in filter ? ["id", filter.id] : ["status", filter.status];
  const { data, error, count } = await client.from("ota_settlement_batches")
    .select("*,items:ota_settlement_items(*,charge:stay_charges(reservation_reference,listing_name)),history:ota_settlement_history(action,reason,created_at,before_state)", { count: "exact" })
    .eq("property_id", property).eq(column, value).order("updated_at", { ascending: false }).order("id")
    .range(from, to);
  if (error) fail(error);
  const receiptIds = (data ?? []).map(row => row.receipt_id).filter((id): id is string => Boolean(id));
  const receipts = new Map<string, { receipt_code: string; effective_date: string; amount_cents: number; distributed_cents: number }>();
  if (receiptIds.length) {
    const result = await client.from("financial_receipts").select("id,receipt_code,effective_date,amount_cents,distributed_cents")
      .eq("property_id", property).in("id", receiptIds);
    if (result.error || result.data?.length !== receiptIds.length) fail(result.error);
    for (const receipt of result.data ?? []) receipts.set(receipt.id, { receipt_code: receipt.receipt_code,
      effective_date: receipt.effective_date, amount_cents: Number(receipt.amount_cents), distributed_cents: Number(receipt.distributed_cents) });
  }
  const batches: OtaBatch[] = (data ?? []).map(row => ({ ...row,
    receipt: row.receipt_id ? receipts.get(row.receipt_id) ?? null : null,
    items: row.items.filter((i: { id: string; active: boolean }) => i.active || (row.status === "cancelled" && row.history.find((h: { action: string }) => h.action === "cancel")?.before_state?.items?.some((old: { id: string }) => old.id === i.id))).map((i: BatchLine & { charge: { reservation_reference: string; listing_name: string } }) => ({
      charge_id: i.charge_id, reference: i.charge.reservation_reference, listing: i.charge.listing_name,
      source_cents: Number(i.source_cents), gross_cents: Number(i.gross_cents), commission_cents: Number(i.commission_cents), net_cents: Number(i.net_cents), iss_cents: Number(i.iss_cents ?? 0),
      commission_confirmed: i.commission_confirmed !== false,
    })), history: row.history.map((h: { action: string; reason: string; created_at: string }) => ({ action: h.action, reason: h.reason, created_at: h.created_at })).sort((a: { created_at: string }, b: { created_at: string }) => b.created_at.localeCompare(a.created_at)),
  }));
  return { batches, count: count ?? 0 };
}
export async function batchOptions(reference?: string) {
  const source = await getStaysHospitalitySnapshot();
  if (source.state !== "connected" || !source.complete) throw new Error("BATCH_CHARGE_UNAVAILABLE");
  const candidates = reference ? source.reservations.filter(r => r.reference === reference) : source.reservations;
  const { client, property } = await context();
  const { data, error } = await client.from("ota_settlement_items").select("batch_id,charge:stay_charges(reservation_external_id)").eq("property_id", property).eq("active", true);
  if (error) fail(error);
  const occupied = new Map((data as unknown as { batch_id: string; charge: { reservation_external_id: string } }[]).map(i => [i.charge.reservation_external_id, i.batch_id]));
  const ids = candidates.map(r => r.externalId);
  const [guests, pricing, commissions] = await Promise.all([
    listKnownGuestNamesByReservation(ids), listPriceBooks(ids), listReservationCommissions(ids),
  ]);
  if (pricing.state !== "connected" || commissions.state !== "connected") throw new Error("PRICING_UNAVAILABLE");
  return candidates.filter(r => Object.hasOwn(otaChannels, canonicalChannel(r.originName ?? "")) && ["reserved", "booked", "contract"].includes(r.status) && r.currency === "BRL" && (!pricing.books.has(r.externalId) || pricing.books.get(r.externalId)!.sourceKey === pricingSourceKey(r))
    && priceBookSplit(pricing.books.get(r.externalId) ?? sourcePriceBook(r)).otaEligible).map(r => ({
    reference: r.reference, channel: canonicalChannel(r.originName ?? "") as OtaChannel, amountCents: priceBookSplit(pricing.books.get(r.externalId) ?? sourcePriceBook(r)).lodgingCents,
    commissionCents: (() => { const override = commissions.commissions.get(r.externalId);
      const lodging = priceBookSplit(pricing.books.get(r.externalId) ?? sourcePriceBook(r)).lodgingCents;
      return override ? override.channel === canonicalChannel(r.originName ?? "") && override.lodgingCents === lodging ? override.commissionCents : null : r.commissionCents; })(),
    label: `${r.reference} · ${guests.get(r.externalId) ?? r.primaryGuestName ?? "Hóspede não informado"} · ${source.listings.find(l => l.externalId === r.listingId)?.internalName ?? "Acomodação não mapeada"}`,
    batchId: occupied.get(r.externalId) ?? null,
  }));
}
export async function mutateOtaBatch(input: BatchInput, actor: string) {
  const { client, property } = await context();
  // Return an already successful request before fetching Stays again. This is
  // essential when the commit succeeded but the response was lost.
  const { data: prior, error: priorError } = await client.from("ota_settlement_history").select("batch_id,request_payload").eq("property_id", property).eq("request_id", input.requestId).maybeSingle();
  if (priorError) fail(priorError);
  if (prior) {
    if (!isDeepStrictEqual(prior.request_payload.payload?.client_input, JSON.parse(JSON.stringify(input)))) throw new Error("IDEMPOTENCY_CONFLICT");
    if (prior.request_payload.actor !== actor) throw new Error("IDEMPOTENCY_CONFLICT");
    return prior.batch_id as string;
  }
  let desired = input.items;
  let channel = input.channel;
  let savedItems: BatchLine[] = [];
  if (input.action === "receive") {
    const { data, error } = await client.from("ota_settlement_batches").select("channel,items:ota_settlement_items(*,charge:stay_charges(reservation_reference))").eq("property_id", property).eq("id", input.id).single();
    if (error || !data) fail(error);
    channel = data!.channel;
    savedItems = data!.items.filter((i: { active: boolean }) => i.active);
    desired = data!.items.filter((i: { active: boolean }) => i.active).map((i: { charge: { reservation_reference: string }; commission_cents: number; source_cents: number }) => ({ reference: i.charge.reservation_reference, commissionCents: Number(i.commission_cents), sourceCents: Number(i.source_cents), commissionConfirmed: false }));
  }
  const items: { charge_id: string; source_cents: number; commission_cents: number; commission_confirmed: boolean; iss_cents?: number }[] = [];
  if ((input.action === "save" || input.action === "receive") && desired.length) {
    const source = await getStaysHospitalitySnapshot();
    if (source.state !== "connected" || !source.complete) throw new Error("BATCH_CHARGE_UNAVAILABLE");
    const pricing = await listPriceBooks(source.reservations.filter(r => desired.some(i => i.reference === r.reference)).map(r => r.externalId));
    if (pricing.state !== "connected") throw new Error("PRICING_UNAVAILABLE");
    for (const line of desired) {
      const reservation = source.reservations.find(r => r.reference === line.reference);
      const listing = source.listings.find(l => l.externalId === reservation?.listingId);
      if (!reservation || !listing || canonicalChannel(reservation.originName ?? "") !== channel) throw new Error("BATCH_CHARGE_UNAVAILABLE");
      const book = pricing.books.get(reservation.externalId);
      const split = priceBookSplit(book ?? sourcePriceBook(reservation));
      if (!split.otaEligible) throw new Error("BATCH_CHARGE_UNAVAILABLE");
      const effectiveCents = split.lodgingCents;
      if (book && book.sourceKey !== pricingSourceKey(reservation)) throw new Error("BATCH_CHARGE_CHANGED");
      if (effectiveCents !== line.sourceCents) throw new Error("BATCH_CHARGE_CHANGED");
      batchAmounts(effectiveCents, line.commissionCents, channel, line.issCents ?? 0);
      const snapshot = staysChargeSnapshot(reservation, listing.internalName, source.syncedAt);
      const { data: id, error } = await client.rpc("prepare_stays_charge", { target_property: property, snapshot, actor_name: actor });
      if (error || !id) fail(error);
      if (input.action === "receive" && !savedItems.some(i => i.charge_id === id && Number(i.source_cents) === effectiveCents)) throw new Error("BATCH_CHARGE_CHANGED");
      items.push({ charge_id: id as string, source_cents: effectiveCents, commission_cents: line.commissionCents, commission_confirmed: line.commissionConfirmed,
        // Sem issCents o banco mantém o ISS que a reserva já tinha neste lote.
        ...(line.issCents === undefined ? {} : { iss_cents: line.issCents }) });
    }
  }
  const { data, error } = await client.rpc("mutate_ota_batch_reviewed", { target_property: property, target_batch: input.id, expected_version: input.expectedVersion,
    request_key: input.requestId, action_name: input.action, actor_name: actor, reason_text: input.reason,
    payload: { client_input: input, title: input.title, channel: input.channel, expected_date: input.expectedDate, items,
      receipt_id: input.receiptId, effective_date: input.effectiveDate || null, account: input.account },
  });
  if (error || !data) fail(error);
  return data as string;
}

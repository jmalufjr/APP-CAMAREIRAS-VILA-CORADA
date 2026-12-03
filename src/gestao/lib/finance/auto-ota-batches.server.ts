import "server-only";
import { randomUUID } from "node:crypto";
import { createClient } from "@supabase/supabase-js";
import { getStaysHospitalitySnapshot, getStaysReservationCores } from "@/gestao/lib/integrations/stays/stays-hospitality.server";
import { autoBatchPeriod, type AutoBatchPeriod } from "./ota-batch-policy";
import { batchAmounts, otaChannels, type OtaChannel } from "./ota-batches";
import { canonicalChannel } from "./reservation-receivables";
import { listPriceBooks } from "./reservation-pricing.server";
import { listReservationCommissions } from "./reservation-commission.server";
import { priceBookSplit, pricingSourceKey, sourcePriceBook } from "./reservation-pricing";
import { staysChargeSnapshot } from "./receipt-distributions";

type Candidate = { externalId: string; period: AutoBatchPeriod; sourceCents: number; commissionCents: number; commissionConfirmed: boolean;
  snapshot: ReturnType<typeof staysChargeSnapshot> };
type Prepared = { period: AutoBatchPeriod; charge_id: string; source_cents: number; commission_cents: number; commission_confirmed: boolean };

export async function syncAutomaticOtaBatches() {
  const source = await getStaysHospitalitySnapshot();
  if (source.state !== "connected" || !source.complete) return { state: "unavailable" as const };
  if (!process.env.SUPABASE_URL || !process.env.SUPABASE_SERVICE_ROLE_KEY) return { state: "unavailable" as const };
  const client = createClient(process.env.SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY,
    { db: { schema: "gestao" }, auth: { autoRefreshToken: false, persistSession: false } });
  const propertyResult = await client.from("properties").select("id").eq("name", "Vila Corada").single();
  if (propertyResult.error || !propertyResult.data?.id) return { state: "unavailable" as const };
  const property = propertyResult.data.id as string;
  const removal = await removeCancelledFromOpenBatches(client, property, source.reservations);
  if (removal.state !== "ready") return { state: "unavailable" as const };
  const reservations = source.reservations.filter(r => r.currency === "BRL" && ["reserved", "booked", "contract"].includes(r.status)
    && Object.hasOwn(otaChannels, canonicalChannel(r.originName ?? "")));
  const [pricing, commissions] = await Promise.all([
    listPriceBooks(reservations.map(r => r.externalId)),
    listReservationCommissions(reservations.map(r => r.externalId)),
  ]);
  if (pricing.state !== "connected" || commissions.state !== "connected") return { state: "unavailable" as const };

  // Historical (including inactive) membership is the manual override: a
  // removed reservation never returns automatically to any batch.
  const everBatched = new Set<string>();
  for (let start = 0; ; start += 500) {
    const page = await client.from("ota_settlement_items")
      .select("charge:stay_charges(reservation_external_id)").eq("property_id", property).range(start, start + 499);
    if (page.error) return { state: "unavailable" as const };
    for (const row of page.data ?? []) {
      const charge = row.charge as unknown as { reservation_external_id: string } | null;
      if (charge?.reservation_external_id) everBatched.add(charge.reservation_external_id);
    }
    if ((page.data?.length ?? 0) < 500) break;
  }

  let reviewCount = 0;
  const candidates: Candidate[] = [];
  for (const reservation of reservations) {
    if (everBatched.has(reservation.externalId)) continue;
    const channel = canonicalChannel(reservation.originName ?? "") as OtaChannel;
    const listing = source.listings.find(item => item.externalId === reservation.listingId);
    const book = pricing.books.get(reservation.externalId);
    if (!listing || (book && book.sourceKey !== pricingSourceKey(reservation))) { reviewCount++; continue; }
    const split = priceBookSplit(book ?? sourcePriceBook(reservation));
    if (!split.otaEligible || !Number.isSafeInteger(split.lodgingCents) || split.lodgingCents <= 0) { reviewCount++; continue; }
    const override = commissions.commissions.get(reservation.externalId);
    const suggested = override
      ? override.channel === channel && override.lodgingCents === split.lodgingCents ? override.commissionCents : null
      : reservation.commissionCents;
    let commissionConfirmed = Number.isSafeInteger(suggested) && suggested !== null && suggested >= 0;
    if (commissionConfirmed) {
      try { batchAmounts(split.lodgingCents, suggested!, channel); }
      catch { commissionConfirmed = false; }
    }
    try {
      candidates.push({ externalId: reservation.externalId,
        period: autoBatchPeriod(channel, reservation), sourceCents: split.lodgingCents,
        commissionCents: commissionConfirmed ? suggested! : 0, commissionConfirmed,
        snapshot: staysChargeSnapshot(reservation, listing.internalName, source.syncedAt) });
    } catch { reviewCount++; }
  }

  const prepared: Prepared[] = [];
  for (let start = 0; start < candidates.length; start += 8) {
    const results = await Promise.all(candidates.slice(start, start + 8).map(async candidate => {
      const result = await client.rpc("prepare_stays_charge", { target_property: property, snapshot: candidate.snapshot, actor_name: "Sistema Vila Corada" });
      if (result.error || !result.data) return null;
      return { period: candidate.period, charge_id: result.data as string, source_cents: candidate.sourceCents,
        commission_cents: candidate.commissionCents, commission_confirmed: candidate.commissionConfirmed };
    }));
    for (const item of results) if (item) prepared.push(item); else reviewCount++;
  }

  const groups = new Map<string, Prepared[]>();
  for (const item of prepared) groups.set(item.period.key, [...(groups.get(item.period.key) ?? []), item]);
  let added = 0, batchesTouched = 0;
  for (const group of groups.values()) {
    const period = group[0].period;
    let complete = false;
    for (let part = 1; part <= 100; part += 1) {
      const response = await client.rpc("append_automatic_ota_batch", {
        target_property: property, target_key: `${period.key}:${part}`, target_title: `${period.title}${part > 1 ? ` · parte ${part}` : ""}`,
        target_channel: period.channel, target_date: period.expectedDate, request_key: randomUUID(),
        candidate_items: group.map(({ charge_id, source_cents, commission_cents, commission_confirmed }) =>
          ({ charge_id, source_cents, commission_cents, commission_confirmed })),
      });
      if (response.error || !response.data) return { state: "unavailable" as const };
      const outcome = response.data as { state: string; added: number; full: boolean };
      if (outcome.state === "updated") { added += outcome.added; batchesTouched++; }
      if (!outcome.full) { complete = true; break; }
    }
    if (!complete) return { state: "unavailable" as const };
  }
  return { state: "ready" as const, added, batchesTouched, reviewCount, removed: removal.removed };
}

// Cliente já apontado para o schema gestao (o mesmo criado em syncAutomaticOtaBatches).
type ReservationState = { externalId: string; status: string; paidCents: number };
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type BatchClient = import("@supabase/supabase-js").SupabaseClient<any, "public", "gestao", any, any>;
type OpenBatchRow = { id: string; version: number; title: string; channel: string; expected_date: string | null;
  items: { charge_id: string; source_cents: number; commission_cents: number; commission_confirmed: boolean; active: boolean;
    charge: { reservation_external_id: string; reservation_reference: string | null } | null }[] };

/**
 * Reserva cancelada na Stays e sem nenhum pagamento registrado (a OTA não vai repassar nada) sai dos lotes abertos,
 * para o valor do lote bater com o repasse. Cancelada COM pagamento (multa de cancelamento, tarifa não reembolsável)
 * continua no lote: a OTA repassa. Lote recebido ou cancelado nunca é tocado. A retirada fica no histórico do lote e,
 * como o robô não recoloca reserva que já passou por um lote, ela não volta sozinha.
 */
export async function removeCancelledFromOpenBatches(client: BatchClient, property: string,
  reservations: readonly ReservationState[],
  lookup: (references: readonly string[]) => Promise<ReadonlyMap<string, ReservationState>> = references => getStaysReservationCores(references),
): Promise<{ state: "ready"; removed: number } | { state: "unavailable" }> {
  const known = new Map(reservations.map(r => [r.externalId, r] as const));
  const page = await client.from("ota_settlement_batches")
    .select("id,version,title,channel,expected_date,items:ota_settlement_items(charge_id,source_cents,commission_cents,commission_confirmed,active,charge:stay_charges(reservation_external_id,reservation_reference))")
    .eq("property_id", property).eq("status", "open").range(0, 499);
  if (page.error) return { state: "unavailable" };
  const batches = (page.data ?? []) as unknown as OpenBatchRow[];
  // A listagem da Stays não traz reserva cancelada: o que está num lote aberto e sumiu da listagem é consultado
  // uma a uma pelo código, para saber se foi cancelada.
  const missing = [...new Set(batches.flatMap(batch => (batch.items ?? []).flatMap(item =>
    item.active && item.charge && !known.has(item.charge.reservation_external_id) && item.charge.reservation_reference ? [item.charge.reservation_reference] : [])))];
  const fetched = missing.length ? await lookup(missing) : new Map<string, ReservationState>();
  const isCancelledUnpaid = (charge: NonNullable<OpenBatchRow["items"][number]["charge"]>) => {
    const fromList = known.get(charge.reservation_external_id);
    const fromLookup = charge.reservation_reference ? fetched.get(charge.reservation_reference) : undefined;
    const state = fromList ?? (fromLookup && fromLookup.externalId === charge.reservation_external_id ? fromLookup : undefined);
    return !!state && state.status === "canceled" && state.paidCents === 0;
  };
  let removed = 0;
  for (const batch of batches) {
    const active = (batch.items ?? []).filter(item => item.active);
    const leaving = active.filter(item => item.charge && isCancelledUnpaid(item.charge));
    if (!leaving.length) continue;
    const staying = active.filter(item => !leaving.includes(item));
    const references = leaving.map(item => item.charge?.reservation_reference ?? item.charge?.reservation_external_id).join(", ");
    const response = await client.rpc("mutate_ota_batch_reviewed", {
      target_property: property, target_batch: batch.id, expected_version: batch.version, request_key: randomUUID(), action_name: "save",
      actor_name: "Sistema Vila Corada", reason_text: `Reserva cancelada na Stays, sem pagamento: ${references}`.slice(0, 300),
      payload: { client_input: { automatic: "cancelled-reservations", removed: leaving.map(item => item.charge_id) }, title: batch.title, channel: batch.channel,
        expected_date: batch.expected_date, items: staying.map(item => ({ charge_id: item.charge_id, source_cents: Number(item.source_cents),
          commission_cents: Number(item.commission_cents), commission_confirmed: item.commission_confirmed })) },
    });
    if (response.error) return { state: "unavailable" };
    removed += leaving.length;
  }
  return { state: "ready", removed };
}

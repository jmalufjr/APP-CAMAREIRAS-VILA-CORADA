import "server-only";

import { createClient } from "@supabase/supabase-js";
import { getStaysHospitalitySnapshot } from "@/gestao/lib/integrations/stays/stays-hospitality.server";
import { getConsumptionAccount, listConsumptionRooms } from "./consumos-client.server";

export type ConsumptionReviewState = {
  accountId: string; reservationExternalId: string | null; reservationReference: string | null;
  sourceVersion: number; sourceTotalCents: number; state: "unlinked" | "linked" | "finalized";
  revision: number; finalizedAt: string | null;
};
export type ConsumptionExclusion = { accountId: string; excluded: boolean; revision: number; changedAt: string };

async function context() {
  if (!process.env.SUPABASE_URL || !process.env.SUPABASE_SERVICE_ROLE_KEY) throw new Error("FINANCE_UNAVAILABLE");
  const client = createClient(process.env.SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY,
    { db: { schema: "gestao" }, auth: { autoRefreshToken: false, persistSession: false } });
  const { data: property, error } = await client.from("properties").select("id").eq("name", "Vila Corada").single();
  if (error || !property) throw new Error("FINANCE_UNAVAILABLE");
  return { client, propertyId: property.id as string };
}

export async function listConsumptionReviews(accountIds: readonly string[]) {
  if (!accountIds.length) return { state: "connected" as const, reviews: [] as ConsumptionReviewState[] };
  try {
    const { client, propertyId } = await context();
    const { data, error, count } = await client.from("consumption_account_reviews")
      .select("account_id,reservation_external_id,reservation_reference,source_version,source_total_cents,state,revision,finalized_at", { count: "exact" })
      .eq("property_id", propertyId).in("account_id", accountIds);
    if (error || count !== data?.length) throw new Error("CONSUMPTION_REVIEWS_INCOMPLETE");
    return { state: "connected" as const, reviews: data.map(row => ({
      accountId: row.account_id as string, reservationExternalId: row.reservation_external_id as string | null,
      reservationReference: row.reservation_reference as string | null, sourceVersion: Number(row.source_version),
      sourceTotalCents: Number(row.source_total_cents), state: row.state as ConsumptionReviewState["state"],
      revision: Number(row.revision), finalizedAt: row.finalized_at as string | null,
    })) };
  } catch { return { state: "unavailable" as const, reviews: [] as ConsumptionReviewState[] }; }
}

export async function listConsumptionExclusions(accountIds: readonly string[]) {
  if (!accountIds.length) return { state: "connected" as const, exclusions: [] as ConsumptionExclusion[] };
  try {
    const { client, propertyId } = await context();
    const { data, error, count } = await client.from("consumption_account_exclusions")
      .select("account_id,excluded,revision,changed_at", { count: "exact" })
      .eq("property_id", propertyId).in("account_id", accountIds);
    if (error || count !== data?.length) throw new Error("CONSUMPTION_EXCLUSIONS_INCOMPLETE");
    return { state: "connected" as const, exclusions: data.map(row => ({ accountId: row.account_id as string,
      excluded: Boolean(row.excluded), revision: Number(row.revision), changedAt: row.changed_at as string })) };
  } catch { return { state: "unavailable" as const, exclusions: [] as ConsumptionExclusion[] }; }
}

export async function manageConsumptionAccount(input: { accountId: string;
  action: "dissociate" | "exclude" | "restore"; expectedReviewRevision: number;
  expectedExclusionRevision: number; actor: string }) {
  if (process.env.CONSUMOS_SOURCE !== "production" || process.env.CONSUMOS_CHARGE_IMPORT_ENABLED !== "true")
    throw new Error("CONSUMPTION_REVIEW_DISABLED");
  if (!/^[0-9a-f-]{36}$/i.test(input.accountId)
    || !Number.isSafeInteger(input.expectedReviewRevision) || input.expectedReviewRevision < 0
    || !Number.isSafeInteger(input.expectedExclusionRevision) || input.expectedExclusionRevision < 0)
    throw new Error("CONSUMPTION_ACTION_INVALID");
  if (!await getConsumptionAccount(input.accountId)) throw new Error("CONSUMPTION_SOURCE_UNAVAILABLE");
  const { client, propertyId } = await context();
  const { data, error } = await client.rpc("manage_consumption_account", {
    target_property: propertyId, target_account: input.accountId, action_name: input.action,
    expected_review_revision: input.expectedReviewRevision,
    expected_exclusion_revision: input.expectedExclusionRevision, actor_name: input.actor,
  });
  if (error || data === null) throw new Error(error?.message ?? "CONSUMPTION_ACTION_FAILED");
  return Number(data);
}

export async function changeConsumptionReview(input: {
  accountId: string; reference: string | null; action: "link" | "finalize" | "reopen";
  expectedRevision: number; expectedVersion: number; expectedTotalCents: number; actor: string;
}) {
  if (process.env.CONSUMOS_SOURCE !== "production" || process.env.CONSUMOS_CHARGE_IMPORT_ENABLED !== "true")
    throw new Error("CONSUMPTION_REVIEW_DISABLED");
  if (!/^[0-9a-f-]{36}$/i.test(input.accountId) || !Number.isSafeInteger(input.expectedRevision)
    || input.expectedRevision < 0 || !Number.isSafeInteger(input.expectedVersion) || input.expectedVersion < 1
    || !Number.isSafeInteger(input.expectedTotalCents) || input.expectedTotalCents < 0) throw new Error("CONSUMPTION_REVIEW_INVALID");
  const { client, propertyId } = await context();
  if (input.action === "reopen") {
    const { data, error } = await client.rpc("review_consumption_account", {
      target_property: propertyId, target_account: input.accountId, action_name: "reopen",
      expected_revision: input.expectedRevision, snapshot: null, actor_name: input.actor,
      reason_text: "Reabertura solicitada no painel de consumo",
    });
    if (error || !data) throw new Error(error?.message ?? "CONSUMPTION_REVIEW_FAILED");
    return Number(data);
  }

  if (!input.reference || input.reference.length > 120) throw new Error("CONSUMPTION_REVIEW_INVALID");
  const [account, rooms, stays] = await Promise.all([
    getConsumptionAccount(input.accountId), listConsumptionRooms(), getStaysHospitalitySnapshot(),
  ]);
  if (!account || !rooms || stays.state !== "connected" || !stays.complete) throw new Error("CONSUMPTION_SOURCE_UNAVAILABLE");
  if (account.version !== input.expectedVersion || account.totals.total_cents !== input.expectedTotalCents)
    throw new Error("CONSUMPTION_SOURCE_CHANGED");
  if (input.action === "finalize" && account.status === "open") throw new Error("CONSUMPTION_ACCOUNT_OPEN");
  const reservation = stays.reservations.find(item => item.reference === input.reference);
  const room = rooms.find(item => item.id === account.room_id && item.number === account.room_number);
  if (!reservation || !["reserved", "booked", "contract"].includes(reservation.status)
    || reservation.currency !== "BRL" || !room?.stays_listing_id
    || room.stays_listing_id !== reservation.listingId) throw new Error("CONSUMPTION_LINK_UNVERIFIED");
  const reviewSnapshot = {
    reservation_external_id: reservation.externalId, reservation_reference: reservation.reference,
    source_version: account.version, source_total_cents: account.totals.total_cents,
    source_status: account.status,
    items: account.items.map(item => ({ id: item.id, category: item.category, description: item.description,
      quantity: item.quantity, totalCents: item.total_cents, serviceChargeCents: item.service_charge_cents })),
  };
  if (input.action === "link") {
    const listing = stays.listings.find(item => item.externalId === reservation.listingId);
    if (!listing) throw new Error("CONSUMPTION_LINK_UNVERIFIED");
    const chargeSnapshot = account.status === "open" || account.totals.total_cents === 0 ? null : {
      account_id: account.account_id, reservation_external_id: reservation.externalId,
      reservation_reference: reservation.reference, listing_name: listing.internalName,
      source_version: account.version, source_observed_at: account.updated_at,
      amount_cents: account.totals.total_cents, competence_date: reservation.checkOutDate,
      items: reviewSnapshot.items, source_reservation_external_id: account.reservation.stays_id,
      review_reason: "Conta e reserva conferidas no painel de consumo",
    };
    const { data, error } = await client.rpc("associate_consumption_account", {
      target_property: propertyId, target_account: input.accountId, expected_revision: input.expectedRevision,
      review_snapshot: reviewSnapshot, charge_snapshot: chargeSnapshot, actor_name: input.actor,
    });
    if (error || data === null) throw new Error(error?.message ?? "CONSUMPTION_REVIEW_FAILED");
    return Number(data);
  }
  const { data, error } = await client.rpc("review_consumption_account", {
    target_property: propertyId, target_account: input.accountId, action_name: input.action,
    expected_revision: input.expectedRevision, actor_name: input.actor,
    reason_text: "Conta conferida e recebimento integral conciliado", snapshot: reviewSnapshot,
  });
  if (error || !data) throw new Error(error?.message ?? "CONSUMPTION_REVIEW_FAILED");
  return Number(data);
}

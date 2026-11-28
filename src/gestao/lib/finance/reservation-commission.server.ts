import "server-only";
import { createClient } from "@supabase/supabase-js";
import { getStaysHospitalitySnapshot } from "@/gestao/lib/integrations/stays/stays-hospitality.server";
import { canonicalChannel } from "./reservation-receivables";
import { batchAmounts, otaChannels, type OtaChannel } from "./ota-batches";
import { listPriceBooks } from "./reservation-pricing.server";
import { priceBookSplit, pricingSourceKey, sourcePriceBook } from "./reservation-pricing";
import { commissionAuditReason, type CommissionInput, type ReservationCommission } from "./reservation-commission";

function client() {
  if (!process.env.SUPABASE_URL || !process.env.SUPABASE_SERVICE_ROLE_KEY) return null;
  return createClient(process.env.SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY,
    { db: { schema: "gestao" }, auth: { persistSession: false, autoRefreshToken: false } });
}
async function context() {
  const db = client();
  if (!db) throw new Error("COMMISSION_UNAVAILABLE");
  const { data, error } = await db.from("properties").select("id").eq("name", "Vila Corada").maybeSingle();
  if (error || !data?.id) throw new Error("COMMISSION_UNAVAILABLE");
  return { db, property: data.id as string };
}

export async function listReservationCommissions(ids: readonly string[]) {
  const commissions = new Map<string, ReservationCommission>();
  if (!ids.length) return { state: "connected" as const, commissions };
  try {
    const { db, property } = await context();
    for (let offset = 0; offset < ids.length; offset += 150) {
      const { data, error } = await db.from("reservation_commission_overrides")
        .select("reservation_external_id,channel,lodging_cents,commission_cents,revision")
        .eq("property_id", property).in("reservation_external_id", ids.slice(offset, offset + 150));
      if (error) throw error;
      for (const row of data ?? []) commissions.set(row.reservation_external_id, {
        channel: row.channel as OtaChannel, lodgingCents: Number(row.lodging_cents),
        commissionCents: Number(row.commission_cents), revision: row.revision,
      });
    }
    return { state: "connected" as const, commissions };
  } catch { return { state: "unavailable" as const, commissions: new Map<string, ReservationCommission>() }; }
}

export async function saveReservationCommission(reference: string, input: CommissionInput, actor: string) {
  const { db, property } = await context();
  const source = await getStaysHospitalitySnapshot();
  if (source.state !== "connected" || !source.complete) throw new Error("COMMISSION_UNAVAILABLE");
  const reservation = source.reservations.find(item => item.reference === reference);
  if (!reservation || reservation.currency !== "BRL" || !["reserved", "booked", "contract"].includes(reservation.status)) throw new Error("COMMISSION_RESERVATION_UNAVAILABLE");
  const channel = canonicalChannel(reservation.originName);
  if (!Object.hasOwn(otaChannels, channel ?? "")) throw new Error("COMMISSION_NOT_OTA");
  const prices = await listPriceBooks([reservation.externalId]);
  if (prices.state !== "connected") throw new Error("COMMISSION_UNAVAILABLE");
  const book = prices.books.get(reservation.externalId);
  if (book && book.sourceKey !== pricingSourceKey(reservation)) throw new Error("COMMISSION_PRICE_CHANGED");
  const split = priceBookSplit(book ?? sourcePriceBook(reservation));
  if (!split.otaEligible) throw new Error("COMMISSION_PRICE_UNAVAILABLE");
  try { batchAmounts(split.lodgingCents, input.commissionCents, channel as OtaChannel); }
  catch { throw new Error("INVALID_COMMISSION"); }
  const { data, error } = await db.rpc("save_reservation_commission", {
    target_property: property, reservation_key: reservation.externalId, channel_name: channel,
    lodging_amount: split.lodgingCents, commission_amount: input.commissionCents,
    expected_revision: input.expectedRevision, request_key: input.requestId,
    actor_name: actor, reason_text: commissionAuditReason(input),
  });
  if (error || !Number.isInteger(data)) {
    const known = ["COMMISSION_IN_BATCH", "COMMISSION_CONFLICT", "IDEMPOTENCY_CONFLICT", "INVALID_COMMISSION"];
    throw new Error(known.find(code => error?.message.includes(code)) ?? "COMMISSION_UNAVAILABLE");
  }
  return data as number;
}

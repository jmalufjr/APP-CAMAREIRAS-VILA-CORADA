import "server-only";
import { isDeepStrictEqual } from "node:util";
import { createClient } from "@supabase/supabase-js";
import { getStaysHospitalitySnapshot } from "@/gestao/lib/integrations/stays/stays-hospitality.server";
import { pricingSourceKey, sourcePriceBook, pricingTotal, type PriceItem } from "./reservation-pricing";
import { listPriceBooks } from "./reservation-pricing.server";
import { listStayCharges } from "./receipt-distributions.server";
import { staysChargeSnapshot } from "./receipt-distributions";
import type { ReclassificationInput } from "./reservation-reclassification";

export async function reclassifyReservationLine(reference: string, input: ReclassificationInput, actor: string) {
  if (!process.env.SUPABASE_URL || !process.env.SUPABASE_SERVICE_ROLE_KEY) throw new Error("PRICING_UNAVAILABLE");
  const client = createClient(process.env.SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY,
    { db: { schema: "gestao" }, auth: { persistSession: false, autoRefreshToken: false } });
  const { data: propertyRow, error: propertyError } = await client.from("properties").select("id").eq("name", "Vila Corada").single();
  if (propertyError || !propertyRow) throw new Error("PRICING_UNAVAILABLE");
  const property = propertyRow.id as string;
  const { data: previous, error: previousError } = await client.from("reservation_price_history")
    .select("request_payload,resulting_revision").eq("property_id", property).eq("request_id", input.requestId).maybeSingle();
  if (previousError) throw new Error("PRICING_UNAVAILABLE");
  if (previous) {
    const payload = previous.request_payload as { client_input?: unknown; actor?: string; reference?: string };
    if (!isDeepStrictEqual(payload.client_input, input) || payload.actor !== actor || payload.reference !== reference) throw new Error("IDEMPOTENCY_CONFLICT");
    return previous.resulting_revision as number;
  }

  const source = await getStaysHospitalitySnapshot();
  if (source.state !== "connected" || !source.complete) throw new Error("PRICING_UNAVAILABLE");
  const reservation = source.reservations.find(item => item.reference === reference);
  const listing = source.listings.find(item => item.externalId === reservation?.listingId);
  if (!reservation || !listing || pricingSourceKey(reservation) !== input.sourceKey
    || ["canceled", "blocked", "maintenance"].includes(reservation.status)) throw new Error("PRICING_SOURCE_CHANGED");
  const [stored, chargeRead] = await Promise.all([listPriceBooks([reservation.externalId]), listStayCharges(reservation.externalId)]);
  if (stored.state !== "connected" || chargeRead.state !== "connected") throw new Error("PRICING_UNAVAILABLE");
  const book = stored.books.get(reservation.externalId) ?? sourcePriceBook(reservation);
  if (book.revision !== input.expectedBookRevision || book.sourceKey !== input.sourceKey) throw new Error("PRICING_CONFLICT");
  const selected = input.source === "extra" ? book.items.find(item => item.id === input.itemId && item.kind === "extra") : null;
  const charge = input.source === "consumption" ? chargeRead.charges.find(item => item.id === input.itemId
    && item.source === "manual" && item.kind === "consumption" && item.status === "active") : null;
  if (input.source === "extra" && !selected) throw new Error("PRICING_CONFLICT");
  if (input.source === "consumption" && (!charge || charge.revision !== input.expectedChargeRevision)) throw new Error("DISTRIBUTION_CONFLICT");
  const imported = input.source === "extra" && input.targetImportedChargeId ? chargeRead.charges.find(item => item.id === input.targetImportedChargeId
    && item.source === "consumption_api" && item.kind === "consumption" && item.status === "active") : null;
  if (input.targetImportedChargeId && (!imported || imported.revision !== input.expectedImportedChargeRevision
    || imported.amountCents !== selected?.amountCents || imported.amountCents !== input.amountCents
    || !imported.sourceItems?.length)) throw new Error("CONSUMPTION_LINK_CONFLICT");
  if (input.source === "extra" && !imported && chargeRead.charges.some(item => item.source === "consumption_api"
    && item.kind === "consumption" && item.status === "active" && item.amountCents === selected?.amountCents
    && item.sourceItems?.length)) throw new Error("CONSUMPTION_DUPLICATE_REVIEW");
  const direction = input.source === "extra" ? "extra_to_consumption" : "consumption_to_extra";
  const newExtra: PriceItem = { id: `manual-extra-${input.requestId}`, kind: "extra", source: "manual",
    description: input.description, amountCents: input.amountCents, competenceDate: input.competenceDate };
  const items = selected ? book.items.filter(item => item.id !== selected.id) : [...book.items, newExtra];
  if (pricingTotal(items) < 0) throw new Error("INVALID_RECLASSIFICATION");
  const manual = charge ? { description: charge.description, amount_cents: charge.amountCents, competence_date: charge.competenceDate }
    : { description: input.description, amount_cents: input.amountCents, competence_date: input.competenceDate };
  const { data, error } = await client.rpc("reclassify_reservation_line_v2", {
    target_property: property, snapshot: { ...staysChargeSnapshot(reservation, listing.internalName, source.syncedAt), source_extra_items: sourcePriceBook(reservation).items.filter(item => item.kind === "extra") },
    expected_revision: book.revision, request_key: input.requestId, desired_items: items,
    target_charge: charge?.id ?? null, expected_charge_revision: charge?.revision ?? null,
    target_imported_charge: imported?.id ?? null, expected_imported_revision: imported?.revision ?? null,
    source_extra_item_id: selected?.id ?? null,
    manual_charge_snapshot: { reservation_external_id: reservation.externalId, reservation_reference: reservation.reference,
      listing_name: listing.internalName, ...manual }, direction, actor_name: actor, reason_text: input.reason, client_input: input,
  });
  if (error) throw new Error(error.message);
  return data as number;
}

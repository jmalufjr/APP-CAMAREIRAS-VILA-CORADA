import "server-only";
import { createClient } from "@supabase/supabase-js";
import { getStaysHospitalitySnapshot } from "@/gestao/lib/integrations/stays/stays-hospitality.server";
import { staysChargeSnapshot } from "./receipt-distributions";
import { pricingSourceKey, type PriceBook, type PricingInput } from "./reservation-pricing";

async function context() {
  if (!process.env.SUPABASE_URL || !process.env.SUPABASE_SERVICE_ROLE_KEY) throw new Error("PRICING_UNAVAILABLE");
  const client = createClient(process.env.SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY, { db: { schema: "gestao" }, auth: { persistSession: false, autoRefreshToken: false } });
  const { data, error } = await client.from("properties").select("id").eq("name", "Vila Corada").single();
  if (error || !data) throw new Error("PRICING_UNAVAILABLE");
  return { client, property: data.id as string };
}
export async function listPriceBooks(ids: readonly string[]) {
  try {
    if (!ids.length) return { state: "connected" as const, books: new Map<string, PriceBook>() };
    const { client, property } = await context();
    const books = new Map<string, PriceBook>();
    for (let offset = 0; offset < ids.length; offset += 150) {
      const { data, error } = await client.from("reservation_price_books").select("reservation_external_id,items,total_cents,revision,source_key,source_total_cents").eq("property_id", property).in("reservation_external_id", ids.slice(offset, offset + 150));
      if (error) throw error;
      for (const row of data ?? []) books.set(row.reservation_external_id, { items: row.items, totalCents: Number(row.total_cents), revision: row.revision, sourceKey: row.source_key, sourceTotalCents: Number(row.source_total_cents) });
    }
    return { state: "connected" as const, books };
  } catch { return { state: "unavailable" as const, books: new Map<string, PriceBook>() }; }
}
export async function savePriceBook(reference: string, input: PricingInput, actor: string) {
  const { client, property } = await context();
  const { data: previous, error: previousError } = await client.from("reservation_price_history").select("request_payload,resulting_revision").eq("property_id", property).eq("request_id", input.requestId).maybeSingle();
  if (previousError) throw new Error("PRICING_UNAVAILABLE");
  if (previous) {
    const { isDeepStrictEqual } = await import("node:util");
    if (!isDeepStrictEqual(previous.request_payload.client_input, JSON.parse(JSON.stringify(input))) || previous.request_payload.actor !== actor || previous.request_payload.reference !== reference) throw new Error("IDEMPOTENCY_CONFLICT");
    return previous.resulting_revision as number;
  }
  const source = await getStaysHospitalitySnapshot();
  if (source.state !== "connected" || !source.complete) throw new Error("PRICING_UNAVAILABLE");
  const reservation = source.reservations.find(r => r.reference === reference);
  const listing = source.listings.find(l => l.externalId === reservation?.listingId);
  if (!reservation || !listing || pricingSourceKey(reservation) !== input.sourceKey) throw new Error("PRICING_SOURCE_CHANGED");
  const { data, error } = await client.rpc("save_reservation_price_book", { target_property: property, snapshot: staysChargeSnapshot(reservation, listing.internalName, source.syncedAt), expected_revision: input.expectedRevision,
    request_key: input.requestId, desired_items: input.items, actor_name: actor, reason_text: input.reason, client_input: input });
  if (error) throw new Error(error.message);
  return data as number;
}

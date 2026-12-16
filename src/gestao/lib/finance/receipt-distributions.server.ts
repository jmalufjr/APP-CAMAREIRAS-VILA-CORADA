import "server-only";
import { createClient } from "@supabase/supabase-js";
import { getStaysHospitalitySnapshot } from "@/gestao/lib/integrations/stays/stays-hospitality.server";
import { increasesOtaLodging, staysChargeSnapshot, staysCollectionMode, type ConsumptionChargeItem, type DistributionInput, type DistributionState, type ImportedConsumptionEditInput, type ManualConsumptionInput, type StayCharge } from "./receipt-distributions";
import { getConsumptionAccount } from "@/gestao/lib/integrations/consumos/consumos-client.server";
import { batchDisplayTitle } from "./ota-batch-policy";
import { listConsumptionProducts } from "@/gestao/lib/integrations/consumos/consumption-raw-lines.server";
import { checkCorrectedItems, priceProductPicks, type CatalogProduct } from "./consumption-products";

/** Cardápio do aplicativo de consumo lido na hora: a tela escolhe, mas preço e nome valem os daqui. */
export async function consumptionCatalog(): Promise<CatalogProduct[]> {
  const result = await listConsumptionProducts();
  if (result.state !== "ready") throw new Error("PRODUCT_UNAVAILABLE");
  return result.products.map(product => ({ category: product.category, productId: product.productId, name: product.name,
    priceCents: product.priceCents, active: product.active, group: product.group }));
}

async function context() {
  if (!process.env.SUPABASE_URL || !process.env.SUPABASE_SERVICE_ROLE_KEY) throw new Error("SUPABASE_NOT_CONFIGURED");
  const client = createClient(process.env.SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY, { db: { schema: "gestao" }, auth: { autoRefreshToken: false, persistSession: false } });
  const { data, error } = await client.from("properties").select("id").eq("name", "Vila Corada").single();
  if (error || !data) throw new Error("SUPABASE_PROPERTY_UNAVAILABLE");
  return { client, property: data.id as string };
}
type ChargeRow = {
  id: string; reservation_external_id: string; reservation_reference: string; listing_name: string;
  kind: StayCharge["kind"]; description: string; collection_mode: StayCharge["collectionMode"];
  amount_cents: number | string; distributed_cents: number | string; competence_date: string; source_version: string | null;
  source: StayCharge["source"]; source_key: string; status: StayCharge["status"]; revision: number;
  source_amount_cents?: number | string | null; source_items?: ConsumptionChargeItem[] | null; local_items?: ConsumptionChargeItem[] | null;
};
function mapCharge(row: ChargeRow): StayCharge {
  return { id: row.id, reservationExternalId: row.reservation_external_id, reservationReference: row.reservation_reference,
    listingName: row.listing_name, kind: row.kind, description: row.description, collectionMode: row.collection_mode,
    amountCents: Number(row.amount_cents), distributedCents: Number(row.distributed_cents), competenceDate: row.competence_date, sourceVersion: row.source_version,
    source: row.source, sourceKey: row.source_key, status: row.status, revision: row.revision,
    sourceAmountCents: row.source_amount_cents == null ? null : Number(row.source_amount_cents),
    sourceItems: row.source_items ?? null, localItems: row.local_items ?? null };
}
const fail = (error: { message?: string; code?: string } | null) => { throw new Error(`${error?.code ?? ""}:${error?.message ?? "DISTRIBUTION_UNAVAILABLE"}`); };

export async function listStayCharges(reservationExternalId: string) {
  try {
    const { client, property } = await context();
    const { data, error } = await client.from("stay_charges").select("*").eq("property_id", property)
      .eq("reservation_external_id", reservationExternalId).order("created_at");
    if (error) return { state: "unavailable" as const };
    const charges = (data as ChargeRow[]).map(mapCharge);
    if (charges.length) {
      const { data: items, error: batchError } = await client.from("ota_settlement_items")
        .select("charge_id,source_cents,gross_cents,commission_cents,iss_cents,commission_confirmed,net_cents,batch:ota_settlement_batches(id,title,status,channel,automation_key)")
        .eq("property_id", property).eq("active", true).in("charge_id", charges.map(c => c.id));
      if (batchError) return { state: "unavailable" as const };
      for (const item of (items ?? []) as unknown as { charge_id: string; source_cents: number; gross_cents: number; commission_cents: number; iss_cents: number; commission_confirmed: boolean; net_cents: number; batch: { id: string; title: string; status: "open" | "received"; channel: string; automation_key: string | null } }[]) {
        const charge = charges.find(c => c.id === item.charge_id);
        if (charge) charge.settlement = { batchId: item.batch.id, title: batchDisplayTitle(item.batch.title, item.batch.automation_key), status: item.batch.status, channel: item.batch.channel,
          sourceCents: Number(item.source_cents), grossCents: Number(item.gross_cents), commissionCents: Number(item.commission_cents), issCents: Number(item.iss_cents), netCents: Number(item.net_cents), commissionConfirmed: item.commission_confirmed };
      }
    }
    return { state: "connected" as const, charges };
  } catch { return { state: "unavailable" as const }; }
}

/** Existing direct balances remain selectable even when Stays no longer permits preparing a new charge. */
export async function listExistingStayChargesByReference(reference: string) {
  try {
    const { client, property } = await context();
    const { data, error } = await client.from("stay_charges").select("*").eq("property_id", property)
      .eq("reservation_reference", reference).eq("status", "active");
    if (error) return { state: "unavailable" as const, charges: [] as StayCharge[] };
    return { state: "connected" as const, charges: (data as ChargeRow[]).map(mapCharge) };
  } catch { return { state: "unavailable" as const, charges: [] as StayCharge[] }; }
}

/** Complete property-scoped index for the distribution picker, including balances outside today's Stays window. */
export async function listAllPendingDirectStayCharges() {
  try {
    const { client, property } = await context();
    const pending = new Map<string, { reference: string; pendingCents: number }>();
    const pageSize = 500;
    for (let offset = 0; ; offset += pageSize) {
      const { data, error, count } = await client.from("stay_charges")
        .select("id,reservation_external_id,reservation_reference,amount_cents,distributed_cents", { count: "exact" })
        .eq("property_id", property).eq("status", "active").eq("collection_mode", "direct")
        .order("id").range(offset, offset + pageSize - 1);
      if (error || count === null || !data) throw error ?? new Error("CHARGES_INCOMPLETE");
      for (const row of data) {
        const balance = Number(row.amount_cents) - Number(row.distributed_cents);
        if (!Number.isSafeInteger(balance)) throw new Error("CHARGE_BALANCE_INVALID");
        if (balance <= 0) continue;
        const previous = pending.get(row.reservation_external_id);
        if (previous && previous.reference !== row.reservation_reference) throw new Error("RESERVATION_REFERENCE_CONFLICT");
        const total = (previous?.pendingCents ?? 0) + balance;
        if (!Number.isSafeInteger(total)) throw new Error("CHARGE_BALANCE_INVALID");
        pending.set(row.reservation_external_id, { reference: row.reservation_reference, pendingCents: total });
      }
      if (offset + data.length >= count) break;
      if (data.length !== pageSize) throw new Error("CHARGES_INCOMPLETE");
    }
    return { state: "connected" as const, pending };
  } catch { return { state: "unavailable" as const, pending: new Map<string, { reference: string; pendingCents: number }>() }; }
}

/** One scoped read for the visible reservation cards; never fetch per card. */
export async function listVisibleStayCharges(reservationExternalIds: readonly string[]) {
  const ids = [...new Set(reservationExternalIds)];
  if (!ids.length) return { state: "connected" as const, charges: new Map<string, StayCharge[]>() };
  try {
    const { client, property } = await context();
    const chargePages = await Promise.all(Array.from({ length: Math.ceil(ids.length / 100) }, (_, page) =>
      client.from("stay_charges").select("*", { count: "exact" }).eq("property_id", property)
        .eq("status", "active").in("reservation_external_id", ids.slice(page * 100, (page + 1) * 100))));
    if (chargePages.some(page => page.error || page.count !== page.data?.length)) throw new Error("CHARGES_INCOMPLETE");
    const charges = chargePages.flatMap(page => (page.data as ChargeRow[]).map(mapCharge));
    if (charges.length) {
      const itemPages = await Promise.all(Array.from({ length: Math.ceil(charges.length / 100) }, (_, page) =>
        client.from("ota_settlement_items")
          .select("charge_id,source_cents,gross_cents,commission_cents,iss_cents,commission_confirmed,net_cents,batch:ota_settlement_batches(id,title,status,channel,automation_key)", { count: "exact" })
          .eq("property_id", property).eq("active", true).in("charge_id", charges.slice(page * 100, (page + 1) * 100).map(charge => charge.id))));
      if (itemPages.some(page => page.error || page.count !== page.data?.length)) throw new Error("BATCH_ITEMS_INCOMPLETE");
      const byId = new Map(charges.map(charge => [charge.id, charge]));
      for (const item of itemPages.flatMap(page => page.data ?? []) as unknown as { charge_id: string; source_cents: number; gross_cents: number; commission_cents: number; iss_cents: number; commission_confirmed: boolean; net_cents: number; batch: { id: string; title: string; status: "open" | "received"; channel: string; automation_key: string | null } }[]) {
        const charge = byId.get(item.charge_id);
        if (charge) charge.settlement = { batchId: item.batch.id, title: batchDisplayTitle(item.batch.title, item.batch.automation_key), status: item.batch.status,
          channel: item.batch.channel, sourceCents: Number(item.source_cents), grossCents: Number(item.gross_cents),
          commissionCents: Number(item.commission_cents), issCents: Number(item.iss_cents), netCents: Number(item.net_cents), commissionConfirmed: item.commission_confirmed };
      }
    }
    const grouped = new Map<string, StayCharge[]>();
    for (const charge of charges) grouped.set(charge.reservationExternalId, [...(grouped.get(charge.reservationExternalId) ?? []), charge]);
    return { state: "connected" as const, charges: grouped };
  } catch { return { state: "unavailable" as const, charges: new Map<string, StayCharge[]>() }; }
}

export async function prepareReservationCharge(reference: string, actor: string) {
  // Caller only supplies a scoped reference, never a client-provided price or identity.
  const result = await getStaysHospitalitySnapshot();
  if (result.state !== "connected" || !result.complete) throw new Error("CHARGE_UNAVAILABLE");
  const reservation = result.reservations.find(item => item.reference === reference);
  if (!reservation) throw new Error("CHARGE_UNAVAILABLE");
  const listing = result.listings.find(item => item.externalId === reservation.listingId);
  if (!listing) throw new Error("CHARGE_UNAVAILABLE");
  const snapshot = staysChargeSnapshot(reservation, listing.internalName, result.syncedAt);
  const { client, property } = await context();
  const { data: id, error } = await client.rpc("prepare_stays_charge", { target_property: property, snapshot, actor_name: actor });
  if (error || !id) fail(error);
  const { data, error: readError } = await client.from("stay_charges").select("*").eq("property_id", property).eq("id", id).single();
  if (readError || !data) fail(readError);
  return mapCharge(data as ChargeRow);
}

export async function getReceiptDistribution(id: string): Promise<DistributionState> {
  const { client, property } = await context();
  const { data: receipt, error } = await client.from("financial_receipts")
    .select("id, receipt_code, amount_cents, distribution_version, status").eq("property_id", property).eq("id", id).single();
  if (error || !receipt) fail(error);
  const { data, error: itemsError } = await client.from("receipt_distributions")
    .select("amount_cents, charge:stay_charges(*)").eq("property_id", property).eq("receipt_id", id).eq("status", "active").order("created_at");
  if (itemsError) fail(itemsError);
  const items = data as unknown as { amount_cents: number | string; charge: ChargeRow }[];
  return { receiptId: receipt!.id, receiptCode: receipt!.receipt_code, amountCents: Number(receipt!.amount_cents),
    version: receipt!.distribution_version, cancelled: receipt!.status === "cancelled",
    items: items.map(item => ({ amountCents: Number(item.amount_cents), charge: mapCharge(item.charge) })) };
}

export async function replaceReceiptDistributions(id: string, input: DistributionInput, actor: string) {
  const { client, property } = await context();
  if (input.items.length) {
    const [chargeResult, activeResult] = await Promise.all([
      client.from("stay_charges").select("*").eq("property_id", property).in("id", input.items.map(item => item.chargeId)),
      client.from("receipt_distributions").select("charge_id,amount_cents").eq("property_id", property).eq("receipt_id", id).eq("status", "active"),
    ]);
    if (chargeResult.error || activeResult.error) fail(chargeResult.error ?? activeResult.error);
    const existing = new Map((activeResult.data ?? []).map(item => [item.charge_id, Number(item.amount_cents)]));
    if ((chargeResult.data as ChargeRow[]).some(charge => charge.kind === "lodging" && charge.collection_mode === "unknown"
      && input.items.some(item => item.chargeId === charge.id && item.amountCents > (existing.get(charge.id) ?? 0))))
      throw new Error("LODGING_CHANNEL_UNVERIFIED");
    if ((chargeResult.data as ChargeRow[]).some(charge => increasesOtaLodging({ id: charge.id, kind: charge.kind, collectionMode: charge.collection_mode },
      input.items, existing.get(charge.id) ?? 0))) throw new Error("OTA_LODGING_REQUIRES_BATCH");
    const increases = (chargeResult.data as ChargeRow[]).filter(charge => charge.source === "stays"
      && input.items.some(item => item.chargeId === charge.id && item.amountCents > (existing.get(charge.id) ?? 0)));
    if (increases.length) {
      // One scoped, complete source snapshot, not one expensive detail/payment read per destination.
      const source = await getStaysHospitalitySnapshot();
      if (source.state !== "connected" || !source.complete) throw new Error("CHARGE_UNAVAILABLE");
      for (const charge of increases) {
        const reservation = source.reservations.find(item => item.externalId === charge.reservation_external_id);
        const listing = source.listings.find(item => item.externalId === reservation?.listingId);
        if (!reservation || !listing) throw new Error("CHARGE_UNAVAILABLE");
        if (charge.kind === "lodging") {
          const mode = staysCollectionMode(reservation.originName);
          if (mode === "ota") throw new Error("OTA_LODGING_REQUIRES_BATCH");
          if (mode === "unknown") throw new Error("LODGING_CHANNEL_UNVERIFIED");
        }
        const { error } = await client.rpc("prepare_stays_charge", { target_property: property,
          snapshot: staysChargeSnapshot(reservation, listing.internalName, source.syncedAt), actor_name: actor });
        if (error) fail(error);
      }
    }
  }
  const { data, error } = await client.rpc("replace_receipt_distributions", {
    target_property: property, target_receipt: id, expected_version: input.expectedVersion,
    request_key: input.requestId, desired_items: input.items.map(item => ({ charge_id: item.chargeId, amount_cents: item.amountCents })),
    actor_name: actor, reason_text: input.reason,
  });
  if (error) fail(error);
  return data as number;
}

export async function saveManualConsumption(reference: string, input: ManualConsumptionInput, actor: string) {
  const result = await getStaysHospitalitySnapshot();
  if (result.state !== "connected" || !result.complete) throw new Error("CHARGE_UNAVAILABLE");
  const reservation = result.reservations.find(item => item.reference === reference);
  if (!reservation) throw new Error("CHARGE_UNAVAILABLE");
  const listing = result.listings.find(item => item.externalId === reservation.listingId);
  if (!listing || ["blocked", "maintenance"].includes(reservation.status)
    || (!input.chargeId && reservation.status === "canceled")) throw new Error("CHARGE_UNAVAILABLE");
  // Ao lançar ou editar: os produtos do cardápio, com o preço de hoje. Na exclusão, a cobrança fica como está.
  const { client, property } = await context();
  let priced: { items: ConsumptionChargeItem[]; amountCents: number; description: string } | null = null;
  if (!input.cancel) {
    // Na edição, o preço já gravado de cada produto continua valendo (editar só a data não reprecifica).
    let saved: ConsumptionChargeItem[] | null = null;
    if (input.chargeId) {
      const { data: current, error: currentError } = await client.from("stay_charges").select("local_items")
        .eq("property_id", property).eq("id", input.chargeId).eq("source", "manual").maybeSingle();
      if (currentError) fail(currentError);
      saved = Array.isArray(current?.local_items) ? current.local_items as ConsumptionChargeItem[] : null;
    }
    const result = priceProductPicks(input.items, await consumptionCatalog(), saved);
    if (!result.ok) throw new Error(result.code);
    priced = result;
  }
  const { data, error } = await client.rpc("save_manual_consumption", {
    target_property: property, target_charge: input.chargeId, expected_revision: input.expectedRevision,
    request_key: input.requestId, cancel_charge: input.cancel, actor_name: actor,
    snapshot: { reservation_external_id: reservation.externalId, reservation_reference: reservation.reference,
      listing_name: listing.internalName, description: priced?.description ?? input.description, amount_cents: priced?.amountCents ?? input.amountCents,
      competence_date: input.competenceDate, ...(priced ? { items: priced.items } : {}) },
  });
  if (error) fail(error);
  // Banco sem o 06-gestao-consumo-produtos.sql ignora os produtos sem avisar: confere e avisa alto.
  if (priced) {
    const { data: saved } = await client.from("stay_charges").select("local_items").eq("property_id", property).eq("id", data as string).maybeSingle();
    if (!Array.isArray(saved?.local_items) || !saved.local_items.length) throw new Error("MIGRATION_REQUIRED_PRODUCTS");
  }
  return data as string;
}

/** Local corrections never write to the consumption app. The database RPC checks revision, scope, and distributed balance. */
export async function saveImportedConsumptionEdit(reference: string, input: ImportedConsumptionEditInput, actor: string) {
  const { client, property } = await context();
  const { data: charge, error: chargeError } = await client.from("stay_charges")
    .select("id,source_key,source_version,source_amount_cents,source_items,local_items").eq("property_id", property)
    .eq("reservation_reference", reference).eq("source", "consumption_api").eq("status", "active")
    .eq("id", input.chargeId).single();
  if (chargeError || !charge) throw new Error("CHARGE_UNAVAILABLE");
  let sourceItems = charge.source_items as ConsumptionChargeItem[] | null;
  if (!sourceItems) {
    const accountId = String(charge.source_key).replace(/^consumption-account:/, "");
    const account = await getConsumptionAccount(accountId);
    if (!account || String(account.version) !== String(charge.source_version)
      || account.totals.total_cents !== Number(charge.source_amount_cents)) throw new Error("CONSUMPTION_SOURCE_CHANGED");
    sourceItems = account.items.map(item => ({ id: item.id, category: item.category, description: item.description,
      quantity: item.quantity, totalCents: item.total_cents, serviceChargeCents: item.service_charge_cents }));
  }
  // Só produtos do cardápio (03/12/2026): item novo ou mudado com o preço do cardápio ou o que a conta original cobrou.
  const checked = checkCorrectedItems(input.items, sourceItems, await consumptionCatalog(),
    Array.isArray(charge.local_items) ? charge.local_items as ConsumptionChargeItem[] : null);
  if (!checked.ok) throw new Error(checked.code);
  const items = checked.items;
  const { data, error } = await client.rpc("save_imported_consumption_adjustment", {
    target_property: property, target_charge: input.chargeId, expected_revision: input.expectedRevision,
    request_key: input.requestId, reservation_reference_text: reference, actor_name: actor,
    adjustment: { items, source_items: sourceItems, competence_date: input.competenceDate, reason: input.reason },
  });
  if (error || !data) fail(error);
  return data as string;
}

/** Legacy imported charges have no saved item snapshot; load only when the operator opens that account. */
export async function getImportedConsumptionSourceItems(reference: string, chargeId: string) {
  const { client, property } = await context();
  const { data: charge, error } = await client.from("stay_charges")
    .select("source_key,source_version,source_amount_cents,source_items").eq("property_id", property)
    .eq("reservation_reference", reference).eq("source", "consumption_api").eq("status", "active")
    .eq("id", chargeId).single();
  if (error || !charge) throw new Error("CHARGE_UNAVAILABLE");
  if (charge.source_items) return charge.source_items as ConsumptionChargeItem[];
  const accountId = String(charge.source_key).match(/^consumption-account:([0-9a-f-]{36})$/i)?.[1];
  const account = accountId ? await getConsumptionAccount(accountId) : null;
  if (!account || String(account.version) !== String(charge.source_version)
    || account.totals.total_cents !== Number(charge.source_amount_cents)) throw new Error("CONSUMPTION_SOURCE_CHANGED");
  return account.items.map(item => ({ id: item.id, category: item.category, description: item.description,
    quantity: item.quantity, totalCents: item.total_cents, serviceChargeCents: item.service_charge_cents }));
}

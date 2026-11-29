import type { StaysReservationCore } from "@/gestao/lib/integrations/stays/stays-contract";
import { canonicalChannel } from "./reservation-receivables";
import { pricingSourceKey } from "./reservation-pricing";

export type StayCharge = {
  id: string; reservationExternalId: string; reservationReference: string; listingName: string;
  kind: "lodging" | "extra" | "consumption"; description: string; collectionMode: "direct" | "ota" | "unknown";
  amountCents: number; distributedCents: number; competenceDate: string; sourceVersion: string | null;
  source: "stays" | "manual" | "consumption_api"; sourceKey?: string; status: "active" | "cancelled"; revision: number;
  sourceAmountCents?: number | null; sourceItems?: ConsumptionChargeItem[] | null; localItems?: ConsumptionChargeItem[] | null;
  settlement?: { batchId: string; title: string; status: "open" | "received"; channel?: string; sourceCents: number; grossCents: number; commissionCents: number; netCents: number; commissionConfirmed?: boolean };
};
export type ConsumptionChargeItem = { id: string; category: "minibar" | "pool_bar"; description: string; quantity: number; totalCents: number; serviceChargeCents?: number };
export type ImportedConsumptionEditInput = { chargeId: string; expectedRevision: number; requestId: string;
  competenceDate: string; reason: string; items: ConsumptionChargeItem[] };
export function parseImportedConsumptionEditInput(value: unknown): ImportedConsumptionEditInput | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const row = value as Record<string, unknown>;
  if (!isUuid(row.chargeId) || !isUuid(row.requestId) || !Number.isSafeInteger(row.expectedRevision) || Number(row.expectedRevision) < 0
    || typeof row.reason !== "string" || row.reason.trim().length < 10 || row.reason.trim().length > 300
    || typeof row.competenceDate !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(row.competenceDate)
    || !Array.isArray(row.items) || row.items.length < 1 || row.items.length > 200) return null;
  const date = new Date(`${row.competenceDate}T12:00:00Z`);
  if (!Number.isFinite(date.getTime()) || date.toISOString().slice(0, 10) !== row.competenceDate) return null;
  const ids = new Set<string>(); let total = 0;
  const items: ConsumptionChargeItem[] = [];
  for (const raw of row.items) {
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
    const item = raw as Record<string, unknown>;
    if (typeof item.id !== "string" || item.id.length < 1 || item.id.length > 120 || ids.has(item.id)
      || !["minibar", "pool_bar"].includes(String(item.category))
      || typeof item.description !== "string" || item.description.trim().length < 1 || item.description.trim().length > 200
      || !Number.isSafeInteger(item.quantity) || Number(item.quantity) < 1 || Number(item.quantity) > 100000
      || !Number.isSafeInteger(item.totalCents) || Number(item.totalCents) < 0) return null;
    ids.add(item.id); total += Number(item.totalCents);
    if (!Number.isSafeInteger(total) || total > 9007199254740991) return null;
    items.push({ id: item.id, category: item.category as ConsumptionChargeItem["category"],
      description: item.description.trim(), quantity: Number(item.quantity), totalCents: Number(item.totalCents) });
  }
  if (total < 1) return null;
  return { chargeId: row.chargeId, expectedRevision: Number(row.expectedRevision), requestId: row.requestId,
    competenceDate: row.competenceDate, reason: row.reason.trim(), items };
}
export type ReceiptDistribution = { charge: StayCharge; amountCents: number };
export type DistributionState = {
  receiptId: string; receiptCode: string; amountCents: number; version: number;
  cancelled: boolean; items: ReceiptDistribution[];
};
export type DistributionInput = {
  expectedVersion: number; requestId: string; items: { chargeId: string; amountCents: number }[]; reason: string;
};
export const isUuid = (value: unknown): value is string => typeof value === "string" && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value);
/** Um produto de um consumo lançado à mão: escolhido da lista real do frigobar e do bar, com quantidade e preço. */
export type ManualConsumptionItemInput = { category: ConsumptionChargeItem["category"]; productId: string; description: string; quantity: number; unitPriceCents: number };
export type ManualConsumptionInput = {
  chargeId: string | null; expectedRevision: number | null; requestId: string;
  description: string; amountCents: number; competenceDate: string; cancel: boolean;
  /**
   * Produtos do consumo (opcional). Quando vêm, o total calculado (quantidade x preço) tem de ser o valor do
   * lançamento. Seguem para o banco no formato dos itens da cobrança (manualConsumptionChargeItems).
   */
  items?: ManualConsumptionItemInput[] | null;
};
/** Os produtos informados, no formato em que os itens de consumo ficam gravados na cobrança (id "categoria:produto"). */
export function manualConsumptionChargeItems(items: readonly ManualConsumptionItemInput[]): ConsumptionChargeItem[] {
  return items.map(item => ({ id: `${item.category}:${item.productId}`, category: item.category, description: item.description,
    quantity: item.quantity, totalCents: item.quantity * item.unitPriceCents }));
}
/** Produtos de um consumo lançado à mão: null = fora do formato, repetidos ou com soma diferente do valor do lançamento. */
function parseManualConsumptionItems(value: unknown, amountCents: number): ManualConsumptionItemInput[] | null {
  if (!Array.isArray(value) || value.length < 1 || value.length > 200) return null;
  const seen = new Set<string>(); const items: ManualConsumptionItemInput[] = []; let total = 0;
  for (const raw of value) {
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
    const item = raw as Record<string, unknown>;
    if (!["minibar", "pool_bar"].includes(String(item.category)) || !isUuid(item.productId)
      || typeof item.description !== "string" || item.description.trim().length < 1 || item.description.trim().length > 200
      || !Number.isSafeInteger(item.quantity) || Number(item.quantity) < 1 || Number(item.quantity) > 100000
      || !Number.isSafeInteger(item.unitPriceCents) || Number(item.unitPriceCents) < 1) return null;
    const key = `${item.category}:${item.productId.toLowerCase()}:${item.unitPriceCents}`;
    if (seen.has(key)) return null;
    seen.add(key); total += Number(item.quantity) * Number(item.unitPriceCents);
    if (!Number.isSafeInteger(total)) return null;
    items.push({ category: item.category as ConsumptionChargeItem["category"], productId: item.productId.toLowerCase(),
      description: item.description.trim(), quantity: Number(item.quantity), unitPriceCents: Number(item.unitPriceCents) });
  }
  return total === amountCents ? items : null;
}
export function parseManualConsumptionInput(value: unknown): ManualConsumptionInput | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const row = value as Record<string, unknown>;
  if (!isUuid(row.requestId) || (row.chargeId !== null && !isUuid(row.chargeId))
    || (row.chargeId !== null && (!Number.isSafeInteger(row.expectedRevision) || Number(row.expectedRevision) < 0))
    || typeof row.description !== "string" || row.description.trim().length < 1 || row.description.trim().length > 200
    || !Number.isSafeInteger(row.amountCents) || Number(row.amountCents) <= 0 || typeof row.cancel !== "boolean"
    || (row.cancel && !row.chargeId) || typeof row.competenceDate !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(row.competenceDate)) return null;
  const parsed = new Date(`${row.competenceDate}T12:00:00Z`);
  if (!Number.isFinite(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== row.competenceDate) return null;
  // Produtos (opcional): com eles, o valor do lançamento é a soma calculada de quantidade x preço.
  const items = row.items === undefined || row.items === null ? null : parseManualConsumptionItems(row.items, Number(row.amountCents));
  if (row.items !== undefined && row.items !== null && (!items || row.cancel)) return null;
  return { chargeId: row.chargeId, expectedRevision: row.chargeId ? Number(row.expectedRevision) : null, requestId: row.requestId,
    description: row.description.trim(), amountCents: Number(row.amountCents), competenceDate: row.competenceDate, cancel: row.cancel,
    ...(items ? { items } : {}) };
}
export function parseDistributionInput(value: unknown): DistributionInput | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const row = value as Record<string, unknown>;
  if (!Number.isSafeInteger(row.expectedVersion) || Number(row.expectedVersion) < 0 || !isUuid(row.requestId)
    || !Array.isArray(row.items) || row.items.length > 50 || typeof row.reason !== "string"
    || row.reason.trim().length < 3 || row.reason.trim().length > 300) return null;
  const items: DistributionInput["items"] = [];
  const unique = new Set<string>();
  let total = 0;
  for (const item of row.items) {
    if (!item || typeof item !== "object" || !isUuid(item.chargeId) || !Number.isSafeInteger(item.amountCents) || item.amountCents <= 0) return null;
    const chargeId = item.chargeId.toLowerCase();
    if (unique.has(chargeId)) return null;
    unique.add(chargeId); total += item.amountCents;
    if (!Number.isSafeInteger(total)) return null;
    items.push({ chargeId, amountCents: item.amountCents });
  }
  return { expectedVersion: Number(row.expectedVersion), requestId: row.requestId, items, reason: row.reason.trim() };
}

/** Payment events do not create charges; Stays extras partition the original total. */
export function staysCollectionMode(originName: string | null): StayCharge["collectionMode"] {
  // Operational rule confirmed by the property: no Stays partner means a direct sale.
  if (!originName?.trim()) return "direct";
  const channel = canonicalChannel(originName);
  return ["booking", "airbnb", "expedia", "decolar"].includes(channel) ? "ota" : ["direct", "site"].includes(channel) ? "direct" : "unknown";
}
export function staysChargeSnapshot(reservation: StaysReservationCore, listingName: string, observedAt: string) {
  if (!Number.isSafeInteger(reservation.grossCents) || reservation.grossCents <= 0 || reservation.currency !== "BRL"
    || !["reserved", "booked", "contract"].includes(reservation.status)) throw new Error("CHARGE_UNAVAILABLE");
  return {
    reservation_external_id: reservation.externalId, reservation_reference: reservation.reference, listing_name: listingName,
    kind: "lodging", source: "stays", source_key: `reservation:${reservation.externalId}`,
    source_version: reservation.contentVersion, source_observed_at: observedAt,
    price_source_key: pricingSourceKey(reservation),
    description: "Reserva Stays · hospedagem", amount_cents: reservation.grossCents,
    lodging_cents: reservation.hostingCents, extras_cents: reservation.extrasCents,
    collection_mode: staysCollectionMode(reservation.originName),
    competence_date: reservation.checkOutDate,
  };
}

export function distributionBalance(totalCents: number, items: readonly { amountCents: number }[]) {
  const distributedCents = items.reduce((sum, item) => sum + item.amountCents, 0);
  return { distributedCents, remainingCents: totalCents - distributedCents };
}

export function chargeBalance(charge: Pick<StayCharge, "amountCents" | "distributedCents" | "collectionMode">) {
  const remainingCents = charge.amountCents - charge.distributedCents;
  return { remainingCents, status: charge.collectionMode !== "direct" ? "awaiting_settlement" as const
    : remainingCents === 0 ? "paid" as const : charge.distributedCents > 0 ? "partial" as const : "pending" as const };
}

/** OTA lodging must be settled through a batch; direct consumption stays allocatable. */
export function increasesOtaLodging(charge: Pick<StayCharge, "id" | "kind" | "collectionMode">,
  desired: readonly { chargeId: string; amountCents: number }[], existingCents: number) {
  return charge.kind === "lodging" && charge.collectionMode === "ota"
    && desired.some(item => item.chargeId === charge.id && item.amountCents > existingCents);
}

export function distributionErrorMessage(code: string) {
  if (/LODGING_CHANNEL_UNVERIFIED/.test(code)) return "A Stays não informou a origem desta hospedagem. Confira se o recebimento é direto ou por OTA antes de distribuir.";
  if (/CONSUMPTION_SOURCE_CHANGED/.test(code)) return "A conta de consumo mudou no app. Revise-a na página Consumo antes de corrigir os itens aqui.";
  if (/CONSUMPTION_ADJUSTMENT_CONFLICT/.test(code)) return "Esta cobrança mudou. Atualize a reserva antes de salvar a correção.";
  if (/CONSUMPTION_ITEMS_INVALID/.test(code)) return "Revise os itens e valores do consumo. O total precisa ser positivo e corresponder à soma dos itens.";
  if (/OTA_LODGING_REQUIRES_BATCH/.test(code)) return "Hospedagem de OTA é quitada pelo lote. Distribua diretamente apenas extras e consumo desta reserva.";
  if (/CHARGE_COMPOSITION_UNAVAILABLE/.test(code)) return "A Stays não separou hospedagem e extras desta reserva. Confira os valores antes de criar cobranças ou lote.";
  if (/PRICING_SOURCE_CHANGED/.test(code)) return "A composição da Stays mudou após um ajuste local. Confira e salve os valores dentro da reserva antes de distribuir.";
  if (/BATCH_LOCKED/.test(code)) return "Esta reserva ou entrada está vinculada a um lote. Gerencie a composição e desfaça a baixa pela página Lotes.";
  if (/DISTRIBUTION_CONFLICT|IDEMPOTENCY_CONFLICT/.test(code)) return "Este recebimento mudou. Feche e abra a distribuição para carregar os dados atuais.";
  if (/CHARGE_OVERDISTRIBUTED|CHARGE_BELOW_DISTRIBUTED/.test(code)) return "O valor excede o saldo da cobrança. Atualize a reserva e revise as distribuições existentes.";
  if (/RECEIPT_OVERDISTRIBUTED/.test(code)) return "A soma distribuída não pode ultrapassar o valor recebido.";
  if (/cancelled_receipt_distribution_check/.test(code)) return "Retire as distribuições antes de excluir esta entrada. O histórico será preservado.";
  if (/receipt_distribution_amount_check/.test(code)) return "O valor recebido não pode ficar abaixo do valor distribuído. Revise as distribuições primeiro.";
  if (/RECEIPT_CANCELLED/.test(code)) return "Esta entrada foi cancelada e não pode ser distribuída.";
  if (/STALE_CHARGE_SNAPSHOT/.test(code)) return "A Stays está atualizando esta reserva. Tente novamente antes de distribuir novos valores.";
  if (/CHARGE_UNAVAILABLE/.test(code)) return "A reserva não tem uma cobrança válida em reais ou não está ativa.";
  if (/MIGRATION_REQUIRED|42P01|42703|PGRST202/.test(code)) return "A distribuição aguarda a atualização do banco de dados. Nenhum valor foi alterado.";
  return "Não foi possível atualizar a distribuição. Tente novamente; nenhum recebimento será duplicado.";
}

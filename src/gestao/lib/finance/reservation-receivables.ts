import type { StaysReceivable } from "../integrations/stays/stays-receivables";

export const receivablePaymentMethods = {
  pix: "Pix",
  cash: "Dinheiro",
  bank_transfer: "Transferência bancária",
  credit_card: "Cartão de crédito",
  debit_card: "Cartão de débito",
  payment_link: "Link de pagamento",
  ota: "Pagamento à OTA",
  other: "Outro",
} as const;
export type ReceivablePaymentMethod = keyof typeof receivablePaymentMethods;

export const receivableStatuses = {
  projected: "Previsto",
  awaiting_event: "Aguardando confirmação",
  awaiting_payout: "Aguardando repasse",
  partially_settled: "Liquidado parcialmente",
  settled: "Liquidado",
  overdue: "Em atraso",
  cancelled: "Cancelado",
  reversed: "Estornado",
  divergent: "Divergente",
} as const;

export const receivableChannels = {
  direct: "Direta",
  site: "Site próprio",
  booking: "Booking.com",
  airbnb: "Airbnb",
  decolar: "Decolar",
  expedia: "Expedia",
  other: "Outro canal",
} as const;

export const platformStatuses = {
  pending: "Aguardando plataforma",
  confirmed: "Confirmado pela plataforma",
  cancelled: "Cancelado na plataforma",
  unavailable: "Não informado",
} as const;

export const dataQualityLabels = {
  complete: "Dados completos",
  commission_pending: "Comissão pendente",
  date_pending: "Data pendente",
  link_pending: "Vínculo pendente",
  review_required: "Revisão necessária",
} as const;

export type ReceivableStatus = keyof typeof receivableStatuses;
export type ReceivableChannel = keyof typeof receivableChannels;
export type PlatformStatus = keyof typeof platformStatuses;
export type ReceivableDataQuality = keyof typeof dataQualityLabels;
export type ReceivableSource = "manual" | "stays" | "legacy";
export type ExpectedPaymentSource = "policy" | "stays" | "manual" | "extranet";

export type ReservationReceivable = {
  id: string;
  transactionCode: string | null;
  legacyTransactionId: string | null;
  reservationExternalId: string;
  reservationReference: string;
  listingExternalId: string;
  listingName: string;
  guestName: string | null;
  channel: ReceivableChannel;
  paymentMethod?: ReceivablePaymentMethod | null;
  nature: "direct_charge" | "ota_charge" | "adjustment" | "reversal";
  grossCents: number;
  commissionCents: number | null;
  deductionCents: number;
  adjustmentCents: number;
  netExpectedCents: number | null;
  platformConfirmedCents: number;
  openCents: number | null;
  competenceDate: string;
  expectedPaymentDateImported: string | null;
  expectedPaymentDate: string | null;
  expectedPaymentWindowEnd: string | null;
  expectedPaymentSource: ExpectedPaymentSource;
  platformEventDate: string | null;
  platformStatus: PlatformStatus;
  source: ReceivableSource;
  sourceKey: string;
  sourceExternalId: string | null;
  sourceStatus: string | null;
  commissionSource: "stays" | "manual" | "unavailable" | "not_applicable";
  dataQuality: ReceivableDataQuality;
  status: ReceivableStatus;
  createdAt: string;
  updatedAt: string;
};

export type ReceivableHistory = {
  id: string;
  entityType: "receivable" | "financial_receipt";
  entityId: string;
  action: "created" | "updated" | "cancelled" | "reversed" | "reopened" | "allocated" | "reconciled";
  actor: string | null;
  reason: string | null;
  occurredAt: string;
};

export type ReceivableEditInput = {
  paymentMethod?: ReceivablePaymentMethod | null;
  grossCents: number;
  commissionCents: number | null;
  deductionCents: number;
  adjustmentCents: number;
  competenceDate: string;
  expectedPaymentDate: string | null;
  expectedPaymentWindowEnd: string | null;
  platformEventDate: string | null;
  platformStatus: PlatformStatus;
  status: ReceivableStatus;
  reason: string;
};

export type ReceivableCreateInput = ReceivableEditInput & { channel: ReceivableChannel };

const datePattern = /^\d{4}-\d{2}-\d{2}$/;
const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export function isUuid(value: unknown): value is string {
  return typeof value === "string" && uuidPattern.test(value);
}

function nullableDate(value: unknown) {
  if (value === null || value === undefined || value === "") return null;
  return typeof value === "string" && datePattern.test(value) ? value : undefined;
}

function cents(value: unknown): number | undefined;
function cents(value: unknown, nullable: true): number | null | undefined;
function cents(value: unknown, nullable = false) {
  if (nullable && (value === null || value === undefined || value === "")) return null;
  return Number.isSafeInteger(value) && Number(value) >= 0 ? Number(value) : undefined;
}

export function financialAmounts(input: {
  grossCents: number;
  commissionCents: number | null;
  deductionCents?: number;
  adjustmentCents?: number;
}) {
  const deductionCents = input.deductionCents ?? 0;
  const adjustmentCents = input.adjustmentCents ?? 0;
  const netExpectedCents = input.commissionCents === null
    ? null
    : input.grossCents - input.commissionCents - deductionCents + adjustmentCents;
  return { ...input, deductionCents, adjustmentCents, netExpectedCents };
}

export function canonicalChannel(value: string | null | undefined): ReceivableChannel {
  const normalized = value?.trim().toLowerCase() ?? "";
  if (normalized.includes("booking")) return "booking";
  if (normalized.includes("airbnb")) return "airbnb";
  if (normalized.includes("decolar")) return "decolar";
  if (normalized.includes("expedia")) return "expedia";
  if (normalized.includes("site")) return "site";
  if (/direta|pix|dinheiro/.test(normalized)) return "direct";
  return normalized ? "other" : "direct";
}

export function staysReceivableRow(item: StaysReceivable) {
  const channel = canonicalChannel(item.channel);
  const ota = !["direct", "site"].includes(channel);
  const expedia = channel === "expedia";
  const commissionCents = ota ? item.commissionCents : 0;
  const grossCents = expedia && commissionCents !== null ? item.amountCents + commissionCents : item.amountCents;
  const netExpectedCents = !ota
    ? item.amountCents
    : commissionCents === null ? null : expedia ? item.amountCents : item.amountCents - commissionCents;
  const expectedPaymentDate = item.dueDate ?? (item.expectedPayment.kind === "date" ? item.expectedPayment.date : item.expectedPayment.kind === "window" ? item.expectedPayment.from : null);
  const expectedPaymentWindowEnd = item.expectedPayment.kind === "window" ? item.expectedPayment.to : null;
  return {
    reservation_external_id: item.reservationExternalId,
    reservation_reference: item.reservationReference,
    listing_external_id: item.listingId,
    listing_name: item.listingName,
    guest_name: item.guestName,
    channel,
    nature: ota ? "ota_charge" : "direct_charge",
    gross_cents: grossCents,
    commission_cents: commissionCents,
    deduction_cents: 0,
    adjustment_cents: 0,
    net_expected_cents: netExpectedCents,
    competence_date: item.competenceDate ?? item.dueDate ?? new Date().toISOString().slice(0, 10),
    expected_payment_date_imported: item.dueDate,
    expected_payment_date: expectedPaymentDate,
    expected_payment_window_end: expectedPaymentWindowEnd,
    expected_payment_source: item.dueDate ? "stays" : "policy",
    platform_event_date: item.paymentDate,
    platform_status: item.status === "paid" ? "confirmed" : item.status === "canceled" ? "cancelled" : "pending",
    source: "stays",
    source_key: `stays:${item.reservationExternalId}:${item.sourceIdentity}`,
    source_external_id: item.sourceIdentity,
    source_status: item.sourceStatus,
    commission_source: ota ? item.commissionSource : "not_applicable",
    data_quality: ota && commissionCents === null ? "commission_pending" : expectedPaymentDate === null ? "date_pending" : "complete",
    status: item.status === "canceled" ? "cancelled" : ota ? "awaiting_payout" : "awaiting_event",
  } as const;
}

export function parseReceivableEditInput(payload: unknown): ReceivableEditInput | null {
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) return null;
  const item = payload as Record<string, unknown>;
  const paymentMethod = item.paymentMethod;
  if (paymentMethod !== undefined && paymentMethod !== null
    && (typeof paymentMethod !== "string" || !Object.hasOwn(receivablePaymentMethods, paymentMethod))) return null;
  const grossCents = cents(item.grossCents);
  const commissionCents = cents(item.commissionCents, true);
  const deductionCents = cents(item.deductionCents);
  const adjustmentCents = Number.isSafeInteger(item.adjustmentCents) ? Number(item.adjustmentCents) : undefined;
  const competenceDate = nullableDate(item.competenceDate);
  const expectedPaymentDate = nullableDate(item.expectedPaymentDate);
  const expectedPaymentWindowEnd = nullableDate(item.expectedPaymentWindowEnd);
  const platformEventDate = nullableDate(item.platformEventDate);
  const platformStatus = item.platformStatus;
  const status = item.status;
  const reason = typeof item.reason === "string" ? item.reason.trim() : "";
  if (grossCents === undefined || grossCents <= 0 || commissionCents === undefined || deductionCents === undefined || adjustmentCents === undefined
    || typeof competenceDate !== "string" || expectedPaymentDate === undefined || expectedPaymentWindowEnd === undefined || platformEventDate === undefined
    || typeof platformStatus !== "string" || !(platformStatus in platformStatuses)
    || typeof status !== "string" || !(status in receivableStatuses) || reason.length < 3 || reason.length > 300) return null;
  const totals = financialAmounts({ grossCents, commissionCents, deductionCents, adjustmentCents });
  if (totals.netExpectedCents !== null && totals.netExpectedCents < 0) return null;
  if (expectedPaymentDate && expectedPaymentWindowEnd && expectedPaymentWindowEnd < expectedPaymentDate) return null;
  return { ...(paymentMethod !== undefined ? { paymentMethod: paymentMethod as ReceivablePaymentMethod | null } : {}), grossCents, commissionCents, deductionCents, adjustmentCents, competenceDate, expectedPaymentDate, expectedPaymentWindowEnd, platformEventDate, platformStatus: platformStatus as PlatformStatus, status: status as ReceivableStatus, reason };
}

export function parseReceivableCreateInput(payload: unknown): ReceivableCreateInput | null {
  const parsed = parseReceivableEditInput(payload);
  if (!parsed || !payload || typeof payload !== "object" || Array.isArray(payload)) return null;
  const channel = (payload as Record<string, unknown>).channel;
  return typeof channel === "string" && channel in receivableChannels ? { ...parsed, channel: channel as ReceivableChannel } : null;
}

export const manualTransactionOrigins = {
  cash: "Dinheiro",
  pix: "Pix",
  debit_card: "Cartão de débito",
  credit_card: "Cartão de crédito",
  virtual_card: "Cartão virtual",
  payment_link: "Link de pagamento",
  ota: "OTA",
  other: "Outra origem",
} as const;

export type ManualTransactionOrigin = keyof typeof manualTransactionOrigins;
export type ManualTransactionStatus = "received" | "pending" | "canceled";
export type ReservationTransactionSource = "manual" | "stays";
export type TransactionCommissionSource = "stays" | "manual" | "unavailable";
export type ReservationTransactionHistoryAction = "created" | "updated" | "deleted" | "synced";

export type ManualReservationTransaction = {
  id: string;
  transactionCode: string;
  source: ReservationTransactionSource;
  sourceKey: string;
  reservationExternalId: string;
  reservationReference: string;
  listingExternalId: string;
  listingName: string;
  guestName: string | null;
  description: string;
  amountCents: number;
  commissionCents: number | null;
  commissionSource: TransactionCommissionSource;
  origin: ManualTransactionOrigin;
  originDetail: string | null;
  status: ManualTransactionStatus;
  paymentDate: string | null;
  expectedPaymentDate: string | null;
  expectedPaymentDateSource: "policy" | "stays" | "manual" | null;
  canceledAt: string | null;
  canceledReason: string | null;
  competenceDate: string;
  createdAt: string;
  updatedAt: string;
};

export type ReservationTransactionHistory = {
  id: string;
  transactionId: string;
  action: ReservationTransactionHistoryAction;
  occurredAt: string;
};

export type ManualTransactionInput = {
  amountCents: number;
  origin: ManualTransactionOrigin;
  originDetail: string | null;
  status: ManualTransactionStatus;
  paymentDate: string | null;
  expectedPaymentDate: string | null;
  expectedPaymentDateSource: "policy" | "manual";
  canceledReason: string | null;
  competenceDate: string;
  commissionCents: number | null;
};

export function isManualTransactionOrigin(value: unknown): value is ManualTransactionOrigin {
  return typeof value === "string" && value in manualTransactionOrigins;
}

export function isManualTransactionStatus(value: unknown): value is ManualTransactionStatus {
  return value === "received" || value === "pending" || value === "canceled";
}

export function isIsoDate(value: unknown): value is string {
  return typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value);
}

export function isUuid(value: unknown): value is string {
  return typeof value === "string" && /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value);
}

export function manualTransactionDescription(guestName: string | null, reference: string) {
  return `Entrada · ${guestName ?? "Hóspede não informado"} · reserva ${reference}`;
}

export function transactionFinancials(transaction: Pick<ManualReservationTransaction, "amountCents" | "commissionCents" | "origin" | "originDetail">) {
  const isExpedia = transaction.origin === "ota" && /expedia/i.test(transaction.originDetail ?? "");
  const commissionCents = transaction.commissionCents;
  if (isExpedia) return {
    grossCents: commissionCents === null ? null : transaction.amountCents + commissionCents,
    netCents: transaction.amountCents,
    commissionCents,
    commissionRequired: commissionCents === null,
  };
  if (transaction.origin === "ota") return {
    grossCents: transaction.amountCents,
    netCents: commissionCents === null ? null : Math.max(transaction.amountCents - commissionCents, 0),
    commissionCents,
    commissionRequired: commissionCents === null,
  };
  return { grossCents: transaction.amountCents, netCents: transaction.amountCents, commissionCents: 0, commissionRequired: false };
}

export function parseManualTransactionInput(payload: unknown): ManualTransactionInput | null {
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) return null;
  const item = payload as Record<string, unknown>;
  const amountCents = item.amountCents;
  const originDetail = typeof item.originDetail === "string" ? item.originDetail.trim() : "";
  const paymentDate = item.paymentDate === null || item.paymentDate === "" ? null : item.paymentDate;
  const expectedPaymentDate = typeof item.expectedPaymentDate === "string" && item.expectedPaymentDate !== "" ? item.expectedPaymentDate : null;
  const canceledReason = typeof item.canceledReason === "string" ? item.canceledReason.trim() : "";
  const commissionCents = item.commissionCents === null || item.commissionCents === undefined || item.commissionCents === "" ? null : item.commissionCents;
  if (typeof amountCents !== "number" || !Number.isSafeInteger(amountCents) || amountCents <= 0 || !isManualTransactionOrigin(item.origin)
    || !isManualTransactionStatus(item.status) || !isIsoDate(item.competenceDate)
    || (paymentDate !== null && !isIsoDate(paymentDate)) || (expectedPaymentDate !== null && !isIsoDate(expectedPaymentDate))
    || (item.status === "received" && paymentDate === null) || (item.status === "canceled" && (canceledReason.length < 3 || canceledReason.length > 300)) || originDetail.length > 160
    || (commissionCents !== null && (typeof commissionCents !== "number" || !Number.isSafeInteger(commissionCents) || commissionCents < 0))) return null;
  return {
    amountCents, origin: item.origin, originDetail: originDetail || null, status: item.status,
    paymentDate, expectedPaymentDate, expectedPaymentDateSource: expectedPaymentDate === null ? "policy" : "manual",
    canceledReason: canceledReason || null, competenceDate: item.competenceDate, commissionCents: commissionCents as number | null,
  };
}

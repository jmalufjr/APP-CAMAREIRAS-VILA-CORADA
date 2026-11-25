import type { StaysListingCore, StaysPayment, StaysReservationCore } from "./stays-contract";
import { reservationOriginLabel } from "../../reservations/reservation-display";
import { expectedPaymentForChannel, receivableChannelFromStays, type ExpectedPayment } from "../../finance/receivable-policy";

export type ReceivableStatus = "paid" | "pending" | "overdue" | "indeterminate" | "canceled";

export type StaysReceivable = {
  externalId: string;
  sourceIdentity: string;
  idempotencyKey: string;
  reservationExternalId: string;
  reservationReference: string;
  guestName: string | null;
  listingId: string;
  listingName: string;
  channel: string;
  status: ReceivableStatus;
  sourceStatus: string;
  type: string;
  amountCents: number;
  commissionCents: number | null;
  commissionSource: "stays" | "unavailable";
  dueDate: string | null;
  paymentDate: string | null;
  competenceDate: string | null;
  description: string | null;
  expectedPayment: ExpectedPayment;
};

export type ReceivableMapping = {
  items: readonly StaysReceivable[];
  duplicateCount: number;
  offsetPairCount: number;
  conflictCount: number;
};

const validDate = (value: string | null) =>
  value !== null && /^\d{4}-\d{2}-\d{2}$/.test(value) ? value : null;

function isBookingReservation(originName: string | null) {
  return /booking/i.test(originName ?? "");
}

function paymentSourceIdentity(payment: StaysPayment, bookingReservation = false) {
  if (payment.providerId) return `provider:${payment.providerId}`;
  if (!bookingReservation) return `payment:${payment.externalId}`;

  // A Stays pode repetir a mesma cobrança da Booking com IDs internos diferentes
  // e sem o identificador da Booking. Neste caso, a assinatura financeira é a
  // melhor identidade estável: mantém parcelas realmente distintas separadas e
  // impede que a mesma cobrança seja somada duas vezes.
  return [
    "booking",
    payment.type.trim().toLowerCase(),
    payment.status.trim().toLowerCase(),
    payment.amountCents,
    validDate(payment.expirationDate) ?? "",
    validDate(payment.paymentDate) ?? "",
    validDate(payment.competenceDate) ?? "",
    payment.feeCents ?? "",
  ].join(":");
}

function bookingOffsetPairKey(payment: StaysPayment) {
  return [
    payment.amountCents,
    payment.status.trim().toLowerCase(),
    validDate(payment.expirationDate) ?? "",
    validDate(payment.paymentDate) ?? "",
    validDate(payment.competenceDate) ?? "",
    payment.feeCents ?? "",
  ].join(":");
}

function bookingPaymentsForReceivables(payments: readonly StaysPayment[]) {
  const paired = new Set<number>();
  const waiting = { debit: new Map<string, number[]>(), credit: new Map<string, number[]>() };
  for (const [index, payment] of payments.entries()) {
    const direction = payment.type.trim().toLowerCase();
    if (direction !== "debit" && direction !== "credit") continue;
    const counterpart = direction === "debit" ? "credit" : "debit";
    const key = bookingOffsetPairKey(payment);
    const candidates = waiting[counterpart].get(key);
    const match = candidates?.pop();
    if (match !== undefined) {
      paired.add(match);
      paired.add(index);
      continue;
    }
    const own = waiting[direction].get(key) ?? [];
    own.push(index);
    waiting[direction].set(key, own);
  }
  return { payments: payments.filter((_, index) => !paired.has(index)), offsetPairCount: paired.size / 2 };
}

export function deriveReceivableStatus(payment: StaysPayment, asOfDate: string): ReceivableStatus {
  const source = payment.status.trim().toLowerCase();
  if (["canceled", "cancelled", "refunded", "void", "voided"].includes(source)) return "canceled";
  if (validDate(payment.paymentDate) || ["completed", "paid", "settled"].includes(source)) return "paid";
  if (["pending", "open"].includes(source)) {
    const dueDate = validDate(payment.expirationDate);
    if (!dueDate) return "indeterminate";
    return dueDate < asOfDate ? "overdue" : "pending";
  }
  return "indeterminate";
}

export function allocateReservationCommission(
  payments: readonly StaysPayment[],
  commissionCents: number | null,
  bookingReservation = false,
) {
  if (commissionCents === null || !Number.isSafeInteger(commissionCents) || commissionCents < 0) return new Map<string, number>();
  const unique = new Map<string, StaysPayment>();
  for (const payment of payments) {
    const identity = paymentSourceIdentity(payment, bookingReservation);
    const existing = unique.get(identity);
    if (!existing) unique.set(identity, payment);
    else if (existing.amountCents !== payment.amountCents) unique.delete(identity);
  }
  const eligible = [...unique.values()].filter((payment) => payment.amountCents > 0)
    .sort((left, right) => left.externalId.localeCompare(right.externalId));
  const total = eligible.reduce((sum, payment) => sum + payment.amountCents, 0);
  if (!total) return new Map<string, number>();
  const allocations = eligible.map((payment) => {
    const numerator = commissionCents * payment.amountCents;
    return { externalId: paymentSourceIdentity(payment, bookingReservation), cents: Math.floor(numerator / total), remainder: numerator % total };
  });
  let remaining = commissionCents - allocations.reduce((sum, item) => sum + item.cents, 0);
  allocations.sort((left, right) => right.remainder - left.remainder || left.externalId.localeCompare(right.externalId));
  for (let index = 0; remaining > 0; index = (index + 1) % allocations.length, remaining -= 1) allocations[index]!.cents += 1;
  return new Map(allocations.map((item) => [item.externalId, item.cents]));
}

export function mapReservationReceivables(
  reservation: StaysReservationCore,
  payments: readonly StaysPayment[],
  listings: readonly StaysListingCore[],
  asOfDate: string,
  guestName: string | null = reservation.primaryGuestName,
): ReceivableMapping {
  const listingName = listings.find((item) => item.externalId === reservation.listingId)?.internalName
    ?? "Acomodação não mapeada";
  const bookingReservation = isBookingReservation(reservation.originName);
  // Na Booking, a Stays pode expor o mesmo ajuste como débito e crédito. Os
  // dois lados se anulam e não são um recebimento. Compensamos somente pares
  // idênticos; qualquer lançamento sem contraparte continua visível.
  const bookingPayments = bookingReservation ? bookingPaymentsForReceivables(payments) : { payments, offsetPairCount: 0 };
  const receivablePayments = bookingPayments.payments;
  const commissionByPayment = allocateReservationCommission(receivablePayments, reservation.commissionCents, bookingReservation);
  const items = new Map<string, StaysReceivable>();
  const conflicted = new Set<string>();
  let duplicateCount = 0;
  let conflictCount = 0;
  for (const payment of receivablePayments) {
    const sourceIdentity = paymentSourceIdentity(payment, bookingReservation);
    const idempotencyKey = `stays:receivable:${reservation.externalId}:${sourceIdentity}`;
    const paymentDueDate = validDate(payment.expirationDate);
    const mapped: StaysReceivable = {
      externalId: payment.externalId,
      sourceIdentity,
      idempotencyKey,
      reservationExternalId: reservation.externalId,
      reservationReference: reservation.reference,
      guestName,
      listingId: reservation.listingId,
      listingName,
      channel: reservationOriginLabel(reservation.originName),
      status: deriveReceivableStatus(payment, asOfDate),
      sourceStatus: payment.status,
      type: payment.type,
      amountCents: payment.amountCents,
      commissionCents: commissionByPayment.get(sourceIdentity) ?? null,
      commissionSource: commissionByPayment.has(sourceIdentity) ? "stays" : "unavailable",
      dueDate: paymentDueDate,
      paymentDate: validDate(payment.paymentDate),
      competenceDate: validDate(payment.competenceDate),
      description: payment.name ?? payment.description,
      expectedPayment: paymentDueDate
        ? { kind: "date", date: paymentDueDate, source: "policy" }
        : expectedPaymentForChannel(receivableChannelFromStays(reservation.originName), {
          checkInDate: reservation.checkInDate,
          checkOutDate: reservation.checkOutDate,
        }),
    };
    const previous = items.get(idempotencyKey);
    if (conflicted.has(idempotencyKey)) continue;
    if (!previous) items.set(idempotencyKey, mapped);
    // Descrições e IDs internos podem variar entre cópias da mesma cobrança.
    // A conciliação usa apenas os campos que alteram valor, baixa ou previsão.
    else if (
      previous.status === mapped.status
      && previous.type === mapped.type
      && previous.amountCents === mapped.amountCents
      && previous.commissionCents === mapped.commissionCents
      && previous.dueDate === mapped.dueDate
      && previous.paymentDate === mapped.paymentDate
      && previous.competenceDate === mapped.competenceDate
      && JSON.stringify(previous.expectedPayment) === JSON.stringify(mapped.expectedPayment)
    ) duplicateCount += 1;
    else {
      items.delete(idempotencyKey);
      conflicted.add(idempotencyKey);
      conflictCount += 1;
    }
  }
  return { items: [...items.values()], duplicateCount, offsetPairCount: bookingPayments.offsetPairCount, conflictCount };
}

export function receivableTotals(items: readonly StaysReceivable[]) {
  const sum = (status?: ReceivableStatus) => items
    .filter((item) => item.status !== "canceled" && (!status || item.status === status))
    .reduce((total, item) => total + item.amountCents, 0);
  return {
    entriesCents: sum(),
    paidCents: sum("paid"),
    pendingCents: sum("pending"),
    overdueCents: sum("overdue"),
    indeterminateCents: sum("indeterminate"),
  };
}

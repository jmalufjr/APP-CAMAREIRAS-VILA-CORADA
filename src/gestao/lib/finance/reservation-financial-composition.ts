import { transactionFinancials, type ManualReservationTransaction } from "./manual-reservation-transactions";
import type { ReservationReceivable } from "./reservation-receivables";

export type ReservationFinancialComposition = {
  activeTransactions: number;
  canceledTransactions: number;
  grossReceivableCents: number | null;
  ledgerCommissionCents: number;
  commissionCents: number | null;
  commissionSource: "stays" | "ledger" | "unavailable";
  commissionPendingCount: number;
  netContractedCents: number | null;
  netReceivableCents: number | null;
  netReceivedCents: number | null;
  netOpenCents: number | null;
  netBalanceCents: number | null;
  contractDifferenceCents: number | null;
};

export type ReservationReceivableComposition = {
  activeReceivables: number;
  isOta: boolean;
  paymentTotalCents: number | null;
  paymentConfirmedCents: number;
  paymentOpenCents: number | null;
  paymentPercent: number;
  grossSoldCents: number | null;
  grossReceivableCents: number;
  commissionCents: number | null;
  deductionCents: number;
  adjustmentCents: number;
  netExpectedCents: number | null;
  platformConfirmedCents: number;
  openCents: number | null;
  contractDifferenceCents: number | null;
  needsReview: boolean;
};

function sumKnown(values: readonly (number | null)[]) {
  return values.some((value) => value === null) ? null : values.reduce<number>((total, value) => total + (value ?? 0), 0);
}

export function calculateReservationReceivableComposition(
  contractedGrossCents: number,
  receivables: readonly ReservationReceivable[],
): ReservationReceivableComposition {
  const active = receivables.filter((item) => !["cancelled", "reversed"].includes(item.status));
  const grossReceivableCents = active.reduce((sum, item) => sum + item.grossCents, 0);
  const commissionCents = active.some((item) => item.commissionCents === null)
    ? null
    : active.reduce((sum, item) => sum + (item.commissionCents ?? 0), 0);
  const deductionCents = active.reduce((sum, item) => sum + item.deductionCents, 0);
  const adjustmentCents = active.reduce((sum, item) => sum + item.adjustmentCents, 0);
  const isOta = active.some((item) => !["direct", "site"].includes(item.channel));
  const expediaReservation = active.some((item) => item.channel === "expedia");
  // O bruto vendido pertence à reserva na Stays. Os recebíveis explicam sua
  // liquidação, mas não podem redefinir a venda quando há parcelas repetidas,
  // ajustes ou cobertura ainda incompleta. Na Expedia, a Stays fornece o
  // líquido já descontado; por isso o bruto só fecha após somar a comissão.
  const grossSoldCents = expediaReservation
    ? commissionCents === null ? null : contractedGrossCents + commissionCents
    : contractedGrossCents;
  const netExpectedCents = commissionCents === null || grossSoldCents === null
    ? null
    : Math.max(grossSoldCents - commissionCents - deductionCents + adjustmentCents, 0);
  const platformConfirmedCents = active.reduce((sum, item) => sum + item.platformConfirmedCents, 0);
  const paymentTotalCents = grossSoldCents;
  const paymentConfirmedCents = platformConfirmedCents;
  const paymentOpenCents = paymentTotalCents === null ? null : Math.max(paymentTotalCents - paymentConfirmedCents, 0);
  const paymentPercent = paymentTotalCents && paymentTotalCents > 0
    ? Math.min(Math.round((paymentConfirmedCents / paymentTotalCents) * 100), 100)
    : 0;
  const openCents = paymentOpenCents;
  const contractDifferenceCents = grossSoldCents === null ? null : grossSoldCents - grossReceivableCents;
  const needsReview = grossSoldCents === null || (active.length > 0 && contractDifferenceCents !== 0);
  return {
    activeReceivables: active.length,
    isOta,
    paymentTotalCents,
    paymentConfirmedCents,
    paymentOpenCents,
    paymentPercent,
    grossSoldCents,
    grossReceivableCents,
    commissionCents,
    deductionCents,
    adjustmentCents,
    netExpectedCents,
    platformConfirmedCents,
    openCents,
    contractDifferenceCents,
    needsReview,
  };
}

export function calculateReservationFinancialComposition(
  contractedGrossCents: number,
  transactions: readonly ManualReservationTransaction[],
  staysCommissionCents: number | null = null,
  otaReservation = false,
): ReservationFinancialComposition {
  const active = transactions.filter((transaction) => transaction.status !== "canceled");
  const entries = active.map((transaction) => ({ transaction, financials: transactionFinancials(transaction) }));
  const grossReceivableCents = sumKnown(entries.map(({ financials }) => financials.grossCents));
  const netReceivableCents = sumKnown(entries.map(({ financials }) => financials.netCents));
  const netReceivedCents = sumKnown(entries.filter(({ transaction }) => transaction.status === "received").map(({ financials }) => financials.netCents));
  const netOpenCents = sumKnown(entries.filter(({ transaction }) => transaction.status === "pending").map(({ financials }) => financials.netCents));
  const ledgerCommissionCents = entries.reduce((total, { financials }) => total + (financials.commissionCents ?? 0), 0);
  const commissionPendingCount = entries.filter(({ financials }) => financials.commissionRequired).length;
  const hasOta = otaReservation || entries.some(({ transaction }) => transaction.origin === "ota");
  const hasOtaEntry = entries.some(({ transaction }) => transaction.origin === "ota");
  const commissionCents = staysCommissionCents !== null ? staysCommissionCents : commissionPendingCount || (otaReservation && !hasOtaEntry) ? null : hasOta ? ledgerCommissionCents : 0;
  const netContractedCents = commissionCents === null ? null : Math.max(contractedGrossCents - commissionCents, 0);
  const netBalanceCents = netContractedCents === null || netReceivedCents === null ? null : Math.max(netContractedCents - netReceivedCents, 0);

  return {
    activeTransactions: active.length,
    canceledTransactions: transactions.length - active.length,
    grossReceivableCents,
    ledgerCommissionCents,
    commissionCents,
    commissionSource: staysCommissionCents !== null ? "stays" : commissionCents === null ? "unavailable" : "ledger",
    commissionPendingCount,
    netContractedCents,
    netReceivableCents,
    netReceivedCents,
    netOpenCents,
    netBalanceCents,
    contractDifferenceCents: grossReceivableCents === null ? null : contractedGrossCents - grossReceivableCents,
  };
}

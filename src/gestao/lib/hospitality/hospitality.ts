export interface LodgingExpense {
  id: string;
  competenceDate: string;
  supplier: string;
  category: string;
  amountCents: number;
  document: "nf" | "receipt" | "none";
  capturedByOcr: boolean;
  accountingEligible: boolean;
  status: "reconciled" | "pending" | "review";
}

export interface LodgingKpiInput {
  recognizedRevenueCents: number;
  operatingExpensesCents: number;
  availableRoomNights: number;
  occupiedRoomNights: number;
  variableExpensesCents: number;
  fixedExpensesCents: number;
}

export interface Housekeeper {
  id: string;
  name: string;
  eligible: boolean;
}

export interface HousekeepingCommissionInput {
  eligibleRoomNights: number;
  ratePerRoomNightCents: number;
  housekeepers: Housekeeper[];
  paidCents: number;
}

export interface PaymentRail {
  id: string;
  method: "pix" | "card_machine" | "payment_link";
  grossCents: number;
  settledCents: number;
  bankMatchedCents: number;
  fiscalMatchedCents: number;
  status: "reconciled" | "partial" | "pending";
}

export function expenseSummary(expenses: LodgingExpense[]) {
  return expenses.reduce(
    (summary, expense) => {
      summary.totalCents += expense.amountCents;
      if (expense.accountingEligible) summary.accountingCents += expense.amountCents;
      if (expense.status !== "reconciled") summary.pendingCount += 1;
      return summary;
    },
    { totalCents: 0, accountingCents: 0, pendingCount: 0 },
  );
}

export function expensesInCompetence(expenses: LodgingExpense[], competence: string) {
  return expenses.filter((expense) => expense.competenceDate.startsWith(`${competence}-`));
}

export function housekeepingCommission(input: HousekeepingCommissionInput) {
  if (!Number.isSafeInteger(input.eligibleRoomNights) || input.eligibleRoomNights < 0) {
    throw new RangeError("eligibleRoomNights deve ser inteiro não negativo");
  }
  if (!Number.isSafeInteger(input.ratePerRoomNightCents) || input.ratePerRoomNightCents < 0) {
    throw new RangeError("ratePerRoomNightCents deve ser inteiro não negativo");
  }
  if (!Number.isSafeInteger(input.paidCents) || input.paidCents < 0) {
    throw new RangeError("paidCents deve ser inteiro não negativo");
  }
  const ids = input.housekeepers.map((housekeeper) => housekeeper.id);
  if (new Set(ids).size !== ids.length) throw new RangeError("IDs de camareiras devem ser únicos");
  const eligible = input.housekeepers
    .filter((housekeeper) => housekeeper.eligible)
    .toSorted((left, right) => left.id.localeCompare(right.id));
  const totalCents = input.eligibleRoomNights * input.ratePerRoomNightCents;
  const baseCents = eligible.length === 0 ? 0 : Math.floor(totalCents / eligible.length);
  const remainderCents = eligible.length === 0 ? 0 : totalCents % eligible.length;
  const allocations = eligible.map((housekeeper, index) => ({
    housekeeperId: housekeeper.id,
    name: housekeeper.name,
    amountCents: baseCents + (index < remainderCents ? 1 : 0),
  }));
  const normalizedPaidCents = Math.min(input.paidCents, totalCents);
  return {
    totalCents,
    paidCents: normalizedPaidCents,
    pendingCents: totalCents - normalizedPaidCents,
    allocations,
  };
}

export function paymentReconciliation(rails: PaymentRail[]) {
  return rails.reduce(
    (summary, rail) => {
      summary.grossCents += rail.grossCents;
      summary.settledCents += rail.settledCents;
      summary.bankDifferenceCents += Math.abs(rail.settledCents - rail.bankMatchedCents);
      summary.fiscalDifferenceCents += Math.abs(rail.grossCents - rail.fiscalMatchedCents);
      return summary;
    },
    { grossCents: 0, settledCents: 0, bankDifferenceCents: 0, fiscalDifferenceCents: 0 },
  );
}

export function lodgingKpis(input: LodgingKpiInput) {
  const occupancyRate = input.availableRoomNights === 0
    ? 0
    : input.occupiedRoomNights / input.availableRoomNights;
  const adrCents = input.occupiedRoomNights === 0
    ? 0
    : Math.round(input.recognizedRevenueCents / input.occupiedRoomNights);
  const revparCents = input.availableRoomNights === 0
    ? 0
    : Math.round(input.recognizedRevenueCents / input.availableRoomNights);
  const grossOperatingProfitCents = input.recognizedRevenueCents - input.operatingExpensesCents;
  const gopparCents = input.availableRoomNights === 0
    ? 0
    : Math.round(grossOperatingProfitCents / input.availableRoomNights);
  const contributionMargin = input.recognizedRevenueCents === 0
    ? 0
    : (input.recognizedRevenueCents - input.variableExpensesCents) / input.recognizedRevenueCents;
  const breakEvenRevenueCents = contributionMargin <= 0
    ? 0
    : Math.round(input.fixedExpensesCents / contributionMargin);

  return {
    occupancyRate,
    adrCents,
    revparCents,
    grossOperatingProfitCents,
    gopparCents,
    breakEvenRevenueCents,
  };
}

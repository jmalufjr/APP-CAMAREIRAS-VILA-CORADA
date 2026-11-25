export type MoneyCents = number;
export type ReservationChannel = "ota" | "direct" | "web";
export type ReservationStatus = "confirmed" | "checked_in" | "checked_out" | "cancelled";
export type InstallmentStatus = "open" | "partial" | "paid" | "overdue";

export interface Installment {
  id: string;
  label: string;
  amountCents: MoneyCents;
  paidAmountCents: MoneyCents;
  dueDate: string;
  paidAt?: string;
}

export interface LodgingReceivable {
  id: string;
  guest: string;
  unit: string;
  channel: ReservationChannel;
  status: ReservationStatus;
  checkIn: string;
  checkOut: string;
  totalAmountCents: MoneyCents;
  installments: Installment[];
}

const DAY_MS = 86_400_000;

function assertCents(value: number, field: string): asserts value is MoneyCents {
  if (!Number.isSafeInteger(value) || value < 0) {
    throw new RangeError(`${field} deve ser um inteiro não negativo em centavos`);
  }
}

function stayDates(receivable: LodgingReceivable): string[] {
  const checkIn = Date.parse(`${receivable.checkIn}T12:00:00Z`);
  const checkOut = Date.parse(`${receivable.checkOut}T12:00:00Z`);
  const dates: string[] = [];
  for (let day = checkIn; day < checkOut; day += DAY_MS) {
    dates.push(new Date(day).toISOString().slice(0, 10));
  }
  return dates;
}

export function allocateDailyRevenueCents(receivable: LodgingReceivable): ReadonlyMap<string, MoneyCents> {
  assertCents(receivable.totalAmountCents, "totalAmountCents");
  const dates = stayDates(receivable);
  if (dates.length === 0 || receivable.status === "cancelled") return new Map();

  const baseCents = Math.floor(receivable.totalAmountCents / dates.length);
  const remainderCents = receivable.totalAmountCents % dates.length;
  return new Map(
    dates.map((date, index) => [date, baseCents + (index < remainderCents ? 1 : 0)]),
  );
}

export function installmentStatus(installment: Installment, today: string): InstallmentStatus {
  assertCents(installment.amountCents, "amountCents");
  assertCents(installment.paidAmountCents, "paidAmountCents");
  if (installment.paidAmountCents >= installment.amountCents) return "paid";
  if (installment.paidAmountCents > 0) return "partial";
  return installment.dueDate < today ? "overdue" : "open";
}

export function openBalanceCents(receivable: LodgingReceivable): MoneyCents {
  return receivable.installments.reduce((total, installment) => {
    assertCents(installment.amountCents, "amountCents");
    assertCents(installment.paidAmountCents, "paidAmountCents");
    return total + Math.max(installment.amountCents - installment.paidAmountCents, 0);
  }, 0);
}

export function recognizedRevenueCents(
  receivable: LodgingReceivable,
  competence: string,
): MoneyCents {
  let totalCents = 0;
  for (const [date, amountCents] of allocateDailyRevenueCents(receivable)) {
    if (date.startsWith(`${competence}-`)) totalCents += amountCents;
  }
  return totalCents;
}

export function receivablesSummary(
  receivables: LodgingReceivable[],
  competence: string,
  today: string,
) {
  return receivables.reduce(
    (summary, receivable) => {
      summary.recognizedCents += recognizedRevenueCents(receivable, competence);
      summary.openCents += openBalanceCents(receivable);
      summary.overdueCents += receivable.installments
        .filter((installment) => installmentStatus(installment, today) === "overdue")
        .reduce(
          (total, installment) =>
            total + installment.amountCents - installment.paidAmountCents,
          0,
        );
      return summary;
    },
    { recognizedCents: 0, openCents: 0, overdueCents: 0 },
  );
}

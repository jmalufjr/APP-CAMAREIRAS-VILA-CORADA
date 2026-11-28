import type { OtaChannel } from "./ota-batches";

const DAY_MS = 86_400_000;
const fixedBankHolidays = new Set(["01-01", "04-21", "05-01", "09-07", "10-12", "11-02", "11-15", "11-20", "12-25", "12-31"]);

function date(value: string): Date {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) throw new Error("INVALID_OPERATIONAL_DATE");
  const parsed = new Date(`${value}T12:00:00Z`);
  if (Number.isNaN(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== value) throw new Error("INVALID_OPERATIONAL_DATE");
  return parsed;
}

export function addCalendarDays(value: string, days: number): string {
  if (!Number.isSafeInteger(days)) throw new Error("INVALID_OPERATIONAL_DATE");
  return new Date(date(value).getTime() + days * DAY_MS).toISOString().slice(0, 10);
}

function easterSunday(year: number): string {
  const a = year % 19, b = Math.floor(year / 100), c = year % 100;
  const d = Math.floor(b / 4), e = b % 4, f = Math.floor((b + 8) / 25);
  const g = Math.floor((b - f + 1) / 3), h = (19 * a + b - d - g + 15) % 30;
  const i = Math.floor(c / 4), k = c % 4, l = (32 + 2 * e + 2 * i - h - k + 7 * 100) % 7;
  const m = Math.floor((a + 11 * h + 22 * l) / 451);
  const month = Math.floor((h + l - 7 * m + 114) / 31);
  const day = (h + l - 7 * m + 114) % 31 + 1;
  return `${year}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
}

export function isNationalBankBusinessDay(value: string): boolean {
  const parsed = date(value);
  if ([0, 6].includes(parsed.getUTCDay()) || fixedBankHolidays.has(value.slice(5))) return false;
  const easter = easterSunday(parsed.getUTCFullYear());
  return ![-48, -47, -2, 60].some(offset => value === addCalendarDays(easter, offset));
}

export function fourthBankBusinessDayOfNextMonth(month: string): string {
  if (!/^\d{4}-\d{2}$/.test(month)) throw new Error("INVALID_OPERATIONAL_DATE");
  const first = date(`${month}-01`);
  first.setUTCMonth(first.getUTCMonth() + 1);
  let current = first.toISOString().slice(0, 10), count = 0;
  for (let day = 0; day < 15; day += 1) {
    if (isNationalBankBusinessDay(current) && ++count === 4) return current;
    current = addCalendarDays(current, 1);
  }
  throw new Error("INVALID_OPERATIONAL_DATE");
}

export function fourthFridayOfMonth(month: string): string {
  if (!/^\d{4}-\d{2}$/.test(month)) throw new Error("INVALID_OPERATIONAL_DATE");
  const first = date(`${month}-01`);
  const daysUntilFriday = (5 - first.getUTCDay() + 7) % 7;
  return addCalendarDays(first.toISOString().slice(0, 10), daysUntilFriday + 21);
}

export function decolarPayoutForCheckout(checkOutDate: string): string {
  const parsed = date(checkOutDate);
  for (let offset = 0; offset < 3; offset += 1) {
    const month = `${parsed.getUTCFullYear()}-${String(parsed.getUTCMonth() + 1).padStart(2, "0")}`;
    const payout = fourthFridayOfMonth(month);
    if (checkOutDate <= addCalendarDays(payout, -18)) return payout;
    parsed.setUTCMonth(parsed.getUTCMonth() + 1, 1);
  }
  throw new Error("INVALID_OPERATIONAL_DATE");
}

export type AutoBatchPeriod = { key: string; title: string; expectedDate: string; channel: OtaChannel };

const monthName = (value: string) => new Intl.DateTimeFormat("pt-BR", { month: "long", year: "numeric", timeZone: "UTC" }).format(date(`${value.slice(0, 7)}-01`));
const fullDate = (value: string) => new Intl.DateTimeFormat("pt-BR", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" }).format(date(value));

export function automaticBatchTitle(channel: OtaChannel, period: string, part = 1): string {
  const core = channel === "booking" ? `Hospedagens de ${monthName(period)}`
    : channel === "airbnb" ? `Check-ins de ${fullDate(period)}`
      : channel === "expedia" ? `Check-outs de ${fullDate(period)}`
        : `Repasse de ${monthName(period)}`;
  return `${core}${part > 1 ? ` · parte ${part}` : ""}`;
}

export function batchDisplayTitle(title: string, automationKey: string | null | undefined): string {
  const match = automationKey?.match(/^(booking|airbnb|expedia|decolar):(\d{4}-\d{2}(?:-\d{2})?):(\d+)$/);
  if (!match) return title;
  const [, channel, period, partText] = match;
  const legacy = `${{ booking: "Booking · check-outs", airbnb: "Airbnb · check-ins", expedia: "Expedia · check-outs", decolar: "Decolar · repasse" }[channel as OtaChannel]} ${period}${Number(partText) > 1 ? ` · parte ${partText}` : ""}`;
  return title === legacy ? automaticBatchTitle(channel as OtaChannel, period, Number(partText)) : title;
}

export function batchDueState(status: "open" | "received" | "cancelled", due: string | null, today: string): "overdue" | "today" | "upcoming" | "none" {
  if (status !== "open" || !due) return "none";
  date(due); date(today);
  return due < today ? "overdue" : due === today ? "today" : "upcoming";
}

export function autoBatchPeriod(channel: OtaChannel, dates: { checkInDate: string; checkOutDate: string }): AutoBatchPeriod {
  date(dates.checkInDate); date(dates.checkOutDate);
  if (channel === "booking") {
    const month = dates.checkOutDate.slice(0, 7);
    return { channel, key: `booking:${month}`, title: automaticBatchTitle(channel, month), expectedDate: fourthBankBusinessDayOfNextMonth(month) };
  }
  if (channel === "airbnb") {
    const day = dates.checkInDate;
    return { channel, key: `airbnb:${day}`, title: automaticBatchTitle(channel, day), expectedDate: addCalendarDays(day, 1) };
  }
  if (channel === "expedia") {
    const day = dates.checkOutDate;
    return { channel, key: `expedia:${day}`, title: automaticBatchTitle(channel, day), expectedDate: addCalendarDays(day, 30) };
  }
  const payout = decolarPayoutForCheckout(dates.checkOutDate);
  return { channel, key: `decolar:${payout}`, title: automaticBatchTitle(channel, payout), expectedDate: payout };
}

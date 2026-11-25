import { addCalendarDays, autoBatchPeriod } from "./ota-batch-policy";

export type ReceivableChannel = "direct" | "booking" | "airbnb" | "decolar" | "expedia";
export type ExpectedPayment =
  | { kind: "date"; date: string; source: "policy" }
  | { kind: "window"; from: string; to: string; source: "policy" }
  | { kind: "manual"; source: "manual" };

function isoDate(value: string) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) throw new Error("INVALID_OPERATIONAL_DATE");
  return value;
}

export function expectedPaymentForChannel(channel: ReceivableChannel, dates: { checkInDate: string; checkOutDate: string }): ExpectedPayment {
  const checkInDate = isoDate(dates.checkInDate);
  const checkOutDate = isoDate(dates.checkOutDate);
  if (channel === "direct") return { kind: "date", date: checkInDate, source: "policy" };
  if (channel === "airbnb") return { kind: "date", date: addCalendarDays(checkInDate, 1), source: "policy" };
  if (channel === "expedia") return { kind: "date", date: addCalendarDays(checkOutDate, 30), source: "policy" };
  return { kind: "date", date: autoBatchPeriod(channel, dates).expectedDate, source: "policy" };
}

/** Normaliza somente o canal necessário para a política financeira, sem substituir
 * o rótulo original que continuará visível na reserva. */
export function receivableChannelFromStays(value: string | null | undefined): ReceivableChannel {
  const normalized = value?.trim().toLowerCase() ?? "";
  if (normalized.includes("booking")) return "booking";
  if (normalized.includes("airbnb")) return "airbnb";
  if (normalized.includes("decolar")) return "decolar";
  if (normalized.includes("expedia")) return "expedia";
  return "direct";
}

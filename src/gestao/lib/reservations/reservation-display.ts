import type { StaysReservationStatus } from "../integrations/stays/stays-contract";

const DAY_MS = 86_400_000;

export const reservationStatusLabel: Record<StaysReservationStatus, string> = {
  reserved: "Pré-reserva",
  booked: "Confirmada",
  contract: "Contrato",
  canceled: "Cancelada",
  blocked: "Bloqueio",
  maintenance: "Manutenção",
};

export const reservationStayStageLabels = {
  reserved: "Reservada",
  hosted: "Hospedada",
  finalized: "Finalizada",
  canceled: "Cancelada",
  blocked: "Bloqueio",
  maintenance: "Manutenção",
  unknown: "A conferir",
} as const;

export type ReservationStayStage = keyof typeof reservationStayStageLabels;

function validDate(value: string) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const parsed = new Date(`${value}T12:00:00Z`);
  return Number.isFinite(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
}

/** Date-based stay stage, not a confirmation that check-in/out was performed. */
export function reservationStayStage(
  status: StaysReservationStatus,
  checkInDate: string,
  checkOutDate: string,
  asOfDate: string,
): ReservationStayStage {
  if (status === "canceled" || status === "blocked" || status === "maintenance") return status;
  if (!validDate(checkInDate) || !validDate(checkOutDate) || !validDate(asOfDate) || checkOutDate <= checkInDate) return "unknown";
  if (asOfDate < checkInDate) return "reserved";
  if (asOfDate >= checkOutDate) return "finalized";
  return "hosted";
}

export function reservationNights(checkInDate: string, checkOutDate: string) {
  return Math.max(0, Math.round((Date.parse(`${checkOutDate}T12:00:00Z`) - Date.parse(`${checkInDate}T12:00:00Z`)) / DAY_MS));
}

export function reservationAdrCents(totalCents: number, checkInDate: string, checkOutDate: string) {
  const nights = reservationNights(checkInDate, checkOutDate);
  return nights ? Math.round(totalCents / nights) : null;
}

/** The Stays reservation summary is authoritative for an already received amount. */
export function reservationPaidCents(staysPaidCents: number, ledgerPaidCents: number | null | undefined) {
  return Math.max(staysPaidCents, ledgerPaidCents ?? 0);
}

export function reservationOriginLabel(originName: string | null) {
  const name = originName?.trim();
  if (!name) return "Direta";
  if (/booking/i.test(name)) return "Booking.com";
  if (/expedia/i.test(name)) return "Expedia";
  if (/airbnb/i.test(name)) return "Airbnb";
  if (/^website$/i.test(name)) return "Site Vila Corada";
  if (/diret|direct/i.test(name)) return "Direta";
  return name.replace(/^api[\s:_-]*/i, "").trim() || name;
}

/** On this property, a reservation without a Stays partner is a direct sale. */
export function reservationOriginDisplayLabel(originName: string | null) {
  return reservationOriginLabel(originName);
}

export function reservationCreationOrder(createdAt: string | null) {
  if (!createdAt) return Number.NEGATIVE_INFINITY;
  const timestamp = Date.parse(/^\d{4}-\d{2}-\d{2}$/.test(createdAt) ? `${createdAt}T00:00:00Z` : createdAt);
  return Number.isFinite(timestamp) ? timestamp : Number.NEGATIVE_INFINITY;
}

export function reservationCreatedAtLabel(createdAt: string | null) {
  if (!createdAt) return "Criação não informada pela Stays";
  if (/^\d{4}-\d{2}-\d{2}$/.test(createdAt)) {
    const [year, month, day] = createdAt.split("-");
    return `Criada em ${day}/${month}/${year}`;
  }
  const timestamp = Date.parse(createdAt);
  if (!Number.isFinite(timestamp)) return "Criação não informada pela Stays";
  return `Criada em ${new Intl.DateTimeFormat("pt-BR", {
    dateStyle: "short",
    timeStyle: "short",
    timeZone: "America/Sao_Paulo",
  }).format(new Date(timestamp))}`;
}

export function reservationStayDateLabel(date: string) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return date;
  const timestamp = Date.parse(`${date}T12:00:00Z`);
  if (!Number.isFinite(timestamp)) return date;
  return new Intl.DateTimeFormat("pt-BR", {
    day: "2-digit",
    month: "short",
    timeZone: "UTC",
  }).format(new Date(timestamp)).replace(" de ", " ").replace(".", "");
}

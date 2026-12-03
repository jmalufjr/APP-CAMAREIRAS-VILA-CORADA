import { isValidCpf, onlyDigits } from "@/gestao/lib/integrations/fiscal/tax-id";
import { parseStaysExtras, type StaysExtrasBreakdown } from "./stays-extras";

export type StaysReservationStatus =
  | "reserved"
  | "booked"
  | "contract"
  | "blocked"
  | "maintenance"
  | "canceled";

export type StaysReservationCore = {
  externalId: string;
  reference: string;
  listingId: string;
  clientId: string | null;
  primaryGuestName: string | null;
  checkInDate: string;
  checkInTime: string | null;
  checkOutDate: string;
  checkOutTime: string | null;
  status: StaysReservationStatus;
  guestCount: number;
  adults: number | null;
  children: number | null;
  infants: number | null;
  grossCents: number;
  paidCents: number;
  currency: string;
  nightlyCents: number | null;
  hostingCents: number | null;
  extrasCents: number | null;
  extrasBreakdown?: StaysExtrasBreakdown;
  originName: string | null;
  agentName: string | null;
  operatorName: string | null;
  commissionCents: number | null;
  createdAt: string | null;
  idempotencyKey: string;
  contentVersion: string;
};

export type StaysGuest = {
  name: string;
  email: string | null;
  phoneCountry: string | null;
  type: string | null;
  primary: boolean;
  /**
   * Dados do cadastro do hóspede na lista da reserva (guestsDetails.list), quando a Stays os traz: mesmo formato do
   * cadastro do titular (documents[], phones[]). Opcionais: leituras antigas e reservas sem ficha não trazem. Dado
   * pessoal: só vai para o cadastro de clientes da gestão; nunca entra em log nem em lista.
   */
  cpf?: string | null;
  /** Número do passaporte (letras e números, até 20), quando há e não há CPF. */
  passport?: string | null;
  phone?: string | null;
  /** Identificador do hóspede na Stays (_idclient ou _id do item da lista), quando vier. */
  staysId?: string | null;
  /** Cadastro de cliente da Stays do hóspede (_idclient), quando vier: é o mesmo id do titular quando é ele. */
  staysClientId?: string | null;
};

export type StaysClient = {
  name: string;
  email: string | null;
  source: string | null;
  createdAt: string | null;
  /**
   * CPF do titular cadastrado na Stays (só os 11 números, dígitos conferidos); null quando não há CPF válido.
   * Dado pessoal: só vai para a nota fiscal e para o campo de quem recebe a nota. Nunca entra em log nem em lista.
   */
  cpf: string | null;
  /** O titular tem passaporte ou outro documento estrangeiro cadastrado (e nenhum CPF). */
  foreignDocument: boolean;
  /** Primeiro telefone do cadastro que parece telefone (só os números, de 10 a 15); null = nenhum. Dado pessoal, como o CPF. */
  phone?: string | null;
  /** Número do passaporte do titular (letras e números, até 20), quando ele não tem CPF. Dado pessoal, como o CPF. */
  passport?: string | null;
};

export type StaysPayment = {
  externalId: string;
  providerId: string | null;
  type: string;
  status: string;
  amountCents: number;
  expirationDate: string | null;
  paymentDate: string | null;
  competenceDate: string | null;
  name: string | null;
  description: string | null;
  feeCents: number | null;
  /**
   * Lançamento feito pelo canal (repasse e comissão da OTA), que ninguém edita na Stays. Os créditos lançados à mão
   * (balcão, site, extras pagos ao hotel) vêm sem a marca. Opcional: leituras antigas não traziam o campo.
   */
  readOnly?: boolean;
};

/** Forma de pagamento cadastrada na Stays (o provedor de cada lançamento). O rótulo pode ter nome de pessoa: nunca vai para log nem resposta. */
export type StaysPaymentProvider = { externalId: string; kind: string; label: string };

export type StaysReservationDetail = StaysReservationCore & {
  guestsList: readonly StaysGuest[];
  client: StaysClient | null;
  payments: readonly StaysPayment[];
  paymentsState: "available" | "unavailable";
  paymentsRejectedCount?: number;
};

export type StaysListingCore = {
  externalId: string;
  reference: string;
  status: "active" | "inactive" | "hidden" | "draft";
  internalName: string;
  title: string;
  propertyType: string;
  subtype: string;
  maxGuests: number;
  rooms: number;
  beds: number;
  bathrooms: number;
  squareMeters: number;
  currency: string;
  instantBooking: boolean;
};

export class StaysContractError extends Error {
  readonly code = "STAYS_INVALID_RESPONSE";

  constructor() {
    super("A Stays retornou uma resposta fora do contrato esperado.");
    this.name = "StaysContractError";
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function requiredString(record: Record<string, unknown>, key: string) {
  const value = record[key];
  if (typeof value !== "string" || value.length === 0) throw new StaysContractError();
  return value;
}

function optionalString(record: Record<string, unknown>, key: string) {
  const value = record[key];
  return typeof value === "string" && value.length > 0 ? value : null;
}

function nonNegativeInteger(value: unknown) {
  if (typeof value !== "number" || !Number.isInteger(value) || value < 0) throw new StaysContractError();
  return value;
}

function nonNegativeNumber(value: unknown) {
  if (typeof value !== "number" || !Number.isFinite(value) || value < 0) throw new StaysContractError();
  return value;
}

function requiredBoolean(record: Record<string, unknown>, key: string) {
  const value = record[key];
  if (typeof value !== "boolean") throw new StaysContractError();
  return value;
}

function localizedString(value: unknown) {
  if (!isRecord(value)) throw new StaysContractError();
  const preferred = value.pt_BR ?? value.en_US;
  if (typeof preferred !== "string" || preferred.length === 0) throw new StaysContractError();
  return preferred;
}

function nestedLocalizedString(record: Record<string, unknown>, parent: string) {
  const value = record[parent];
  if (!isRecord(value)) throw new StaysContractError();
  return localizedString(value._mstitle);
}

function moneyToCents(value: unknown) {
  if (typeof value !== "number" || !Number.isFinite(value) || value < 0) throw new StaysContractError();
  const cents = Math.round((value + Number.EPSILON) * 100);
  if (!Number.isSafeInteger(cents)) throw new StaysContractError();
  return cents;
}

function signedMoneyToCents(value: unknown) {
  if (typeof value !== "number" || !Number.isFinite(value)) throw new StaysContractError();
  const cents = Math.round((value + Number.EPSILON) * 100);
  if (!Number.isSafeInteger(cents)) throw new StaysContractError();
  return cents;
}

function requiredNestedMoney(record: Record<string, unknown>, parent: string, key: string) {
  const value = record[parent];
  if (!isRecord(value) || value[key] === undefined) throw new StaysContractError();
  return moneyToCents(value[key]);
}

function optionalMoney(value: unknown) {
  return value === undefined || value === null ? null : signedMoneyToCents(value);
}

function partnerCommissionCents(partner: Record<string, unknown>, currency: string) {
  const commission = partner.commission;
  if (!isRecord(commission) || commission.type !== "fixed" || !isRecord(commission._mcval)) return null;
  const value = commission._mcval[currency];
  try { return value === undefined || value === null ? null : moneyToCents(value); }
  catch { return null; }
}

function optionalNestedInteger(record: Record<string, unknown>, parent: string, key: string) {
  const value = record[parent];
  if (!isRecord(value) || value[key] === undefined || value[key] === null) return null;
  return nonNegativeInteger(value[key]);
}

function stableVersion(parts: readonly (string | number)[]) {
  let hash = 2_166_136_261;
  for (const character of parts.join("|")) {
    hash ^= character.charCodeAt(0);
    hash = Math.imul(hash, 16_777_619);
  }
  return (hash >>> 0).toString(16).padStart(8, "0");
}

const reservationStatuses = new Set<StaysReservationStatus>([
  "reserved",
  "booked",
  "contract",
  "blocked",
  "maintenance",
  "canceled",
]);

export function withStaysExtrasBreakdown(reservation: StaysReservationCore, extrasBreakdown: StaysExtrasBreakdown): StaysReservationCore {
  return { ...reservation, extrasBreakdown,
    contentVersion: stableVersion([reservation.contentVersion, JSON.stringify(extrasBreakdown)]) };
}

export function parseStaysReservations(payload: unknown): StaysReservationCore[] {
  if (!Array.isArray(payload)) throw new StaysContractError();
  const reservations: StaysReservationCore[] = [];

  for (const item of payload) {
    if (!isRecord(item)) throw new StaysContractError();
    const externalId = requiredString(item, "_id");
    const reference = requiredString(item, "id");
    const listingId = requiredString(item, "_idlisting");
    const clientId = optionalString(item, "_idclient");
    const checkInDate = requiredString(item, "checkInDate");
    const checkOutDate = requiredString(item, "checkOutDate");
    const status = requiredString(item, "type");
    if (!reservationStatuses.has(status as StaysReservationStatus)) throw new StaysContractError();
    const guestCount = nonNegativeInteger(item.guests);
    const grossCents = requiredNestedMoney(item, "price", "_f_total");
    const paidCents = requiredNestedMoney(item, "stats", "_f_totalPaid");
    const price = item.price;
    if (!isRecord(price)) throw new StaysContractError();
    const hosting = isRecord(price.hostingDetails) ? price.hostingDetails : {};
    const extrasBreakdown = parseStaysExtras(price.extrasDetails);
    const agent = isRecord(item.agent) ? item.agent : {};
    const partner = isRecord(item.partner) ? item.partner : {};
    const operator = isRecord(item.operator) ? item.operator : {};
    const currency = optionalString(price, "currency") ?? "BRL";
    const commissionCents = partnerCommissionCents(partner, currency);
    // A Stays pode devolver a seção nominal de hóspedes incompleta no GET
    // individual. Isso não invalida o núcleo financeiro e operacional da
    // reserva, que tem contrato próprio e pode continuar sendo exibido.
    const primaryGuestName = getStaysPrimaryGuestName(parseStaysGuests(item));
    const contentVersion = stableVersion([
      reference,
      listingId,
      checkInDate,
      checkOutDate,
      status,
      guestCount,
      grossCents,
      paidCents,
      optionalMoney(hosting._f_total) ?? "",
      JSON.stringify(extrasBreakdown),
      commissionCents ?? "",
      optionalString(partner, "name") ?? "",
      optionalString(item, "creationDateTime") ?? optionalString(item, "creationDate") ?? "",
    ]);

    reservations.push({
      externalId,
      reference,
      listingId,
      clientId,
      primaryGuestName,
      checkInDate,
      checkInTime: optionalString(item, "checkInTime"),
      checkOutDate,
      checkOutTime: optionalString(item, "checkOutTime"),
      status: status as StaysReservationStatus,
      guestCount,
      adults: optionalNestedInteger(item, "guestsDetails", "adults"),
      children: optionalNestedInteger(item, "guestsDetails", "children"),
      infants: optionalNestedInteger(item, "guestsDetails", "infants"),
      grossCents,
      paidCents,
      currency,
      nightlyCents: optionalMoney(hosting._f_nightPrice),
      hostingCents: optionalMoney(hosting._f_total),
      extrasCents: extrasBreakdown.totalCents,
      extrasBreakdown,
      originName: optionalString(partner, "name"),
      agentName: optionalString(agent, "name"),
      operatorName: optionalString(operator, "name"),
      commissionCents,
      createdAt: optionalString(item, "creationDateTime") ?? optionalString(item, "creationDate"),
      idempotencyKey: `stays:reservation:${externalId}`,
      contentVersion,
    });
  }

  return reservations;
}

function parseStaysPayment(value: unknown): StaysPayment {
  if (!isRecord(value)) throw new StaysContractError();
  return {
    externalId: requiredString(value, "_id"),
    providerId: optionalString(value, "_idpaymentProvider"),
    type: requiredString(value, "type"),
    status: requiredString(value, "status"),
    amountCents: moneyToCents(value._f_val),
    expirationDate: optionalString(value, "expirationDate"),
    paymentDate: optionalString(value, "paymentDate"),
    competenceDate: optionalString(value, "competenceDate"),
    name: optionalString(value, "name"),
    description: optionalString(value, "desc"),
    feeCents: optionalMoney(value._f_fee),
    readOnly: value.readonly === true,
  };
}

/** Lista de formas de pagamento da Stays. Entrada fora do formato é ignorada (a forma do lançamento fica "outro"). */
export function parseStaysPaymentProviders(payload: unknown): StaysPaymentProvider[] {
  const list = Array.isArray(payload) ? payload : isRecord(payload) && Array.isArray(payload.data) ? payload.data : null;
  if (!list) throw new StaysContractError();
  const providers: StaysPaymentProvider[] = [];
  for (const value of list) {
    if (!isRecord(value)) continue;
    const externalId = optionalString(value, "_id");
    if (!externalId) continue;
    const title = isRecord(value._mstitle) ? optionalString(value._mstitle, "pt_BR") ?? optionalString(value._mstitle, "en_US") : null;
    const label = optionalString(value, "internalName") ?? title ?? optionalString(value, "name") ?? "";
    providers.push({ externalId, kind: optionalString(value, "type") ?? "", label });
  }
  return providers;
}

export function parseStaysPaymentsPartial(payload: unknown): { payments: StaysPayment[]; rejectedCount: number } {
  if (!Array.isArray(payload)) throw new StaysContractError();
  const payments: StaysPayment[] = [];
  let rejectedCount = 0;
  for (const value of payload) {
    try { payments.push(parseStaysPayment(value)); }
    catch { rejectedCount += 1; }
  }
  return { payments, rejectedCount };
}

export function parseStaysPayments(payload: unknown): StaysPayment[] {
  const result = parseStaysPaymentsPartial(payload);
  if (result.rejectedCount) throw new StaysContractError();
  return result.payments;
}

/**
 * Documentos do cadastro do titular na Stays (documents: [{ type: "cpf" | "passport" | "id", numb }]). Um CPF só
 * vale com os dígitos verificadores certos: documento do tipo "cpf" ou, nos outros tipos menos passaporte, um número
 * de 11 dígitos que fecha como CPF (há cadastros com o CPF no campo do RG). Nada aqui lança: documento torto é ignorado.
 */
export function staysClientDocuments(payload: Record<string, unknown>): Pick<StaysClient, "cpf" | "foreignDocument"> {
  const list = Array.isArray(payload.documents) ? payload.documents.filter(isRecord) : [];
  let cpf: string | null = null;
  let foreign = false;
  for (const document of list) {
    const type = typeof document.type === "string" ? document.type.trim().toLowerCase() : "";
    const raw = typeof document.numb === "string" || typeof document.numb === "number" ? String(document.numb) : "";
    if (type === "passport") { if (raw.trim()) foreign = true; continue; }
    const digits = onlyDigits(raw);
    if (!cpf && (type === "cpf" || digits.length === 11) && isValidCpf(digits)) cpf = digits;
  }
  return { cpf, foreignDocument: !cpf && foreign };
}

/**
 * Telefone do titular. O formato de phones[] na Stays não é documentado com precisão: cada item pode ser texto ou um
 * objeto com o número em iso, number, phone ou value. Fica o primeiro valor com 10 a 15 números; nada aqui lança.
 */
export function staysClientPhone(payload: Record<string, unknown>): string | null {
  const list = Array.isArray(payload.phones) ? payload.phones : [];
  for (const entry of list) {
    const candidates = typeof entry === "string" || typeof entry === "number" ? [entry]
      : isRecord(entry) ? [entry.iso, entry.number, entry.phone, entry.value] : [];
    for (const candidate of candidates) {
      if (typeof candidate !== "string" && typeof candidate !== "number") continue;
      const text = String(candidate).trim();
      if (!/^[\d\s()+\-.]+$/.test(text)) continue;
      const digits = onlyDigits(text);
      if (digits.length >= 10 && digits.length <= 15) return digits;
    }
  }
  return null;
}

/**
 * Número do passaporte do cadastro (documents: [{ type: "passport", numb }]): só letras e números, de 5 a 20, em
 * maiúsculas. Serve para não duplicar o cliente estrangeiro sem CPF. Nada aqui lança: documento torto é ignorado.
 */
export function staysPassport(payload: Record<string, unknown>): string | null {
  const list = Array.isArray(payload.documents) ? payload.documents.filter(isRecord) : [];
  for (const document of list) {
    if (typeof document.type !== "string" || document.type.trim().toLowerCase() !== "passport") continue;
    const raw = typeof document.numb === "string" || typeof document.numb === "number" ? String(document.numb) : "";
    const clean = raw.replace(/[\s.\-/]/g, "").toUpperCase();
    if (/^[A-Z0-9]{5,20}$/.test(clean)) return clean;
  }
  return null;
}

export function parseStaysClient(payload: unknown): StaysClient {
  if (!isRecord(payload)) throw new StaysContractError();
  return {
    name: requiredString(payload, "name"),
    email: optionalString(payload, "email"),
    source: optionalString(payload, "clientSource"),
    createdAt: optionalString(payload, "creationDate"),
    ...staysClientDocuments(payload),
    phone: staysClientPhone(payload),
    passport: staysPassport(payload),
  };
}

export function parseStaysGuests(payload: unknown): StaysGuest[] {
  if (!isRecord(payload) || !isRecord(payload.guestsDetails)) return [];
  const list = payload.guestsDetails.list;
  if (list === undefined) return [];
  if (!Array.isArray(list)) return [];
  const guests: StaysGuest[] = [];
  for (const value of list) {
    if (!isRecord(value)) continue;
    const name = optionalString(value, "name");
    if (!name) continue;
    const phones = Array.isArray(value.phones) ? value.phones : [];
    const firstPhone = phones.find(isRecord);
    // Documentos e telefone do hóspede: a Stays pode trazer na ficha de cada hóspede o mesmo documents[]/phones[] do
    // cadastro do titular (formato não documentado; sem eles, ficam nulos e o cliente é reconhecido pelo nome na reserva).
    const { cpf } = staysClientDocuments(value);
    const guest: StaysGuest = {
      name,
      email: optionalString(value, "email"),
      phoneCountry: firstPhone ? optionalString(firstPhone, "iso") : null,
      type: optionalString(value, "type"),
      primary: value.primary === true,
    };
    const passport = cpf ? null : staysPassport(value);
    const phone = staysClientPhone(value);
    const staysId = optionalString(value, "_idclient") ?? optionalString(value, "_id");
    if (cpf) guest.cpf = cpf;
    if (passport) guest.passport = passport;
    if (phone) guest.phone = phone;
    if (staysId) guest.staysId = staysId;
    const staysClientId = optionalString(value, "_idclient");
    if (staysClientId) guest.staysClientId = staysClientId;
    guests.push(guest);
  }
  return guests;
}

/**
 * A API externa pode omitir a marca `primary` quando há apenas um hóspede.
 * Nesse caso a identidade é inequívoca; nunca inferimos um titular em listas
 * com múltiplos hóspedes.
 */
export function getStaysPrimaryGuestName(guests: readonly StaysGuest[]): string | null {
  return guests.find((guest) => guest.primary)?.name
    ?? (guests.length === 1 ? guests[0]?.name ?? null : null);
}

const listingStatuses = new Set<StaysListingCore["status"]>(["active", "inactive", "hidden", "draft"]);

export function parseStaysListings(payload: unknown): StaysListingCore[] {
  if (!Array.isArray(payload)) throw new StaysContractError();
  const listings: StaysListingCore[] = [];

  for (const item of payload) {
    if (!isRecord(item)) throw new StaysContractError();
    const externalId = requiredString(item, "_id");
    const reference = requiredString(item, "id");
    const status = requiredString(item, "status");
    if (!listingStatuses.has(status as StaysListingCore["status"])) throw new StaysContractError();
    listings.push({
      externalId,
      reference,
      status: status as StaysListingCore["status"],
      internalName: requiredString(item, "internalName"),
      title: localizedString(item._mstitle),
      propertyType: nestedLocalizedString(item, "_t_propertyTypeMeta"),
      subtype: requiredString(item, "subtype"),
      maxGuests: nonNegativeInteger(item._i_maxGuests),
      rooms: nonNegativeInteger(item._i_rooms),
      beds: nonNegativeInteger(item._i_beds),
      bathrooms: nonNegativeNumber(item._f_bathrooms),
      squareMeters: nonNegativeNumber(item._f_square),
      currency: requiredString(item, "deff_curr"),
      instantBooking: requiredBoolean(item, "instantBooking"),
    });
  }

  return listings;
}

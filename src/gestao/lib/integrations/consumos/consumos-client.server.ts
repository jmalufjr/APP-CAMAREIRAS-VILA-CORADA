import "server-only";

const HOMOLOGATION_BASE = "https://app-camareiras-vila-corada-git-homologacao-v-corada.vercel.app/api/integration/v1";
const PRODUCTION_BASE = "https://app-camareiras-vila-corada.vercel.app/api/integration/v1";
const MAX_PAGES = 100;
export type ConsumptionSource = "homologation" | "production";

export type ConsumptionItem = {
  id: string;
  product_id: string | null;
  category: "minibar" | "pool_bar";
  description: string;
  quantity: number;
  total_cents: number;
  service_charge_cents: number;
};

export type ConsumptionAccount = {
  account_id: string;
  property_id: "vila-corada";
  room_id: string;
  version: number;
  status: "open" | "closed_pending_payment" | "paid";
  room_number: string;
  guest_slot: string;
  reservation: { stays_id: string | null; link_status: "linked" | "unlinked" };
  items: ConsumptionItem[];
  payment_data_quality: "complete" | "not_recorded";
  totals: { gross_cents: number; service_charge_cents: number; total_cents: number; reported_paid_cents: number | null };
  updated_at: string;
};

export type ConsumptionRoom = { id: string; number: string; stays_listing_id: string | null };

type ConsumptionResult =
  | { state: "ready"; source: ConsumptionSource; accounts: ConsumptionAccount[] }
  | { state: "unconfigured"; source: ConsumptionSource }
  | { state: "unavailable"; source: ConsumptionSource; issue: string };

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isCents(value: unknown): value is number {
  return Number.isSafeInteger(value) && typeof value === "number" && value >= 0;
}

function parseAccount(value: unknown, reportIssue?: (issue: string) => void): ConsumptionAccount | null {
  const invalid = (issue: string) => { reportIssue?.(issue); return null; };
  if (!isRecord(value) || !isRecord(value.reservation) || !isRecord(value.totals) || !Array.isArray(value.items)) return invalid("account_shape");
  if (typeof value.account_id !== "string" || !value.account_id || typeof value.room_number !== "string"
    || typeof value.room_id !== "string" || !value.room_id || value.property_id !== "vila-corada"
    || value.currency !== "BRL" || !Number.isSafeInteger(value.version) || Number(value.version) < 1
    || typeof value.guest_slot !== "string" || typeof value.updated_at !== "string") return invalid("account_identity");
  if (!["open", "closed_pending_payment", "paid"].includes(String(value.status))) return invalid("account_status");
  if (!["linked", "unlinked"].includes(String(value.reservation.link_status))) return invalid("reservation_status");
  if (value.reservation.stays_id !== null && typeof value.reservation.stays_id !== "string") return invalid("reservation_id");
  if ((value.reservation.link_status === "linked") !== (typeof value.reservation.stays_id === "string" && value.reservation.stays_id.length > 0)) return invalid("reservation_link");
  if (!["complete", "not_recorded"].includes(String(value.payment_data_quality))) return invalid("payment_quality");
  const totals = value.totals;
  if (!isCents(totals.gross_cents) || !isCents(totals.service_charge_cents) || !isCents(totals.total_cents)
    || (totals.reported_paid_cents !== null && !isCents(totals.reported_paid_cents))) return invalid("amount_fields");
  const items: ConsumptionItem[] = [];
  for (const item of value.items) {
    if (!isRecord(item) || typeof item.id !== "string" || typeof item.description !== "string"
      || (item.product_id !== undefined && (typeof item.product_id !== "string" || !item.product_id))
      || !["minibar", "pool_bar"].includes(String(item.category)) || !isCents(item.quantity)
      || !isCents(item.total_cents) || !isCents(item.service_charge_cents)) return invalid("item_fields");
    items.push({ id: item.id, product_id: typeof item.product_id === "string" ? item.product_id : null,
      description: item.description, category: item.category as ConsumptionItem["category"],
      quantity: item.quantity, total_cents: item.total_cents, service_charge_cents: item.service_charge_cents });
  }
  if (totals.gross_cents + totals.service_charge_cents !== totals.total_cents
    || items.reduce((sum, item) => sum + item.total_cents, 0) !== totals.total_cents
    || !Number.isFinite(Date.parse(value.updated_at))) return invalid("amount_balance_or_date");
  return {
    account_id: value.account_id, property_id: "vila-corada", room_id: value.room_id, version: Number(value.version),
    status: value.status as ConsumptionAccount["status"],
    room_number: value.room_number, guest_slot: value.guest_slot,
    reservation: { stays_id: value.reservation.stays_id, link_status: value.reservation.link_status as "linked" | "unlinked" },
    items, payment_data_quality: value.payment_data_quality as ConsumptionAccount["payment_data_quality"],
    totals: { gross_cents: totals.gross_cents, service_charge_cents: totals.service_charge_cents,
      total_cents: totals.total_cents, reported_paid_cents: totals.reported_paid_cents },
    updated_at: value.updated_at,
  };
}

function connection() {
  const source: ConsumptionSource = process.env.CONSUMOS_SOURCE === "production" ? "production" : "homologation";
  const token = (source === "production" ? process.env.CONSUMOS_PRODUCTION_SERVICE_TOKEN : process.env.CONSUMOS_HOMOLOGATION_SERVICE_TOKEN)?.trim();
  const bypass = source === "homologation" ? process.env.CONSUMOS_HOMOLOGATION_VERCEL_BYPASS?.trim() : undefined;
  return { source, token, bypass, base: source === "production" ? PRODUCTION_BASE : HOMOLOGATION_BASE };
}

/** One bounded retry for transient GET failures; never retry authentication or invalid data. */
async function fetchConsumptionPage(url: URL, token: string): Promise<Response> {
  for (let attempt = 0; attempt < 2; attempt += 1) {
    try {
      const response = await fetch(url, { headers: { Authorization: `Bearer ${token}`, Accept: "application/json" },
        cache: "no-store", redirect: "manual", signal: AbortSignal.timeout(12000) });
      if (response.ok || ![429, 500, 502, 503, 504].includes(response.status) || attempt === 1) return response;
    } catch (caught) {
      if (attempt === 1) throw caught;
    }
    await new Promise(resolve => setTimeout(resolve, 250));
  }
  throw new Error("CONSUMOS_FETCH_UNAVAILABLE");
}

async function readEndpoint(path: string): Promise<unknown> {
  const { source, token, bypass, base } = connection();
  if (!token || (source === "homologation" && !bypass)) throw new Error("CONSUMOS_UNCONFIGURED");
  const url = new URL(`${base}/${path}`);
  if (bypass) url.searchParams.set("x-vercel-protection-bypass", bypass);
  const response = await fetchConsumptionPage(url, token);
  if (!response.ok) throw new Error("CONSUMOS_UNAVAILABLE");
  return response.json();
}

export async function getConsumptionAccount(accountId: string): Promise<ConsumptionAccount | null> {
  if (!/^[0-9a-f-]{36}$/i.test(accountId)) return null;
  try { return parseAccount(await readEndpoint(`stay-accounts/${accountId}`)); } catch { return null; }
}

export async function listConsumptionRooms(): Promise<ConsumptionRoom[] | null> {
  try {
    const body = await readEndpoint("rooms");
    if (!isRecord(body) || !Array.isArray(body.data) || body.has_more !== false) return null;
    const rooms: ConsumptionRoom[] = [];
    for (const raw of body.data) {
      if (!isRecord(raw) || raw.property_id !== "vila-corada" || typeof raw.id !== "string" || !raw.id
        || typeof raw.number !== "string" || (raw.stays_listing_id !== null && typeof raw.stays_listing_id !== "string")) return null;
      rooms.push({ id: raw.id, number: raw.number, stays_listing_id: raw.stays_listing_id });
    }
    return rooms;
  } catch { return null; }
}

export async function listConsumptionAccounts(): Promise<ConsumptionResult> {
  const source: ConsumptionSource = process.env.CONSUMOS_SOURCE === "production" ? "production" : "homologation";
  const token = (source === "production"
    ? process.env.CONSUMOS_PRODUCTION_SERVICE_TOKEN
    : process.env.CONSUMOS_HOMOLOGATION_SERVICE_TOKEN)?.trim();
  const bypass = source === "homologation" ? process.env.CONSUMOS_HOMOLOGATION_VERCEL_BYPASS?.trim() : undefined;
  if (!token || (source === "homologation" && !bypass)) return { state: "unconfigured", source };
  const base = source === "production" ? PRODUCTION_BASE : HOMOLOGATION_BASE;
  const accounts: ConsumptionAccount[] = [];
  const ids = new Set<string>();
  const cursors = new Set<string>();
  let cursor: string | null = null;
  try {
    for (let page = 0; page < MAX_PAGES; page += 1) {
      const url = new URL(`${base}/stay-accounts`);
      url.searchParams.set("limit", "100");
      if (bypass) url.searchParams.set("x-vercel-protection-bypass", bypass);
      if (cursor) url.searchParams.set("cursor", cursor);
      const response = await fetchConsumptionPage(url, token);
      if (!response.ok) return { state: "unavailable", source, issue: `http_${response.status ?? 0}` };
      const body: unknown = await response.json();
      if (!isRecord(body) || !Array.isArray(body.data) || typeof body.has_more !== "boolean") return { state: "unavailable", source, issue: "page_shape" };
      for (const raw of body.data) {
        let issue = "account_unknown";
        const account = parseAccount(raw, value => { issue = value; });
        if (!account) return { state: "unavailable", source, issue };
        if (ids.has(account.account_id)) return { state: "unavailable", source, issue: "duplicate_account" };
        ids.add(account.account_id);
        accounts.push(account);
      }
      if (!body.has_more) return { state: "ready", source, accounts };
      if (typeof body.next_cursor !== "string" || !body.next_cursor || cursors.has(body.next_cursor)) return { state: "unavailable", source, issue: "pagination_cursor" };
      cursors.add(body.next_cursor);
      cursor = body.next_cursor;
    }
  } catch (caught) {
    // Não exponha URL com bypass, token, respostas nem dados das contas em logs.
    return { state: "unavailable", source, issue: caught instanceof Error && (caught.name === "TimeoutError" || caught.name === "AbortError") ? "timeout" : "network_or_json" };
  }
  return { state: "unavailable", source, issue: "pagination_limit" };
}

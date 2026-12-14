import "server-only";

import { createAdminClient } from "@/lib/supabase/admin";
import { ConsumptionReadError, readAccountsFor, readBillById, readBillsPage } from "./consumos-direct-reader.server";

// A área de gestão mora dentro do sistema principal: as contas de consumo são lidas
// direto do banco (schema public), no servidor. Não há chamada HTTP nem token de serviço.
// A leitura é feita em lote (consumos-direct-reader.server.ts): 3 consultas por página de
// contas, em vez de 2 consultas por conta, e erro na leitura dos itens nunca vira conta zerada.
// Somente leitura: nada aqui grava em tabela do sistema principal.
const PAGE_SIZE = 50;
const MAX_PAGES = 200;
/** Mantido para o retrato salvo e para as telas: a origem agora é sempre o banco do próprio sistema. */
export type ConsumptionSource = "production";
const SOURCE: ConsumptionSource = "production";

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

type DirectClient = ReturnType<typeof createAdminClient>;

const sameAddress = (a: string, b: string) => a.trim().replace(/\/+$/, "").toLowerCase() === b.trim().replace(/\/+$/, "").toLowerCase();

/**
 * As contas são lidas pelo endereço do sistema principal (NEXT_PUBLIC_SUPABASE_URL) e as cobranças
 * da área são gravadas pelo endereço SUPABASE_URL. Se os dois existirem e apontarem para bancos
 * diferentes, a leitura é recusada: ler de um banco e gravar em outro nunca pode passar em silêncio.
 */
export function directClient(): DirectClient | "mismatch" | null {
  const address = process.env.NEXT_PUBLIC_SUPABASE_URL?.trim();
  if (!address || !process.env.SUPABASE_SERVICE_ROLE_KEY?.trim()) return null;
  const writeAddress = process.env.SUPABASE_URL?.trim();
  if (writeAddress && !sameAddress(writeAddress, address)) return "mismatch";
  return createAdminClient();
}

export async function getConsumptionAccount(accountId: string): Promise<ConsumptionAccount | null> {
  if (!/^[0-9a-f-]{36}$/i.test(accountId)) return null;
  try {
    const client = directClient();
    if (!client || client === "mismatch") return null;
    const bill = await readBillById(client, accountId);
    if (!bill) return null;
    const [account] = await readAccountsFor(client, [bill]);
    // Passar por JSON garante exatamente o mesmo formato que as telas já recebiam.
    return parseAccount(JSON.parse(JSON.stringify(account)));
  } catch { return null; }
}

export async function listConsumptionRooms(): Promise<ConsumptionRoom[] | null> {
  try {
    const client = directClient();
    if (!client || client === "mismatch") return null;
    const { data, error } = await client.from("rooms").select("id, number, stays_listing_id").order("position");
    if (error || !Array.isArray(data)) return null;
    const rooms: ConsumptionRoom[] = [];
    for (const raw of data as unknown[]) {
      if (!isRecord(raw) || typeof raw.id !== "string" || !raw.id || typeof raw.number !== "string"
        || (raw.stays_listing_id !== null && typeof raw.stays_listing_id !== "string")) return null;
      rooms.push({ id: raw.id, number: raw.number, stays_listing_id: raw.stays_listing_id });
    }
    return rooms;
  } catch { return null; }
}

async function scanConsumptionAccounts(): Promise<ConsumptionResult> {
  const unavailable = (issue: string): ConsumptionResult => ({ state: "unavailable", source: SOURCE, issue });
  try {
    const client = directClient();
    if (client === "mismatch") return unavailable("database_mismatch");
    if (!client) return unavailable("database_unconfigured");
    // A contagem prévia impede que uma listagem cortada seja exibida como completa.
    const { count, error } = await client.from("room_bills").select("id", { count: "exact", head: true })
      .not("room_id", "is", null);
    if (error || typeof count !== "number") return unavailable("database_error");
    const accounts: ConsumptionAccount[] = [];
    const ids = new Set<string>();
    let cursor: string | null = null;
    for (let page = 0; page < MAX_PAGES; page += 1) {
      const bills = await readBillsPage(client, cursor, PAGE_SIZE);
      const raws: unknown = JSON.parse(JSON.stringify(await readAccountsFor(client, bills)));
      if (!Array.isArray(raws) || raws.length !== bills.length) return unavailable("page_shape");
      for (const raw of raws) {
        let issue = "account_unknown";
        const account = parseAccount(raw, value => { issue = value; });
        if (!account) return unavailable(issue);
        if (ids.has(account.account_id)) return unavailable("duplicate_account");
        ids.add(account.account_id);
        accounts.push(account);
      }
      if (bills.length < PAGE_SIZE) return accounts.length < count ? unavailable("accounts_incomplete")
        : { state: "ready", source: SOURCE, accounts };
      const next = bills[bills.length - 1].id;
      if (typeof next !== "string" || !next || next === cursor) return unavailable("pagination_cursor");
      cursor = next;
    }
    return unavailable("pagination_limit");
  } catch (error) {
    // Não registre dados das contas nem detalhes da conexão em logs.
    return unavailable(error instanceof ConsumptionReadError ? error.issue : "database_error");
  }
}

let scanInFlight: Promise<ConsumptionResult> | null = null;

/** Pedidos que chegam enquanto uma leitura completa está em andamento aproveitam a mesma leitura. */
export function listConsumptionAccounts(): Promise<ConsumptionResult> {
  if (scanInFlight) return scanInFlight;
  const scan = scanConsumptionAccounts().finally(() => { if (scanInFlight === scan) scanInFlight = null; });
  scanInFlight = scan;
  return scan;
}

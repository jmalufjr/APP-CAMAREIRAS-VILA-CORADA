import "server-only";
import { createClient } from "@supabase/supabase-js";
import { accountHintMatches, parseBankStatement } from "./bank-statement-import";
import {
  PENDING_CREDIT_CATEGORIES, REFUND_CATEGORY, bankSituation, cleanSearch, payerName, proximity, rankCandidates, receiptBankState, samePerson, searchAmountRange, searchesText,
  type BankDirection, type BankSituation, type BankSituationFilter, type MatchReference, type ReceiptBankState, type ReceiptScope,
} from "./bank-entry-situation";
import type { FinancialAccountKind } from "./financial-accounts";
import { receiptMatchesSearch } from "./transactions-view";
import { batchDisplayTitle } from "./ota-batch-policy";
import { monthDateRange, receiptKind, type ReceiptKind } from "./transaction-classification";

export type BankEntry = {
  id: string; postedOn: string; amountCents: number; description: string;
  documentNumber: string | null; bankType: string | null; matchedAt: string | null;
  situation: BankSituation;
  /** Nome de quem pagou, tirado do fim da descrição (null quando não dá para reconhecer). */
  payerName: string | null;
  categoryCode: string | null; categoryLabel: string | null; categoryNote: string | null;
  reservationReference: string | null;
  /** Diferença aceita na conciliação (banco − sistema), somada no grupo inteiro e repetida em todas as linhas do grupo. */
  differenceCents: number;
  /** Quantos créditos fazem parte do mesmo grupo de conciliação (0 quando não está conciliado). */
  groupSize: number;
  receipts: { id: string; code: string; amountCents: number }[];
  /** Entrada conciliada: devoluções ao hóspede descontadas do grupo. */
  refunds: LinkedEntry[];
  /** Saída: entrada conciliada da qual esta devolução foi descontada. null = saída comum. */
  refundOf: LinkedEntry | null;
};
export type LinkedEntry = { id: string; postedOn: string; amountCents: number; payerName: string | null };
/** Saída que pode ser descontada do que está marcado. likely = mesma pessoa que pagou. */
export type RefundCandidate = LinkedEntry & { description: string; likely: boolean };
/** Só conta de banco tem extrato. As outras (cartão, caixa, outros) mostram apenas as entradas lançadas no sistema. */
export type BankAccountChoice = { id: string; name: string; bankName: string | null; active: boolean; kind: FinancialAccountKind };
export type BankCategory = { code: string; label: string; direction: BankDirection };
export type ReceiptReservation = { reference: string; externalId: string; guestName: string | null; listingName: string | null; cents: number };
export type ReceiptContext = {
  /** Reservas que receberam parte desta entrada, da maior parte para a menor (no máximo 8; ver reservationCount). */
  reservations: ReceiptReservation[]; reservationCount: number;
  /** Hóspede da reserva principal. */
  guestName: string | null;
  /** Lote de repasse de OTA que esta entrada recebeu. */
  batch: { title: string; channel: string } | null;
  kind: ReceiptKind;
};
export type ReceiptCandidate = {
  id: string; code: string; date: string; amountCents: number; description: string; status: string;
  /** Forma de recebimento: bank_transfer | pix | cash | credit_card | debit_card | other. */
  method: string;
  matched: boolean; bankState: ReceiptBankState;
  reservations: ReceiptReservation[]; reservationCount: number; guestName: string | null;
  batch: { title: string; channel: string } | null;
  /** Só com referência (algo marcado no banco): distância em centavos e em dias, e se é "Sugestão". */
  amountDeltaCents: number | null; dayDistance: number | null; suggestion: boolean;
};
export type BankImport = { id: string; format: "ofx" | "xlsx"; periodFrom: string; periodTo: string;
  totalRows: number; insertedRows: number; importedAt: string };

export type BankDb = ReturnType<typeof client>;
type DbError = { message?: string; code?: string } | null | undefined;
const MIGRATION_HINT = /Could not find the (function|table)|does not exist|schema cache|PGRST20[245]|42703|42P01|42883/i;
/** Erro de leitura: migration 14 ausente vira BANK_MIGRATION_REQUIRED; o resto, BANK_UNAVAILABLE. */
export function bankReadError(error: DbError): Error {
  return new Error(MIGRATION_HINT.test(`${error?.code ?? ""} ${error?.message ?? ""}`) ? "BANK_MIGRATION_REQUIRED" : "BANK_UNAVAILABLE");
}
const RPC_CODES = ["BANK_MATCH_AMOUNT_MISMATCH", "BANK_MATCH_INVALID", "BANK_MATCH_FORBIDDEN", "BANK_RECEIPT_UNAVAILABLE", "BANK_ENTRY_UNAVAILABLE",
  "BANK_REFUND_UNAVAILABLE", "BANK_RECEIPT_CHANGED", "BANK_CATEGORY_INVALID", "BANK_ACCOUNT_UNAVAILABLE"] as const;
function rpcErrorCode(error: DbError, fallback: string): string {
  const message = `${error?.code ?? ""} ${error?.message ?? ""}`;
  return RPC_CODES.find(code => message.includes(code)) ?? (MIGRATION_HINT.test(message) ? "BANK_MIGRATION_REQUIRED" : fallback);
}

function client() {
  if (!process.env.SUPABASE_URL || !process.env.SUPABASE_SERVICE_ROLE_KEY) throw new Error("BANK_UNAVAILABLE");
  return createClient(process.env.SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY,
    { db: { schema: "gestao" }, auth: { autoRefreshToken: false, persistSession: false } });
}
async function scope() {
  const db = client();
  const { data, error } = await db.from("properties").select("id").eq("name", "Vila Corada").maybeSingle();
  if (error || !data?.id) throw new Error("BANK_UNAVAILABLE");
  return { db, property: data.id as string };
}
/** Cliente de serviço + propriedade, para os outros arquivos de servidor do financeiro que leem o extrato. */
export const bankScope = scope;
async function requireBankAccount(db: BankDb, property: string, accountId: string) {
  const account = await db.from("financial_accounts").select("id").eq("property_id", property).eq("kind", "bank").eq("id", accountId).maybeSingle();
  if (account.error) throw bankReadError(account.error);
  if (!account.data) throw new Error("BANK_ACCOUNT_UNAVAILABLE");
}
type PageResult<T> = PromiseLike<{ data: T[] | null; error: DbError }>;
/** Lê tudo em páginas de 1000. `build` tem de ordenar por uma coluna estável. */
export async function readAllRows<T>(build: (from: number, to: number) => PromiseLike<{ data: unknown; error: DbError }>, limit = 100_000): Promise<T[]> {
  const rows: T[] = [];
  for (let offset = 0; offset < limit; offset += 1000) {
    const { data, error } = await (build(offset, offset + 999) as PageResult<T>);
    if (error) throw bankReadError(error);
    rows.push(...(data ?? []));
    if ((data ?? []).length < 1000) return rows;
  }
  throw new Error("BANK_UNAVAILABLE");
}
/** `.in()` com muitos ids estoura o tamanho da URL: consulta em blocos e junta. */
export async function readByIds<T>(ids: readonly string[],
  build: (chunk: string[], from: number, to: number) => PromiseLike<{ data: unknown; error: DbError }>, size = 120): Promise<T[]> {
  const unique = [...new Set(ids)];
  const rows: T[] = [];
  for (let offset = 0; offset < unique.length; offset += size) {
    const chunk = unique.slice(offset, offset + size);
    rows.push(...await readAllRows<T>((from, to) => build(chunk, from, to)));
  }
  return rows;
}

/** Todas as contas da Conciliação, com as de banco na frente. */
export async function listReconciliationAccounts(): Promise<BankAccountChoice[]> {
  const { db, property } = await scope();
  const { data, error } = await db.from("financial_accounts").select("id,name,bank_name,active,kind")
    .eq("property_id", property).order("name").limit(100);
  if (error) throw new Error("BANK_UNAVAILABLE");
  return (data ?? []).map((row): BankAccountChoice => ({ id: row.id, name: row.name, bankName: row.bank_name, active: row.active, kind: row.kind }))
    .sort((a, b) => Number(b.kind === "bank") - Number(a.kind === "bank"));
}

/** Categorias ativas, na ordem de exibição. direction filtra por sentido (entrada ou saída). */
export async function listBankCategories(direction?: BankDirection | null): Promise<BankCategory[]> {
  const { db } = await scope();
  let query = db.from("bank_entry_categories").select("code,label,direction").eq("active", true);
  if (direction) query = query.eq("direction", direction);
  const { data, error } = await query.order("position").order("code").limit(500);
  if (error) throw bankReadError(error);
  return (data ?? []).map(row => ({ code: row.code, label: row.label, direction: row.direction }));
}
/** Rótulo de todas as categorias (inclusive inativas), para mostrar o nome em movimentos já classificados. */
export async function bankCategoryLabels(db: BankDb): Promise<Map<string, string>> {
  const { data, error } = await db.from("bank_entry_categories").select("code,label").limit(1000);
  if (error) throw bankReadError(error);
  return new Map((data ?? []).map(row => [row.code as string, row.label as string]));
}

/** Linhas por página nas listas da Conciliação. */
export const BANK_PAGE_SIZE = 50;
/** PostgREST responde 416 (PGRST103) quando o início da página pedida passa do total. */
const isRangeError = (error: DbError) => !!error && /PGRST103|range not satisfiable/i.test(`${error.code ?? ""} ${error.message ?? ""}`);
export const BANK_ENTRY_COLUMNS = "id,account_id,posted_on,amount_cents,description,document_number,bank_type,matched_at,category_code,category_note,reservation_reference,difference_cents,refund_of_entry_id";
export type BankEntryRow = {
  id: string; account_id: string; posted_on: string; amount_cents: number | string; description: string; document_number: string | null;
  bank_type: string | null; matched_at: string | null; category_code: string | null; category_note: string | null;
  reservation_reference: string | null; difference_cents: number | string | null;
  refund_of_entry_id?: string | null;
};
type LinkedRow = { id: string; posted_on: string; amount_cents: number | string; description: string };
const LINKED_COLUMNS = "id,posted_on,amount_cents,description";
const linkedEntry = (row: LinkedRow): LinkedEntry => ({ id: row.id, postedOn: row.posted_on, amountCents: Number(row.amount_cents), payerName: payerName(row.description ?? "") });
/** Para cada saída descontada, a entrada conciliada de que ela saiu. */
export async function refundedCredits(db: BankDb, property: string, rows: readonly BankEntryRow[]): Promise<Map<string, LinkedEntry>> {
  const ids = rows.flatMap(row => row.refund_of_entry_id ? [row.refund_of_entry_id] : []);
  const credits = await readByIds<LinkedRow>(ids, (chunk, from, to) => db.from("bank_statement_entries").select(LINKED_COLUMNS)
    .eq("property_id", property).in("id", chunk).order("id").range(from, to));
  return new Map(credits.map(row => [row.id, linkedEntry(row)]));
}
/** Devoluções descontadas de cada entrada conciliada. */
export async function deductedRefunds(db: BankDb, property: string, entryIds: readonly string[]): Promise<Map<string, LinkedEntry[]>> {
  const rows = await readByIds<LinkedRow & { refund_of_entry_id: string }>(entryIds, (chunk, from, to) => db.from("bank_statement_entries")
    .select(`${LINKED_COLUMNS},refund_of_entry_id`).eq("property_id", property).in("refund_of_entry_id", chunk).order("id").range(from, to));
  const refunds = new Map<string, LinkedEntry[]>();
  for (const row of rows) refunds.set(row.refund_of_entry_id, [...(refunds.get(row.refund_of_entry_id) ?? []), linkedEntry(row)]);
  return refunds;
}
/** Filtro para usar em `.or()`. Valor ("150" ou "150,35"): só pelo valor. Texto: descrição, documento, reserva e observação da classificação. */
export function bankEntrySearchFilter(search: string | null | undefined): string | null {
  const text = cleanSearch(search ?? "");
  const amount = searchAmountRange(search ?? "");
  const parts: string[] = [];
  if (text && searchesText(search ?? "")) {
    // Entre as palavras pode haver outras ("maria silva" acha MARIA DA SILVA). O extrato vem sem acento: procura dos dois jeitos.
    for (const pattern of new Set([text, text.normalize("NFD").replace(/\p{M}/gu, "")].map(value => `%${value.replace(/ /g, "%")}%`)))
      for (const column of ["description", "document_number", "reservation_reference", "category_note"]) parts.push(`${column}.ilike."${pattern}"`);
  }
  if (amount) parts.push(`and(amount_cents.gte.${amount.from},amount_cents.lte.${amount.to})`, `and(amount_cents.gte.${-amount.to},amount_cents.lte.${-amount.from})`);
  return parts.length ? parts.join(",") : null;
}
export function mapBankEntry(row: BankEntryRow, labels: Map<string, string>,
  links: Partial<Pick<BankEntry, "differenceCents" | "groupSize" | "receipts" | "refunds" | "refundOf">> = {}): BankEntry {
  const amountCents = Number(row.amount_cents);
  return {
    id: row.id, postedOn: row.posted_on, amountCents, description: row.description, documentNumber: row.document_number,
    bankType: row.bank_type, matchedAt: row.matched_at,
    situation: bankSituation({ amountCents, matchedAt: row.matched_at, categoryCode: row.category_code }),
    payerName: payerName(row.description ?? ""),
    categoryCode: row.category_code, categoryLabel: row.category_code ? labels.get(row.category_code) ?? row.category_code : null,
    categoryNote: row.category_note, reservationReference: row.reservation_reference,
    differenceCents: Number(row.difference_cents ?? 0), groupSize: row.matched_at ? 1 : 0, receipts: [], refunds: [], refundOf: null, ...links,
  };
}

/** Resultado da busca por situação. null = sem busca (os números vêm do resumo). */
export type BankSearchCounts = Partial<Record<BankSituationFilter, number>>;
export async function listBankEntries(input: {
  accountId: string; page: number; direction?: BankDirection | null; situation?: BankSituationFilter;
  category?: string | null; search?: string | null; month?: string | null;
}) {
  const { db, property } = await scope();
  await requireBankAccount(db, property, input.accountId);
  const situation = input.situation ?? "all";
  let page = Math.max(1, Math.min(100_000, input.page));
  // Saída nunca é conciliada: o filtro não tem o que mostrar.
  if (input.direction === "debit" && situation === "matched") return { entries: [] as BankEntry[], count: 0, page, counts: null };
  const range = input.month ? monthRange(input.month) : null;
  const searchFilter = bankEntrySearchFilter(input.search);
  const filtered = (columns: string, head: boolean, situation = input.situation ?? "all", category = input.category) => {
    let query = db.from("bank_statement_entries").select(columns, { count: "exact", head })
      .eq("property_id", property).eq("account_id", input.accountId);
    if (input.direction === "credit") query = query.gt("amount_cents", 0);
    if (input.direction === "debit") query = query.lt("amount_cents", 0);
    if (situation === "matched") query = query.not("matched_at", "is", null).gt("amount_cents", 0);
    // Categoria pendente (consumo, hospedagem sem lançamento…) ainda espera a entrada do sistema: conta como "Pendente".
    const pending = `(${PENDING_CREDIT_CATEGORIES.join(",")})`;
    if (situation === "classified") query = query.not("category_code", "is", null).not("category_code", "in", pending);
    if (situation === "open") query = query.is("matched_at", null).or(`category_code.is.null,category_code.in.${pending}`);
    if (category) query = query.eq("category_code", category);
    if (range) query = query.gte("posted_on", range.from).lte("posted_on", range.to);
    if (searchFilter) query = query.or(searchFilter);
    return query;
  };
  const readPage = (target: number) => filtered(BANK_ENTRY_COLUMNS, false).order("posted_on", { ascending: false }).order("id", { ascending: false })
    .range((target - 1) * BANK_PAGE_SIZE, target * BANK_PAGE_SIZE - 1);
  // Na busca, quantos há em cada situação: quem procura um pagamento vê logo se ele já foi conciliado.
  const countOf = async (value: BankSituationFilter) => {
    const counted = await filtered("id", true, value, null);
    if (counted.error) throw bankReadError(counted.error);
    return counted.count ?? 0;
  };
  const countAll = async (): Promise<BankSearchCounts | null> => {
    if (!searchFilter || !input.direction) return null;
    const values = input.direction === "debit" ? ["open", "classified", "all"] as const : ["open", "matched", "classified", "all"] as const;
    return Object.fromEntries(await Promise.all(values.map(async value => [value, await countOf(value)] as const)));
  };
  const [first, counts] = await Promise.all([readPage(page), countAll()]);
  let { data, error, count } = first;
  // A página pedida deixou de existir (o que havia nela foi conciliado ou classificado): volta para a última que existe,
  // em vez de responder erro ou "nada em aberto" enquanto ainda há itens nas páginas anteriores.
  const outOfRange = isRangeError(error);
  if (page > 1 && (outOfRange || (!error && !(data ?? []).length))) {
    let total = count ?? 0;
    if (outOfRange) {
      const counted = await filtered("id", true);
      if (counted.error) throw bankReadError(counted.error);
      total = counted.count ?? 0;
    }
    page = Math.max(1, Math.ceil(total / BANK_PAGE_SIZE));
    if (total === 0) return { entries: [] as BankEntry[], count: 0, page, counts };
    ({ data, error, count } = await readPage(page));
  }
  if (error) throw bankReadError(error);
  const rows = (data ?? []) as unknown as BankEntryRow[];
  const labels = rows.some(row => row.category_code) ? await bankCategoryLabels(db) : new Map<string, string>();

  // Conciliadas: entradas ligadas a cada crédito e o grupo inteiro (para somar a diferença e contar os créditos).
  const matchedIds = rows.filter(row => row.matched_at).map(row => row.id);
  type MatchRow = { entry_id: string; receipt_id: string };
  const ownMatches = await readByIds<MatchRow>(matchedIds, (chunk, from, to) => db.from("bank_statement_matches").select("entry_id,receipt_id")
    .eq("property_id", property).eq("account_id", input.accountId).is("revoked_at", null).in("entry_id", chunk).order("id").range(from, to));
  const receiptIds = [...new Set(ownMatches.map(match => match.receipt_id))];
  const groupMatches = await readByIds<MatchRow>(receiptIds, (chunk, from, to) => db.from("bank_statement_matches").select("entry_id,receipt_id")
    .eq("property_id", property).eq("account_id", input.accountId).is("revoked_at", null).in("receipt_id", chunk).order("id").range(from, to));
  const linkedReceipts = await readByIds<{ id: string; receipt_code: string; amount_cents: number | string }>(receiptIds, (chunk, from, to) =>
    db.from("financial_receipts").select("id,receipt_code,amount_cents").eq("property_id", property).in("id", chunk).order("id").range(from, to));
  const receiptById = new Map(linkedReceipts.map(receipt => [receipt.id, receipt]));
  const entriesByReceipt = new Map<string, Set<string>>();
  for (const match of groupMatches) entriesByReceipt.set(match.receipt_id, (entriesByReceipt.get(match.receipt_id) ?? new Set<string>()).add(match.entry_id));
  const differenceByEntry = new Map(rows.map(row => [row.id, Number(row.difference_cents ?? 0)]));
  const outsidePage = [...new Set(groupMatches.map(match => match.entry_id))].filter(id => !differenceByEntry.has(id));
  const outsideRows = await readByIds<{ id: string; difference_cents: number | string | null }>(outsidePage, (chunk, from, to) =>
    db.from("bank_statement_entries").select("id,difference_cents").eq("property_id", property).eq("account_id", input.accountId)
      .in("id", chunk).order("id").range(from, to));
  for (const row of outsideRows) differenceByEntry.set(row.id, Number(row.difference_cents ?? 0));
  const [refunds, refundedFrom] = await Promise.all([
    deductedRefunds(db, property, [...new Set([...matchedIds, ...groupMatches.map(match => match.entry_id)])]), refundedCredits(db, property, rows)]);

  const entries: BankEntry[] = rows.map(row => {
    const own = ownMatches.filter(match => match.entry_id === row.id);
    const group = new Set<string>(row.matched_at ? [row.id] : []);
    for (const match of own) for (const entryId of entriesByReceipt.get(match.receipt_id) ?? []) group.add(entryId);
    return mapBankEntry(row, labels, {
      differenceCents: [...group].reduce((sum, entryId) => sum + (differenceByEntry.get(entryId) ?? 0), 0),
      groupSize: group.size,
      receipts: own.map(match => {
        const receipt = receiptById.get(match.receipt_id);
        if (!receipt) throw new Error("BANK_UNAVAILABLE");
        return { id: match.receipt_id, code: receipt.receipt_code, amountCents: Number(receipt.amount_cents) };
      }),
      refunds: [...group].flatMap(entryId => refunds.get(entryId) ?? []),
      refundOf: row.refund_of_entry_id ? refundedFrom.get(row.refund_of_entry_id) ?? null : null,
    });
  });
  return { entries, count: count ?? 0, page, counts };
}

// ---------------------------------------------------------------------------------------------------------------------
// Entradas do sistema: reserva, hóspede e lote de cada uma
// ---------------------------------------------------------------------------------------------------------------------
type ChargeRow = { reservation_external_id: string; reservation_reference: string; listing_name: string | null; kind: string };
type DistributionRow = { receipt_id: string; amount_cents: number | string; charge: ChargeRow | ChargeRow[] | null };
const RESERVATIONS_PER_RECEIPT = 8;
/** Para cada entrada: reservas (com hóspede), lote de OTA e tipo. Entradas sem distribuição também voltam, como "unassigned". */
export async function receiptContexts(db: BankDb, property: string, receiptIds: readonly string[]): Promise<Map<string, ReceiptContext>> {
  const ids = [...new Set(receiptIds)];
  const contexts = new Map<string, ReceiptContext>();
  if (!ids.length) return contexts;
  const [distributions, batches] = await Promise.all([
    readByIds<DistributionRow>(ids, (chunk, from, to) => db.from("receipt_distributions")
      .select("receipt_id,amount_cents,charge:stay_charges(reservation_external_id,reservation_reference,listing_name,kind)")
      .eq("property_id", property).eq("status", "active").in("receipt_id", chunk).order("id").range(from, to)),
    readByIds<{ receipt_id: string; title: string; automation_key: string | null; channel: string }>(ids, (chunk, from, to) =>
      db.from("ota_settlement_batches").select("receipt_id,title,automation_key,channel").eq("property_id", property)
        .in("receipt_id", chunk).order("id").range(from, to)),
  ]);
  const byReceipt = new Map<string, { parts: { kind: string; cents: number }[]; reservations: Map<string, ReceiptReservation> }>();
  for (const row of distributions) {
    const charge = Array.isArray(row.charge) ? row.charge[0] : row.charge;
    if (!charge) continue;
    const cents = Number(row.amount_cents);
    const bucket = byReceipt.get(row.receipt_id) ?? { parts: [], reservations: new Map<string, ReceiptReservation>() };
    bucket.parts.push({ kind: charge.kind, cents });
    const reservation = bucket.reservations.get(charge.reservation_external_id) ?? { reference: charge.reservation_reference,
      externalId: charge.reservation_external_id, guestName: null, listingName: charge.listing_name, cents: 0 };
    reservation.cents += cents;
    bucket.reservations.set(charge.reservation_external_id, reservation);
    byReceipt.set(row.receipt_id, bucket);
  }
  // Só busca o hóspede das reservas que vão aparecer (as maiores de cada entrada).
  const externalIds = new Set<string>();
  const shown = new Map<string, ReceiptReservation[]>();
  for (const [receiptId, bucket] of byReceipt) {
    const list = [...bucket.reservations.values()].sort((a, b) => b.cents - a.cents || a.reference.localeCompare(b.reference)).slice(0, RESERVATIONS_PER_RECEIPT);
    shown.set(receiptId, list);
    for (const reservation of list) externalIds.add(reservation.externalId);
  }
  const guests = await reservationGuestNames(db, property, [...externalIds]);
  const batchByReceipt = new Map(batches.map(batch => [batch.receipt_id, batch]));
  for (const id of ids) {
    const bucket = byReceipt.get(id);
    const batch = batchByReceipt.get(id) ?? null;
    const reservations = (shown.get(id) ?? []).map(reservation => ({ ...reservation, guestName: guests.get(reservation.externalId) ?? null }));
    contexts.set(id, {
      reservations, reservationCount: bucket?.reservations.size ?? 0, guestName: reservations[0]?.guestName ?? null,
      batch: batch ? { title: batchDisplayTitle(batch.title, batch.automation_key), channel: batch.channel } : null,
      kind: receiptKind({ batchChannel: batch?.channel ?? null, parts: bucket?.parts ?? [] }),
    });
  }
  return contexts;
}
/** Hóspede titular de cada reserva (cadastro de clientes; se não houver, o nome que veio no contas a receber). */
async function reservationGuestNames(db: BankDb, property: string, externalIds: readonly string[]): Promise<Map<string, string>> {
  const names = new Map<string, string>();
  if (!externalIds.length) return names;
  const links = await readByIds<{ reservation_external_id: string; client_id: string }>(externalIds, (chunk, from, to) =>
    db.from("client_reservations").select("reservation_external_id,client_id").eq("property_id", property).eq("role", "titular")
      .in("reservation_external_id", chunk).order("client_id").range(from, to), 60);
  const clients = await readByIds<{ id: string; name: string | null }>(links.map(link => link.client_id), (chunk, from, to) =>
    db.from("clients").select("id,name").eq("property_id", property).in("id", chunk).order("id").range(from, to));
  const clientName = new Map(clients.map(row => [row.id, (row.name ?? "").trim()]));
  for (const link of links) {
    const name = clientName.get(link.client_id);
    if (name && !names.has(link.reservation_external_id)) names.set(link.reservation_external_id, name);
  }
  const missing = externalIds.filter(id => !names.has(id));
  const receivables = await readByIds<{ reservation_external_id: string; guest_name: string | null }>(missing, (chunk, from, to) =>
    db.from("reservation_receivables").select("reservation_external_id,guest_name").eq("property_id", property)
      .in("reservation_external_id", chunk).not("guest_name", "is", null).order("id").range(from, to), 60);
  for (const row of receivables) {
    const name = (row.guest_name ?? "").trim();
    if (name && !names.has(row.reservation_external_id)) names.set(row.reservation_external_id, name);
  }
  return names;
}
const plain = (value: string) => value.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();
/**
 * Entradas ligadas a reservas cujo código ou hóspede contém o texto buscado. Lê tudo em páginas, com ordem estável:
 * sem teto fixo, o resultado não é cortado nem muda de uma consulta para a outra.
 */
export async function receiptIdsByReservationSearch(db: BankDb, property: string, text: string): Promise<Set<string>> {
  const pattern = `%${text}%`;
  // Nome sem diferença de acento e com outras palavras no meio ("joao silva" acha João da Silva): o banco traz os parecidos
  // (letra que pode ter acento vira curinga) e a conferência final é aqui.
  const guestPattern = `%${plain(text).replace(/[aeioucn]/g, "_").replace(/ /g, "%")}%`;
  const words = plain(text).split(" ");
  const sameGuest = (name: string | null) => { const value = plain(name ?? ""); return words.every(word => value.includes(word)); };
  const [clientRows, receivableRows, byReference] = await Promise.all([
    readAllRows<{ id: string; name: string | null }>((from, to) => db.from("clients").select("id,name").eq("property_id", property).ilike("name", guestPattern).order("id").range(from, to)),
    readAllRows<{ reservation_external_id: string; guest_name: string | null }>((from, to) => db.from("reservation_receivables").select("reservation_external_id,guest_name")
      .eq("property_id", property).ilike("guest_name", guestPattern).order("id").range(from, to)),
    readAllRows<{ id: string }>((from, to) => db.from("stay_charges").select("id").eq("property_id", property)
      .ilike("reservation_reference", pattern).order("id").range(from, to)),
  ]);
  const clients = clientRows.filter(row => sameGuest(row.name)), receivables = receivableRows.filter(row => sameGuest(row.guest_name));
  const links = await readByIds<{ reservation_external_id: string }>(clients.map(row => row.id), (chunk, from, to) =>
    db.from("client_reservations").select("reservation_external_id").eq("property_id", property).in("client_id", chunk)
      .order("reservation_external_id").range(from, to));
  const externalIds = [...new Set([...links, ...receivables].map(row => row.reservation_external_id))];
  const byGuest = await readByIds<{ id: string }>(externalIds, (chunk, from, to) => db.from("stay_charges").select("id")
    .eq("property_id", property).in("reservation_external_id", chunk).order("id").range(from, to), 60);
  const chargeIds = [...new Set([...byReference, ...byGuest].map(row => row.id))];
  const distributions = await readByIds<{ receipt_id: string }>(chargeIds, (chunk, from, to) => db.from("receipt_distributions")
    .select("receipt_id").eq("property_id", property).eq("status", "active").in("charge_id", chunk).order("id").range(from, to));
  return new Set(distributions.map(row => row.receipt_id));
}

/** Ids das entradas do sistema que têm crédito do extrato ligado. accountId = só daquela conta. */
export async function matchedReceiptIds(db: BankDb, property: string, accountId?: string | null): Promise<Set<string>> {
  const rows = await readAllRows<{ receipt_id: string }>((from, to) => {
    let query = db.from("bank_statement_matches").select("receipt_id").eq("property_id", property).is("revoked_at", null);
    if (accountId) query = query.eq("account_id", accountId);
    return query.order("id").range(from, to);
  });
  return new Set(rows.map(row => row.receipt_id));
}

/** matched inclui as em dinheiro (a comprovação delas não é o extrato); cash diz quantas são. */
export type ReceiptTotals = Record<ReceiptScope | "cash", BankSummaryLine>;
type CandidateRow = { id: string; receipt_code: string; effective_date: string; amount_cents: number | string; description: string | null; status: string; method: string };
/**
 * Entradas do sistema desta conta para conciliar, de todos os meses (o dinheiro pode cair no banco em mês diferente do
 * lançamento). Por padrão só as sem extrato, e sem as lançadas em dinheiro, que nunca terão extrato: é o mesmo universo
 * de bankSummary().receiptsWithoutBank. Ordenadas pela proximidade com a referência (soma e data do que está marcado no
 * banco) ou, sem referência, das mais recentes para as mais antigas.
 * A busca olha código, descrição, valor, código da reserva e nome do hóspede.
 * Vale para qualquer conta: nas que não são de banco é a única lista que existe (o dinheiro não passa por extrato).
 */
export async function listReceiptCandidates(input: {
  accountId: string; page: number; search?: string | null; reference?: MatchReference | null;
  /** open = a conciliar (padrão); matched = resolvidas (ligadas ao banco ou em dinheiro); all = todas. */
  scope?: ReceiptScope;
  /** AAAA-MM do lançamento. Sem mês = todos. */
  month?: string | null;
}) {
  const { db, property } = await scope();
  const account = await db.from("financial_accounts").select("id,kind").eq("property_id", property).eq("id", input.accountId).maybeSingle();
  if (account.error) throw bankReadError(account.error);
  if (!account.data) throw new Error("BANK_ACCOUNT_UNAVAILABLE");
  const accountKind: FinancialAccountKind = account.data.kind ?? "bank";
  if (input.reference && !Number.isFinite(Date.parse(`${input.reference.postedOn}T12:00:00Z`))) throw new Error("BANK_DATE_INVALID");
  const [receipts, matched] = await Promise.all([
    readAllRows<CandidateRow>((from, to) => db.from("financial_receipts")
      .select("id,receipt_code,effective_date,amount_cents,description,status,method")
      .eq("property_id", property).eq("account_id", input.accountId).neq("status", "cancelled").order("id").range(from, to)),
    matchedReceiptIds(db, property, input.accountId),
  ]);
  let pool = receipts.map(row => ({ row, id: row.id, amountCents: Number(row.amount_cents), date: row.effective_date }));
  const months = [...new Set(receipts.map(row => String(row.effective_date).slice(0, 7)))].sort().reverse();
  if (input.month) pool = pool.filter(item => item.date.slice(0, 7) === input.month);
  const stateOf = (item: (typeof pool)[number]) => receiptBankState({ method: item.row.method, description: item.row.description, matched: matched.has(item.id), accountKind });
  const totalOf = (items: typeof pool): BankSummaryLine => ({ count: items.length, cents: items.reduce((sum, item) => sum + item.amountCents, 0) });
  const totalsOf = (items: typeof pool): ReceiptTotals => ({ open: totalOf(items.filter(item => stateOf(item) === "without")),
    matched: totalOf(items.filter(item => stateOf(item) !== "without")), all: totalOf(items), cash: totalOf(items.filter(item => stateOf(item) === "cash")) });
  // overall = andamento do lado do sistema (só o mês vale); totals = o que a busca achou em cada situação.
  const overall = totalsOf(pool);
  const text = cleanSearch(input.search ?? "");
  const amount = searchAmountRange(input.search ?? "");
  if (text || amount) {
    const byReservation = text.length >= 3 && searchesText(input.search ?? "") ? await receiptIdsByReservationSearch(db, property, text) : new Set<string>();
    pool = pool.filter(item => byReservation.has(item.id)
      || receiptMatchesSearch({ code: item.row.receipt_code, description: item.row.description, amountCents: item.amountCents }, input.search ?? ""));
  }
  const totals = totalsOf(pool);
  const receiptScope = input.scope ?? "open";
  if (receiptScope !== "all") pool = pool.filter(item => (stateOf(item) === "without") === (receiptScope === "open"));
  const reference = input.reference ?? null;
  const ranked = rankCandidates(pool, reference);
  // Página pedida além do que sobrou (depois de conciliar): mostra a última que existe.
  const page = Math.max(1, Math.min(input.page, Math.ceil(ranked.length / BANK_PAGE_SIZE)));
  const slice = ranked.slice((page - 1) * BANK_PAGE_SIZE, page * BANK_PAGE_SIZE);
  const contexts = await receiptContexts(db, property, slice.map(item => item.id));
  const candidates: ReceiptCandidate[] = slice.map(item => {
    const context = contexts.get(item.id);
    const near = reference ? proximity(item, reference) : null;
    const isMatched = matched.has(item.id);
    return { id: item.id, code: item.row.receipt_code, date: item.date, amountCents: item.amountCents,
      description: item.row.description ?? "Entrada financeira", status: item.row.status, method: item.row.method,
      matched: isMatched, bankState: stateOf(item),
      reservations: context?.reservations ?? [], reservationCount: context?.reservationCount ?? 0,
      guestName: context?.guestName ?? null, batch: context?.batch ?? null,
      amountDeltaCents: near?.amountDeltaCents ?? null, dayDistance: near && Number.isFinite(near.dayDistance) ? near.dayDistance : null,
      // Só o que ainda falta conciliar pode ser sugerido.
      suggestion: stateOf(item) === "without" && (near?.suggestion ?? false) };
  });
  return { candidates, count: ranked.length, page, totals, overall, months };
}
export async function listBankImports(accountId: string): Promise<BankImport[]> {
  const { db, property } = await scope();
  const account = await db.from("financial_accounts").select("id").eq("property_id", property)
    .eq("kind", "bank").eq("id", accountId).maybeSingle();
  if (account.error || !account.data) throw new Error("BANK_ACCOUNT_UNAVAILABLE");
  const { data, error } = await db.from("bank_statement_imports")
    .select("id,format,period_from,period_to,total_rows,inserted_rows,imported_at")
    .eq("property_id", property).eq("account_id", accountId).order("imported_at", { ascending: false }).limit(8);
  if (error) throw new Error("BANK_UNAVAILABLE");
  return (data ?? []).map(row => ({ id: row.id, format: row.format, periodFrom: row.period_from,
    periodTo: row.period_to, totalRows: row.total_rows, insertedRows: row.inserted_rows, importedAt: row.imported_at }));
}
export async function previewStatement(file: Uint8Array, name: string, accountId: string) {
  const parsed = parseBankStatement(file, name);
  const { db, property } = await scope();
  const { data: account, error: accountError } = await db.from("financial_accounts")
    .select("id,kind,bank_code,agency,account_number,account_digit,active")
    .eq("property_id", property).eq("id", accountId).maybeSingle();
  if (accountError || !account || account.kind !== "bank" || !account.active) throw new Error("BANK_ACCOUNT_UNAVAILABLE");
  const hint = accountHintMatches(parsed.accountHint, { bankCode: account.bank_code, agency: account.agency,
    accountNumber: account.account_number, accountDigit: account.account_digit });
  if (hint === "mismatch") throw new Error("BANK_ACCOUNT_MISMATCH");
  const [sameFile, overlaps] = await Promise.all([
    db.from("bank_statement_imports").select("id").eq("property_id", property).eq("account_id", accountId)
      .eq("file_hash", parsed.fileHash).maybeSingle(),
    db.from("bank_statement_imports").select("id").eq("property_id", property).eq("account_id", accountId)
      .lte("period_from", parsed.periodTo).gte("period_to", parsed.periodFrom).limit(1),
  ]);
  if (sameFile.error || overlaps.error) throw new Error("BANK_UNAVAILABLE");
  const existing = new Set<string>();
  for (let offset = 0; offset < parsed.entries.length; offset += 300) {
    const keys = parsed.entries.slice(offset, offset + 300).map(entry => entry.sourceKey);
    const { data, error } = await db.from("bank_statement_entries").select("source_key")
      .eq("property_id", property).eq("account_id", accountId).in("source_key", keys);
    if (error) throw new Error("BANK_UNAVAILABLE");
    for (const row of data ?? []) existing.add(row.source_key);
  }
  return { total: parsed.entries.length, newRows: parsed.entries.length - existing.size,
    duplicates: existing.size, alreadyImported: !!sameFile.data, format: parsed.format,
    periodFrom: parsed.periodFrom, periodTo: parsed.periodTo, verifiedAccount: hint === "verified",
    unidentifiedRows: parsed.entries.filter(entry => !entry.documentNumber && !entry.fitidHash).length,
    overlapsExistingPeriod: (overlaps.data ?? []).length > 0 };
}
export async function importStatement(file: Uint8Array, name: string, accountId: string, actor: string) {
  const parsed = parseBankStatement(file, name);
  const { db, property } = await scope();
  const { data: account, error: accountError } = await db.from("financial_accounts")
    .select("id,kind,bank_code,agency,account_number,account_digit,active")
    .eq("property_id", property).eq("id", accountId).maybeSingle();
  if (accountError || !account || account.kind !== "bank" || !account.active) throw new Error("BANK_ACCOUNT_UNAVAILABLE");
  const hint = accountHintMatches(parsed.accountHint, { bankCode: account.bank_code, agency: account.agency,
    accountNumber: account.account_number, accountDigit: account.account_digit });
  if (hint === "mismatch") throw new Error("BANK_ACCOUNT_MISMATCH");
  const { data, error } = await db.rpc("import_bank_statement", {
    target_property: property, target_account: accountId, file_digest: parsed.fileHash,
    statement_format: parsed.format, date_from: parsed.periodFrom, date_to: parsed.periodTo,
    actor_name: actor, statement_rows: parsed.entries,
  });
  if (error) throw new Error(error.message.includes("Could not find the function") ? "BANK_MIGRATION_REQUIRED" : "BANK_IMPORT_FAILED");
  return { ...data, total: parsed.entries.length, verifiedAccount: hint === "verified" } as {
    importId: string; inserted: number; duplicates: number; alreadyImported: boolean; total: number; verifiedAccount: boolean;
  };
}

// ---------------------------------------------------------------------------------------------------------------------
// Conciliar, desfazer e classificar
// ---------------------------------------------------------------------------------------------------------------------
/**
 * Concilia um grupo: N créditos ↔ 1 entrada, ou 1 crédito ↔ N entradas. allowDifference aceita soma diferente dentro do
 * limite. refundIds = saídas devolvidas ao hóspede, descontadas do total do banco. Devolve a diferença gravada (banco −
 * sistema). Tudo ou nada: a função do banco roda em uma transação.
 */
export async function matchBankGroup(input: { accountId: string; entryIds: string[]; receiptIds: string[]; refundIds?: string[]; allowDifference: boolean; actor: string }) {
  const { db, property } = await scope();
  const common = { target_property: property, target_account: input.accountId,
    target_entries: input.entryIds, target_receipts: input.receiptIds, allow_difference: input.allowDifference, actor_name: input.actor };
  const { data, error } = input.refundIds?.length
    ? await db.rpc("match_bank_statement_group_with_refunds", { ...common, target_refunds: input.refundIds })
    : await db.rpc("match_bank_statement_group", common);
  if (error) throw new Error(rpcErrorCode(error, "BANK_MATCH_FAILED"));
  const differenceCents = Number(data ?? 0);
  if (!Number.isSafeInteger(differenceCents)) throw new Error("BANK_MATCH_FAILED");
  return { differenceCents };
}
/**
 * Saídas que podem ser descontadas das entradas marcadas: ainda livres, do mesmo dia em diante, menores que a soma delas,
 * e classificadas como devolução a hóspede — ou sem categoria, mas para a mesma pessoa que pagou.
 */
export async function listRefundCandidates(input: { accountId: string; entryIds: string[] }): Promise<RefundCandidate[]> {
  const { db, property } = await scope();
  await requireBankAccount(db, property, input.accountId);
  const credits = await readByIds<LinkedRow>(input.entryIds, (chunk, from, to) => db.from("bank_statement_entries").select(LINKED_COLUMNS)
    .eq("property_id", property).eq("account_id", input.accountId).gt("amount_cents", 0).is("matched_at", null).in("id", chunk).order("id").range(from, to));
  if (!credits.length) return [];
  const since = credits.map(row => row.posted_on).sort()[0];
  const total = credits.reduce((sum, row) => sum + Number(row.amount_cents), 0);
  const rows = await readAllRows<LinkedRow & { category_code: string | null }>((from, to) => db.from("bank_statement_entries")
    .select(`${LINKED_COLUMNS},category_code`).eq("property_id", property).eq("account_id", input.accountId)
    .lt("amount_cents", 0).gt("amount_cents", -total).gte("posted_on", since).is("refund_of_entry_id", null)
    .or(`category_code.is.null,category_code.eq.${REFUND_CATEGORY}`).order("id").range(from, to));
  const payers = credits.map(row => payerName(row.description ?? ""));
  return rows.map(row => {
    const linked = linkedEntry(row);
    return { ...linked, description: row.description, likely: payers.some(payer => samePerson(payer, linked.payerName)), refund: row.category_code === REFUND_CATEGORY };
  }).filter(row => row.likely || row.refund)
    .sort((a, b) => Number(b.likely) - Number(a.likely) || a.postedOn.localeCompare(b.postedOn) || a.id.localeCompare(b.id))
    .slice(0, 30).map(({ id, postedOn, amountCents, payerName: payer, description, likely }) => ({ id, postedOn, amountCents, payerName: payer, description, likely }));
}
/** Desfaz a conciliação do crédito informado e de todo o grupo dele (os outros créditos ligados às mesmas entradas). */
export async function unmatchBankEntry(input: { accountId: string; entryId: string; actor: string }) {
  const { db, property } = await scope();
  const { error } = await db.rpc("unmatch_bank_statement_entry", { target_property: property, target_account: input.accountId,
    target_entry: input.entryId, actor_name: input.actor });
  if (error) throw new Error(rpcErrorCode(error, "BANK_MATCH_FAILED"));
}
/** Compatível com a rota antiga: receiptIds = conciliar um crédito com as entradas (soma exata); null = desfazer. */
export async function changeBankMatch(accountId: string, entryId: string, receiptIds: string[] | null, actor: string) {
  if (receiptIds) await matchBankGroup({ accountId, entryIds: [entryId], receiptIds, allowDifference: false, actor });
  else await unmatchBankEntry({ accountId, entryId, actor });
}
export type CategorizeResult = {
  total: number; done: number; doneIds: string[]; failed: { id: string; code: string }[];
  /** Código do erro que parou o lote no meio (rede, banco fora do ar). null = o lote foi até o fim. */
  interrupted: string | null;
};
/**
 * Define (ou limpa, com categoryCode null) a categoria de um ou vários movimentos não conciliados. A função do banco é por
 * movimento, então cada um é gravado separado: os que derem certo ficam gravados e os recusados voltam em `failed`.
 * Erro que não é do movimento (migration ausente, banco fora do ar) para o lote: se nada foi gravado ainda, é lançado;
 * se já havia movimento gravado, volta em `interrupted` com o parcial, para a tela mostrar o que de fato ficou gravado.
 */
export async function categorizeBankEntries(input: {
  accountId: string; entryIds: string[]; categoryCode: string | null; note?: string | null; reservationReference?: string | null; actor: string;
}): Promise<CategorizeResult> {
  const { db, property } = await scope();
  const result: CategorizeResult = { total: input.entryIds.length, done: 0, doneIds: [], failed: [], interrupted: null };
  for (const entryId of input.entryIds) {
    const { error } = await db.rpc("categorize_bank_statement_entry", { target_property: property, target_account: input.accountId,
      target_entry: entryId, target_category: input.categoryCode, note_text: input.categoryCode ? input.note ?? null : null,
      reservation_ref: input.categoryCode ? input.reservationReference ?? null : null, actor_name: input.actor });
    if (!error) { result.done += 1; result.doneIds.push(entryId); continue; }
    const code = rpcErrorCode(error, "BANK_CATEGORY_FAILED");
    if (code === "BANK_ENTRY_UNAVAILABLE" || code === "BANK_CATEGORY_INVALID") { result.failed.push({ id: entryId, code }); continue; }
    if (result.done === 0) throw new Error(code);
    result.interrupted = code;
    break;
  }
  return result;
}

/** "AAAA-MM" -> primeiro e último dia do mês. */
function monthRange(month: string): { from: string; to: string } {
  const range = monthDateRange(month);
  if (!range) throw new Error("BANK_DATE_INVALID");
  return range;
}

export type BankSummaryLine = { count: number; cents: number };
export type BankSummary = {
  /** Entradas do extrato (créditos), por situação. */
  credits: { open: BankSummaryLine; matched: BankSummaryLine; classified: BankSummaryLine; total: BankSummaryLine };
  /** Saídas do extrato (débitos), por situação. Os centavos são negativos, como no extrato. */
  debits: { open: BankSummaryLine; classified: BankSummaryLine; total: BankSummaryLine };
  /**
   * Entradas do sistema nesta conta (não canceladas, fora dinheiro) sem nenhum movimento do extrato ligado.
   * Sempre de todos os meses, mesmo com `month`: é exatamente o que listReceiptCandidates lista.
   */
  receiptsWithoutBank: BankSummaryLine;
  /** Entradas do sistema nesta conta lançadas como dinheiro e sem extrato (nunca terão). Também de todos os meses. */
  cashReceipts: BankSummaryLine;
  months: string[];
};
/**
 * Totais por situação, para o topo da tela. month = só os movimentos do extrato daquele mês (AAAA-MM); sem month = tudo.
 * As entradas do sistema sem extrato não seguem o mês (ver BankSummary.receiptsWithoutBank).
 */
export async function bankSummary(input: { accountId: string; month?: string | null }): Promise<BankSummary> {
  const { db, property } = await scope();
  await requireBankAccount(db, property, input.accountId);
  const range = input.month ? monthRange(input.month) : null;
  const empty = (): BankSummaryLine => ({ count: 0, cents: 0 });
  const add = (line: BankSummaryLine, cents: number) => { line.count += 1; line.cents += cents; };
  const summary: BankSummary = { credits: { open: empty(), matched: empty(), classified: empty(), total: empty() },
    debits: { open: empty(), classified: empty(), total: empty() }, receiptsWithoutBank: empty(), cashReceipts: empty(), months: [] };
  const months = new Set<string>();
  const [entries, matchedReceipts, receipts] = await Promise.all([
    readAllRows<{ posted_on: string; amount_cents: number | string; matched_at: string | null; category_code: string | null }>((from, to) =>
      db.from("bank_statement_entries").select("posted_on,amount_cents,matched_at,category_code")
        .eq("property_id", property).eq("account_id", input.accountId).order("id").range(from, to)),
    matchedReceiptIds(db, property, input.accountId),
    readAllRows<{ id: string; amount_cents: number | string; method: string; description: string | null }>((from, to) => db.from("financial_receipts").select("id,amount_cents,method,description")
      .eq("property_id", property).eq("account_id", input.accountId).neq("status", "cancelled").order("id").range(from, to)),
  ]);
  for (const row of entries) {
    months.add(String(row.posted_on).slice(0, 7));
    if (range && (row.posted_on < range.from || row.posted_on > range.to)) continue;
    const amountCents = Number(row.amount_cents);
    const situation = bankSituation({ amountCents, matchedAt: row.matched_at, categoryCode: row.category_code });
    if (amountCents > 0) { add(summary.credits[situation], amountCents); add(summary.credits.total, amountCents); }
    else { add(summary.debits[situation === "classified" ? "classified" : "open"], amountCents); add(summary.debits.total, amountCents); }
  }
  for (const row of receipts) {
    const state = receiptBankState({ method: row.method, description: row.description, matched: matchedReceipts.has(row.id), accountKind: "bank" });
    if (state === "without") add(summary.receiptsWithoutBank, Number(row.amount_cents));
    if (state === "cash") add(summary.cashReceipts, Number(row.amount_cents));
  }
  summary.months = [...months].sort().reverse();
  return summary;
}

import "server-only";
import { createClient } from "@supabase/supabase-js";
import { accountHintMatches, parseBankStatement } from "./bank-statement-import";
import { INTERNAL_CREDIT_PREFIXES, bankSituation, type BankFilter } from "./bank-entry-situation";

export type BankEntry = {
  id: string; postedOn: string; amountCents: number; description: string;
  documentNumber: string | null; bankType: string | null; matchedAt: string | null;
  receipts: { id: string; code: string; amountCents: number }[];
};
export type BankAccountChoice = { id: string; name: string; bankName: string | null; active: boolean };
export type ReceiptCandidate = { id: string; code: string; date: string; amountCents: number; description: string; status: string; matched: boolean };
export type BankImport = { id: string; format: "ofx" | "xlsx"; periodFrom: string; periodTo: string;
  totalRows: number; insertedRows: number; importedAt: string };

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
export async function listBankAccounts(): Promise<BankAccountChoice[]> {
  const { db, property } = await scope();
  const { data, error } = await db.from("financial_accounts").select("id,name,bank_name,active")
    .eq("property_id", property).eq("kind", "bank").order("name").limit(100);
  if (error) throw new Error("BANK_UNAVAILABLE");
  return (data ?? []).map(row => ({ id: row.id, name: row.name, bankName: row.bank_name, active: row.active }));
}
export async function listBankEntries(input: { accountId: string; page: number; status: BankFilter; month?: string | null }) {
  const { db, property } = await scope();
  const account = await db.from("financial_accounts").select("id").eq("property_id", property).eq("kind", "bank").eq("id", input.accountId).maybeSingle();
  if (account.error || !account.data) throw new Error("BANK_ACCOUNT_UNAVAILABLE");
  let query = db.from("bank_statement_entries")
    .select("id,posted_on,amount_cents,description,document_number,bank_type,matched_at", { count: "exact" })
    .eq("property_id", property).eq("account_id", input.accountId);
  if (input.status === "matched") query = query.not("matched_at", "is", null);
  if (input.status === "debits") query = query.is("matched_at", null).lt("amount_cents", 0);
  if (input.status === "credits") {
    query = query.is("matched_at", null).gt("amount_cents", 0);
    for (const prefix of INTERNAL_CREDIT_PREFIXES) query = query.not("description", "like", `${prefix}%`);
  }
  if (input.status === "internal") query = query.is("matched_at", null).gt("amount_cents", 0)
    .or(INTERNAL_CREDIT_PREFIXES.map(prefix => `description.like.${prefix.replace(/[,()]/g, "")}*`).join(","));
  if (input.month) {
    const range = monthRange(input.month);
    query = query.gte("posted_on", range.from).lte("posted_on", range.to);
  }
  const page = Math.max(1, Math.min(100_000, input.page));
  const { data, error, count } = await query.order("posted_on", { ascending: false }).order("id", { ascending: false })
    .range((page - 1) * 50, page * 50 - 1);
  if (error) throw new Error("BANK_UNAVAILABLE");
  const rows = data ?? [];
  const matchedIds = rows.filter(row => row.matched_at).map(row => row.id);
  const matches = matchedIds.length ? await db.from("bank_statement_matches")
    .select("entry_id,receipt_id")
    .eq("property_id", property).eq("account_id", input.accountId).is("revoked_at", null).in("entry_id", matchedIds) : null;
  if (matches?.error) throw new Error("BANK_UNAVAILABLE");
  const receiptIds = [...new Set((matches?.data ?? []).map(match => match.receipt_id))];
  const linkedReceipts = receiptIds.length ? await db.from("financial_receipts").select("id,receipt_code,amount_cents")
    .eq("property_id", property).eq("account_id", input.accountId).in("id", receiptIds) : null;
  if (linkedReceipts?.error) throw new Error("BANK_UNAVAILABLE");
  const receiptById = new Map((linkedReceipts?.data ?? []).map(receipt => [receipt.id, receipt]));
  const entries: BankEntry[] = rows.map(row => ({
    id: row.id, postedOn: row.posted_on, amountCents: Number(row.amount_cents),
    description: row.description, documentNumber: row.document_number, bankType: row.bank_type,
    matchedAt: row.matched_at,
    receipts: (matches?.data ?? []).filter(match => match.entry_id === row.id).map(match => {
      const receipt = receiptById.get(match.receipt_id);
      if (!receipt) throw new Error("BANK_UNAVAILABLE");
      return { id: match.receipt_id, code: receipt.receipt_code, amountCents: Number(receipt.amount_cents) };
    }),
  }));
  return { entries, count: count ?? 0, page };
}
export async function listReceiptCandidates(input: { accountId: string; page: number; search: string; postedOn: string | null; nearby: boolean; unmatchedOnly?: boolean }) {
  const { db, property } = await scope();
  const account = await db.from("financial_accounts").select("id").eq("property_id", property)
    .eq("kind", "bank").eq("id", input.accountId).maybeSingle();
  if (account.error || !account.data) throw new Error("BANK_ACCOUNT_UNAVAILABLE");
  let query = db.from("financial_receipts")
    .select("id,receipt_code,effective_date,amount_cents,description,status", { count: "exact" })
    .eq("property_id", property).eq("account_id", input.accountId).neq("status", "cancelled");
  if (input.nearby && input.postedOn) {
    const center = Date.parse(`${input.postedOn}T12:00:00Z`);
    if (!Number.isFinite(center)) throw new Error("BANK_DATE_INVALID");
    const day = 86_400_000;
    query = query.gte("effective_date", new Date(center - 45 * day).toISOString().slice(0, 10))
      .lte("effective_date", new Date(center + 45 * day).toISOString().slice(0, 10));
  }
  const search = input.search.trim().replace(/[^\p{L}\p{N}\s-]/gu, " ").replace(/\s+/g, " ").slice(0, 80).trim();
  if (search) query = query.or(`receipt_code.ilike.%${search}%,description.ilike.%${search}%`);
  const page = Math.max(1, Math.min(100_000, input.page));
  if (input.unmatchedOnly) return unmatchedReceiptCandidates(db, property, input.accountId, query, page);
  const { data, error, count } = await query.order("effective_date", { ascending: false }).order("id", { ascending: false })
    .range((page - 1) * 50, page * 50 - 1);
  if (error) throw new Error("BANK_UNAVAILABLE");
  const ids = (data ?? []).map(row => row.id);
  const matches = ids.length ? await db.from("bank_statement_matches").select("receipt_id")
    .eq("property_id", property).is("revoked_at", null).in("receipt_id", ids) : null;
  if (matches?.error) throw new Error("BANK_UNAVAILABLE");
  const matched = new Set((matches?.data ?? []).map(row => row.receipt_id));
  const candidates: ReceiptCandidate[] = (data ?? []).map(row => ({ id: row.id, code: row.receipt_code, date: row.effective_date,
    amountCents: Number(row.amount_cents), description: row.description ?? "Entrada financeira",
    status: row.status, matched: matched.has(row.id) }));
  return { candidates, count: count ?? 0, page };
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
export async function changeBankMatch(accountId: string, entryId: string, receiptIds: string[] | null, actor: string) {
  const { db, property } = await scope();
  const operation = receiptIds ? "match_bank_statement_entry" : "unmatch_bank_statement_entry";
  const { error } = await db.rpc(operation, { target_property: property, target_account: accountId,
    target_entry: entryId, actor_name: actor, ...(receiptIds ? { target_receipts: receiptIds } : {}) });
  if (error) {
    const codes = ["BANK_MATCH_AMOUNT_MISMATCH", "BANK_RECEIPT_UNAVAILABLE", "BANK_ENTRY_UNAVAILABLE", "BANK_RECEIPT_CHANGED", "BANK_ACCOUNT_UNAVAILABLE"];
    throw new Error(codes.find(code => error.message.includes(code)) ?? "BANK_MATCH_FAILED");
  }
}

/** "AAAA-MM" -> primeiro e último dia do mês. */
function monthRange(month: string): { from: string; to: string } {
  const match = /^(\d{4})-(\d{2})$/.exec(month);
  if (!match || Number(match[2]) < 1 || Number(match[2]) > 12) throw new Error("BANK_DATE_INVALID");
  const last = new Date(Date.UTC(Number(match[1]), Number(match[2]), 0)).getUTCDate();
  return { from: `${month}-01`, to: `${month}-${String(last).padStart(2, "0")}` };
}

export type BankSummaryLine = { count: number; cents: number };
export type BankSummary = {
  matched: BankSummaryLine; credit: BankSummaryLine; internal: BankSummaryLine; debit: BankSummaryLine;
  /** Entradas do sistema nesta conta (não canceladas) sem nenhum crédito do extrato ligado. */
  receiptsWithoutBank: BankSummaryLine;
  months: string[];
};
/** Totais por situação, para o topo da tela. month = só aquele mês (AAAA-MM); sem month = tudo. */
export async function bankSummary(input: { accountId: string; month?: string | null }): Promise<BankSummary> {
  const { db, property } = await scope();
  const account = await db.from("financial_accounts").select("id").eq("property_id", property).eq("kind", "bank").eq("id", input.accountId).maybeSingle();
  if (account.error || !account.data) throw new Error("BANK_ACCOUNT_UNAVAILABLE");
  const range = input.month ? monthRange(input.month) : null;
  const empty = (): BankSummaryLine => ({ count: 0, cents: 0 });
  const summary: BankSummary = { matched: empty(), credit: empty(), internal: empty(), debit: empty(), receiptsWithoutBank: empty(), months: [] };
  const months = new Set<string>();
  for (let offset = 0; ; offset += 1000) {
    const { data, error } = await db.from("bank_statement_entries").select("posted_on,amount_cents,description,matched_at")
      .eq("property_id", property).eq("account_id", input.accountId).order("id").range(offset, offset + 999);
    if (error) throw new Error("BANK_UNAVAILABLE");
    for (const row of data ?? []) {
      months.add(String(row.posted_on).slice(0, 7));
      if (range && (row.posted_on < range.from || row.posted_on > range.to)) continue;
      const amountCents = Number(row.amount_cents);
      const line = summary[bankSituation({ amountCents, description: row.description ?? "", matchedAt: row.matched_at })];
      line.count += 1; line.cents += amountCents;
    }
    if ((data ?? []).length < 1000) break;
  }
  const matchedReceipts = new Set<string>();
  for (let offset = 0; ; offset += 1000) {
    const { data, error } = await db.from("bank_statement_matches").select("receipt_id")
      .eq("property_id", property).eq("account_id", input.accountId).is("revoked_at", null).order("id").range(offset, offset + 999);
    if (error) throw new Error("BANK_UNAVAILABLE");
    for (const row of data ?? []) matchedReceipts.add(row.receipt_id);
    if ((data ?? []).length < 1000) break;
  }
  for (let offset = 0; ; offset += 1000) {
    let query = db.from("financial_receipts").select("id,amount_cents,effective_date")
      .eq("property_id", property).eq("account_id", input.accountId).neq("status", "cancelled");
    if (range) query = query.gte("effective_date", range.from).lte("effective_date", range.to);
    const { data, error } = await query.order("id").range(offset, offset + 999);
    if (error) throw new Error("BANK_UNAVAILABLE");
    for (const row of data ?? []) if (!matchedReceipts.has(row.id)) {
      summary.receiptsWithoutBank.count += 1; summary.receiptsWithoutBank.cents += Number(row.amount_cents);
    }
    if ((data ?? []).length < 1000) break;
  }
  summary.months = [...months].sort().reverse();
  return summary;
}

type ReceiptRow = { id: string; receipt_code: string; effective_date: string; amount_cents: number | string; description: string | null; status: string };
/** Só as entradas sem crédito do extrato ligado: lê todas as do filtro e pagina aqui (a conta tem poucos milhares). */
async function unmatchedReceiptCandidates(db: ReturnType<typeof client>, property: string, accountId: string,
  query: { order: (...args: never[]) => unknown }, page: number) {
  const matched = new Set<string>();
  for (let offset = 0; ; offset += 1000) {
    const { data, error } = await db.from("bank_statement_matches").select("receipt_id")
      .eq("property_id", property).eq("account_id", accountId).is("revoked_at", null).order("id").range(offset, offset + 999);
    if (error) throw new Error("BANK_UNAVAILABLE");
    for (const row of data ?? []) matched.add(row.receipt_id);
    if ((data ?? []).length < 1000) break;
  }
  const ordered = query as unknown as { order: (column: string, options: { ascending: boolean }) => typeof ordered;
    range: (from: number, to: number) => PromiseLike<{ data: ReceiptRow[] | null; error: unknown }> };
  const { data, error } = await ordered.order("effective_date", { ascending: false }).order("id", { ascending: false }).range(0, 4999);
  if (error) throw new Error("BANK_UNAVAILABLE");
  const open = (data ?? []).filter(row => !matched.has(row.id));
  const candidates: ReceiptCandidate[] = open.slice((page - 1) * 50, page * 50).map(row => ({ id: row.id, code: row.receipt_code,
    date: row.effective_date, amountCents: Number(row.amount_cents), description: row.description ?? "Entrada financeira", status: row.status, matched: false }));
  return { candidates, count: open.length, page };
}

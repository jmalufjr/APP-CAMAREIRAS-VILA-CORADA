import "server-only";
import { createClient } from "@supabase/supabase-js";
import { accountHintMatches, parseBankStatement } from "./bank-statement-import";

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
export async function listBankEntries(input: { accountId: string; page: number; status: "all" | "pending" | "matched" }) {
  const { db, property } = await scope();
  const account = await db.from("financial_accounts").select("id").eq("property_id", property).eq("kind", "bank").eq("id", input.accountId).maybeSingle();
  if (account.error || !account.data) throw new Error("BANK_ACCOUNT_UNAVAILABLE");
  let query = db.from("bank_statement_entries")
    .select("id,posted_on,amount_cents,description,document_number,bank_type,matched_at", { count: "exact" })
    .eq("property_id", property).eq("account_id", input.accountId);
  if (input.status === "matched") query = query.not("matched_at", "is", null);
  if (input.status === "pending") query = query.is("matched_at", null);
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
export async function listReceiptCandidates(input: { accountId: string; page: number; search: string; postedOn: string | null; nearby: boolean }) {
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

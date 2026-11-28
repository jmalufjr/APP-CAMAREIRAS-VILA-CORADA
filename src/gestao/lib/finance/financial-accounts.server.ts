import "server-only";
import { createClient } from "@supabase/supabase-js";
import type { FinancialAccount, FinancialAccountChoice, FinancialAccountInput } from "./financial-accounts";

function client() {
  if (!process.env.SUPABASE_URL || !process.env.SUPABASE_SERVICE_ROLE_KEY) return null;
  return createClient(process.env.SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY,
    { db: { schema: "gestao" }, auth: { autoRefreshToken: false, persistSession: false } });
}
async function propertyId(db: NonNullable<ReturnType<typeof client>>) {
  const { data, error } = await db.from("properties").select("id").eq("name", "Vila Corada").maybeSingle();
  if (error || !data?.id) throw new Error("PROPERTY_UNAVAILABLE");
  return data.id as string;
}
type AccountRow = {
  id: string; name: string; kind: FinancialAccount["kind"]; bank_code: string | null;
  bank_name: string | null; agency: string | null; account_number: string | null;
  account_digit: string | null; account_type: FinancialAccount["accountType"];
  holder_name: string | null; holder_document: string | null; pix_key: string | null;
  opening_date: string; opening_balance_cents: number | string; active: boolean; revision: number;
};
function mapAccount(row: AccountRow, balanceCents: number): FinancialAccount {
  return { id: row.id, name: row.name, kind: row.kind, bankCode: row.bank_code, bankName: row.bank_name,
    agency: row.agency, accountNumber: row.account_number, accountDigit: row.account_digit,
    accountType: row.account_type, holderName: row.holder_name, holderDocument: row.holder_document,
    pixKey: row.pix_key, openingDate: row.opening_date, openingBalanceCents: Number(row.opening_balance_cents),
    balanceCents, active: row.active, revision: row.revision };
}
export async function listFinancialAccounts() {
  const db = client();
  if (!db) return { state: "unavailable" as const, accounts: [] as FinancialAccount[] };
  try {
    const property = await propertyId(db);
    const [accountsResult, balancesResult] = await Promise.all([
      db.from("financial_accounts").select("*", { count: "exact" }).eq("property_id", property).order("name").limit(100),
      db.rpc("financial_account_balances", { target_property: property }),
    ]);
    if (accountsResult.error || balancesResult.error || (accountsResult.count ?? 0) > 100) throw new Error("ACCOUNTS_UNAVAILABLE");
    const balances = new Map<string, number>((balancesResult.data ?? []).map((row: { account_id: string; balance_cents: number | string }): [string, number] => [row.account_id, Number(row.balance_cents)]));
    const accounts = ((accountsResult.data ?? []) as AccountRow[]).map(row => {
      const balance = balances.get(row.id);
      if (balance === undefined || !Number.isSafeInteger(balance)) throw new Error("ACCOUNT_BALANCE_INVALID");
      return mapAccount(row, balance);
    });
    return { state: "connected" as const, accounts };
  } catch { return { state: "unavailable" as const, accounts: [] as FinancialAccount[] }; }
}
export async function listFinancialAccountChoices(): Promise<{ state: "connected" | "unavailable"; accounts: FinancialAccountChoice[] }> {
  const db = client();
  if (!db) return { state: "unavailable", accounts: [] };
  try {
    const property = await propertyId(db);
    const { data, error, count } = await db.from("financial_accounts").select("id,name,kind,bank_code,bank_name,active,opening_date", { count: "exact" }).eq("property_id", property).order("name").limit(100);
    if (error || (count ?? 0) > 100) throw error ?? new Error("ACCOUNTS_UNAVAILABLE");
    return { state: "connected", accounts: (data ?? []).map(row => ({ id: row.id, name: row.name, kind: row.kind, bankCode: row.bank_code, bankName: row.bank_name, active: row.active, openingDate: row.opening_date })) };
  } catch { return { state: "unavailable", accounts: [] }; }
}
export async function listFinancialAccountMovements(accountId: string) {
  const db = client();
  if (!db) return { state: "unavailable" as const, movements: [] };
  try {
    const property = await propertyId(db);
    const { data, error } = await db.from("financial_account_movements")
      .select("id,effective_date,recorded_at,movement_type,amount_cents,receipt_id,reason")
      .eq("property_id", property).eq("account_id", accountId)
      .order("recorded_at", { ascending: false }).limit(50);
    if (error) throw error;
    return { state: "connected" as const, movements: (data ?? []).map(row => ({
      id: row.id as string, effectiveDate: row.effective_date as string, recordedAt: row.recorded_at as string,
      type: row.movement_type as "receipt_post" | "receipt_reverse", amountCents: Number(row.amount_cents),
      receiptId: row.receipt_id as string, reason: row.reason as string,
    })) };
  } catch { return { state: "unavailable" as const, movements: [] }; }
}
export async function saveFinancialAccount(input: FinancialAccountInput, actor: string) {
  const db = client();
  if (!db) throw new Error("ACCOUNTS_UNAVAILABLE");
  const property = await propertyId(db);
  const { data, error } = await db.rpc("save_financial_account", {
    target_property: property, target_account: input.id, expected_revision: input.expectedRevision,
    request_key: input.requestId, actor_name: actor, reason_text: input.reason,
    payload: { name: input.name, kind: input.kind, bank_code: input.bankCode, bank_name: input.bankName,
      agency: input.agency, account_number: input.accountNumber, account_digit: input.accountDigit,
      account_type: input.accountType, holder_name: input.holderName, holder_document: input.holderDocument,
      pix_key: input.pixKey, opening_date: input.openingDate, opening_balance_cents: input.openingBalanceCents,
      active: input.active },
  });
  if (error) {
    const known = ["ACCOUNT_CONFLICT", "ACCOUNT_NOT_FOUND", "ACCOUNT_KIND_LOCKED", "ACCOUNT_NAME_LOCKED", "OPENING_DATE_AFTER_MOVEMENT", "IDEMPOTENCY_CONFLICT", "INVALID_FINANCIAL_ACCOUNT"];
    throw new Error(known.find(code => error.message.includes(code)) ?? "ACCOUNT_SAVE_FAILED");
  }
  return data as string;
}

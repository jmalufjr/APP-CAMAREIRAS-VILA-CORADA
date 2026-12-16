import "server-only";
import { PENDING_CREDIT_CATEGORIES, cleanSearch, isPendingCategory, receiptBankState, searchesText, type BankSituation, type ReceiptBankState } from "./bank-entry-situation";
import {
  BANK_ENTRY_COLUMNS, bankCategoryLabels, bankEntrySearchFilter, bankReadError, bankScope, deductedRefunds, mapBankEntry, matchedReceiptIds,
  readAllRows, readByIds, receiptContexts, refundedCredits, receiptIdsByReservationSearch, type BankDb, type BankEntry, type BankEntryRow, type ReceiptContext,
} from "./bank-statements.server";
import {
  RECEIPT_KIND_LABELS, buildBreakdown, receiptKind, resolvedShare,
  type BreakdownLine, type MoneyLine, type ReceiptKind, type ResolvedShare,
} from "./transaction-classification";
import { receiptMatchesSearch } from "./transactions-view";

/** Período da tela de Transações: datas AAAA-MM-DD já validadas; sem data = sem limite daquele lado. */
export type TransactionPeriod = { dateFrom?: string | null; dateTo?: string | null };
/** Chave usada na quebra para saídas (e créditos) do extrato ainda sem categoria. */
export const UNCLASSIFIED_KEY = "sem_classificacao";

export type TransactionsSummary = {
  /** Entradas: entradas do sistema (não canceladas) + créditos do extrato classificados e não ligados a entrada ("só no extrato"). */
  in: MoneyLine;
  /** Saídas: débitos do extrato do período, fora as devoluções já descontadas na conciliação. Centavos negativos. */
  out: MoneyLine;
  /** Entradas + saídas (saídas são negativas). */
  resultCents: number;
  /** Quanto já está resolvido (conciliado, em dinheiro, saída classificada ou entrada que não precisa conciliar), em quantidade e em valor (valor absoluto). */
  resolved: ResolvedShare;
  inByCategory: BreakdownLine[];
  outByCategory: BreakdownLine[];
  receipts: { total: MoneyLine; withBank: MoneyLine; withoutBank: MoneyLine; cash: MoneyLine };
  /** creditsMatched: créditos já ligados (o valor deles também está em receipts.withBank). creditsPending: parte de creditsOnlyInStatement cuja categoria ainda espera a entrada do sistema ("Pendente"). */
  statement: { creditsMatched: MoneyLine; creditsOnlyInStatement: MoneyLine; creditsPending: MoneyLine; creditsOpen: MoneyLine; debitsClassified: MoneyLine; debitsOpen: MoneyLine };
};

async function accountKinds(db: BankDb, property: string) {
  const { data, error } = await db.from("financial_accounts").select("id,name,kind").eq("property_id", property).limit(500);
  if (error) throw bankReadError(error);
  return new Map((data ?? []).map(row => [row.id as string, { name: row.name as string, kind: row.kind as string }]));
}
const line = (): MoneyLine => ({ count: 0, cents: 0 });
const add = (target: MoneyLine, cents: number) => { target.count += 1; target.cents += cents; };

/** Resumo do período com quebra por categoria. Lê o período inteiro (páginas de 1000) e soma aqui. */
export async function transactionsSummary(period: TransactionPeriod = {}): Promise<TransactionsSummary> {
  const { db, property } = await bankScope();
  type ReceiptRow = { id: string; amount_cents: number | string; method: string; description: string | null; account_id: string; distributed_cents: number | string | null };
  type EntryRow = { amount_cents: number | string; matched_at: string | null; category_code: string | null; refund_of_entry_id?: string | null };
  const [receipts, entries, matched, accounts, labels, batches] = await Promise.all([
    readAllRows<ReceiptRow>((from, to) => {
      let query = db.from("financial_receipts").select("id,amount_cents,method,description,account_id,distributed_cents")
        .eq("property_id", property).neq("status", "cancelled");
      if (period.dateFrom) query = query.gte("effective_date", period.dateFrom);
      if (period.dateTo) query = query.lte("effective_date", period.dateTo);
      return query.order("id").range(from, to);
    }),
    readAllRows<EntryRow>((from, to) => {
      let query = db.from("bank_statement_entries").select("amount_cents,matched_at,category_code,refund_of_entry_id").eq("property_id", property);
      if (period.dateFrom) query = query.gte("posted_on", period.dateFrom);
      if (period.dateTo) query = query.lte("posted_on", period.dateTo);
      return query.order("id").range(from, to);
    }),
    matchedReceiptIds(db, property),
    accountKinds(db, property),
    bankCategoryLabels(db),
    readAllRows<{ receipt_id: string; channel: string }>((from, to) => db.from("ota_settlement_batches").select("receipt_id,channel")
      .eq("property_id", property).not("receipt_id", "is", null).order("id").range(from, to)),
  ]);
  const batchChannel = new Map(batches.map(batch => [batch.receipt_id, batch.channel]));
  // Tipo de cada entrada: só consulta a distribuição das que têm valor distribuído e não são repasse de OTA.
  const needParts = receipts.filter(row => Number(row.distributed_cents ?? 0) > 0 && !batchChannel.has(row.id)).map(row => row.id);
  type PartRow = { receipt_id: string; amount_cents: number | string; charge: { kind: string } | { kind: string }[] | null };
  const partRows = await readByIds<PartRow>(needParts, (chunk, from, to) => db.from("receipt_distributions")
    .select("receipt_id,amount_cents,charge:stay_charges(kind)").eq("property_id", property).eq("status", "active")
    .in("receipt_id", chunk).order("id").range(from, to));
  const parts = new Map<string, { kind: string; cents: number }[]>();
  for (const row of partRows) {
    const charge = Array.isArray(row.charge) ? row.charge[0] : row.charge;
    if (charge) parts.set(row.receipt_id, [...(parts.get(row.receipt_id) ?? []), { kind: charge.kind, cents: Number(row.amount_cents) }]);
  }

  const receiptTotals = { total: line(), withBank: line(), withoutBank: line(), cash: line() };
  const statement = { creditsMatched: line(), creditsOnlyInStatement: line(), creditsPending: line(), creditsOpen: line(), debitsClassified: line(), debitsOpen: line() };
  const inItems: { key: string; label: string; source: "system" | "statement"; cents: number }[] = [];
  const outItems: typeof inItems = [];
  for (const row of receipts) {
    const cents = Number(row.amount_cents);
    const state = receiptBankState({ method: row.method, description: row.description, matched: matched.has(row.id), accountKind: accounts.get(row.account_id)?.kind ?? null });
    add(receiptTotals.total, cents);
    add(state === "with" ? receiptTotals.withBank : state === "cash" ? receiptTotals.cash : receiptTotals.withoutBank, cents);
    const kind: ReceiptKind = receiptKind({ batchChannel: batchChannel.get(row.id) ?? null, parts: parts.get(row.id) ?? [] });
    inItems.push({ key: kind, label: RECEIPT_KIND_LABELS[kind], source: "system", cents });
  }
  const out = line();
  for (const row of entries) {
    const cents = Number(row.amount_cents);
    if (cents > 0) {
      // Crédito conciliado já está contado pela entrada do sistema ligada a ele.
      if (row.matched_at) { add(statement.creditsMatched, cents); continue; }
      if (row.category_code) {
        add(statement.creditsOnlyInStatement, cents);
        if (isPendingCategory(row.category_code)) add(statement.creditsPending, cents);
        inItems.push({ key: row.category_code, label: labels.get(row.category_code) ?? row.category_code, source: "statement", cents });
      } else add(statement.creditsOpen, cents);
    } else if (cents < 0) {
      // Devolução descontada na conciliação: a entrada do sistema já é o valor que ficou. Contar aqui seria descontar duas vezes.
      if (row.refund_of_entry_id) continue;
      add(out, cents);
      add(row.category_code ? statement.debitsClassified : statement.debitsOpen, cents);
      outItems.push(row.category_code
        ? { key: row.category_code, label: labels.get(row.category_code) ?? row.category_code, source: "statement", cents }
        : { key: UNCLASSIFIED_KEY, label: "Sem classificação", source: "statement", cents });
    }
  }
  const inTotal: MoneyLine = { count: receiptTotals.total.count + statement.creditsOnlyInStatement.count,
    cents: receiptTotals.total.cents + statement.creditsOnlyInStatement.cents };
  const resolvedLine: MoneyLine = {
    count: receiptTotals.withBank.count + receiptTotals.cash.count + statement.creditsOnlyInStatement.count - statement.creditsPending.count + statement.debitsClassified.count,
    cents: receiptTotals.withBank.cents + receiptTotals.cash.cents + statement.creditsOnlyInStatement.cents - statement.creditsPending.cents + Math.abs(statement.debitsClassified.cents),
  };
  const everything: MoneyLine = {
    count: inTotal.count + statement.creditsOpen.count + out.count,
    cents: inTotal.cents + statement.creditsOpen.cents + Math.abs(out.cents),
  };
  return { in: inTotal, out, resultCents: inTotal.cents + out.cents, resolved: resolvedShare(resolvedLine, everything),
    inByCategory: buildBreakdown(inItems), outByCategory: buildBreakdown(outItems), receipts: receiptTotals, statement };
}

export type StatementMovementKind = "out" | "statement_only";
/** Um movimento do extrato pelo id, em qualquer situação. null = não existe nesta propriedade. */
export async function getStatementMovement(entryId: string): Promise<StatementMovement | null> {
  const { db, property } = await bankScope();
  const { data, error } = await db.from("bank_statement_entries").select(BANK_ENTRY_COLUMNS).eq("property_id", property).eq("id", entryId).maybeSingle();
  if (error) throw bankReadError(error);
  if (!data) return null;
  const [labels, accounts] = await Promise.all([bankCategoryLabels(db), accountKinds(db, property)]);
  const row = data as unknown as BankEntryRow;
  let receipts: BankEntry["receipts"] = [];
  if (row.matched_at) {
    const matches = await db.from("bank_statement_matches").select("receipt_id").eq("property_id", property).eq("entry_id", row.id).is("revoked_at", null).limit(100);
    if (matches.error) throw bankReadError(matches.error);
    const linked = await db.from("financial_receipts").select("id,receipt_code,amount_cents").eq("property_id", property)
      .in("id", (matches.data ?? []).map(match => match.receipt_id)).order("receipt_code");
    if (linked.error) throw bankReadError(linked.error);
    receipts = (linked.data ?? []).map(receipt => ({ id: receipt.id, code: receipt.receipt_code, amountCents: Number(receipt.amount_cents) }));
  }
  const [refunds, refundedFrom] = await Promise.all([deductedRefunds(db, property, row.matched_at ? [row.id] : []), refundedCredits(db, property, [row])]);
  return { ...mapBankEntry(row, labels, { receipts, refunds: refunds.get(row.id) ?? [], refundOf: row.refund_of_entry_id ? refundedFrom.get(row.refund_of_entry_id) ?? null : null }), accountId: row.account_id, accountName: accounts.get(row.account_id)?.name ?? "Conta bancária" };
}
export type StatementMovement = BankEntry & { accountId: string; accountName: string };
/**
 * Movimentos do extrato para a tela de Transações, em todas as contas bancárias (ou em uma só):
 *   - "out": saídas (débitos); situation escolhe em aberto, classificadas ou todas;
 *   - "statement_only": créditos não ligados a entrada do sistema ("Só no extrato"); situation separa os pendentes dos que não precisam.
 * category aceita o código da categoria ou "sem_classificacao" (só para saídas).
 */
export async function listStatementMovements(input: TransactionPeriod & {
  kind: StatementMovementKind; situation?: Extract<BankSituation, "open" | "classified"> | "all"; category?: string | null;
  search?: string | null; accountId?: string | null; page?: number; pageSize?: number;
}) {
  const { db, property } = await bankScope();
  const page = Math.max(1, Math.min(100_000, input.page ?? 1));
  const pageSize = Math.max(1, Math.min(100, input.pageSize ?? 50));
  let query = db.from("bank_statement_entries").select(BANK_ENTRY_COLUMNS, { count: "exact" }).eq("property_id", property);
  if (input.kind === "out") {
    query = query.lt("amount_cents", 0);
    const situation = input.category === UNCLASSIFIED_KEY ? "open" : input.situation ?? "all";
    if (situation === "open") query = query.is("category_code", null);
    if (situation === "classified") query = query.not("category_code", "is", null);
  } else {
    query = query.gt("amount_cents", 0).is("matched_at", null);
    const pending = `(${PENDING_CREDIT_CATEGORIES.join(",")})`;
    if (input.situation === "open") query = query.or(`category_code.is.null,category_code.in.${pending}`);
    if (input.situation === "classified") query = query.not("category_code", "is", null).not("category_code", "in", pending);
  }
  if (input.category && input.category !== UNCLASSIFIED_KEY) query = query.eq("category_code", input.category);
  if (input.accountId) query = query.eq("account_id", input.accountId);
  if (input.dateFrom) query = query.gte("posted_on", input.dateFrom);
  if (input.dateTo) query = query.lte("posted_on", input.dateTo);
  const searchFilter = bankEntrySearchFilter(input.search);
  if (searchFilter) query = query.or(searchFilter);
  const { data, error, count } = await query.order("posted_on", { ascending: false }).order("id", { ascending: false })
    .range((page - 1) * pageSize, page * pageSize - 1);
  if (error) throw bankReadError(error);
  const rows = (data ?? []) as unknown as BankEntryRow[];
  const [labels, accounts, refundedFrom] = await Promise.all([bankCategoryLabels(db), accountKinds(db, property), refundedCredits(db, property, rows)]);
  const movements: StatementMovement[] = rows.map(row => ({ ...mapBankEntry(row, labels, { refundOf: row.refund_of_entry_id ? refundedFrom.get(row.refund_of_entry_id) ?? null : null }), accountId: row.account_id,
    accountName: accounts.get(row.account_id)?.name ?? "Conta bancária" }));
  return { movements, count: count ?? 0, page, pageSize };
}

export type ReceiptOverview = ReceiptContext & { bankState: ReceiptBankState; kindLabel: string;
  /** Conta em que a entrada foi lançada (para abrir a Conciliação já nela). */
  accountId: string | null; accountKind: string | null };
/**
 * Para uma página de entradas do sistema: reservas e hóspede, lote de OTA, tipo e situação no extrato
 * ("Conciliada", "Pendente" ou "Dinheiro"). Ids desconhecidos ou de outra propriedade ficam de fora.
 */
export async function listReceiptOverview(receiptIds: readonly string[]): Promise<Record<string, ReceiptOverview>> {
  const ids = [...new Set(receiptIds)];
  if (!ids.length) return {};
  const { db, property } = await bankScope();
  const [receipts, matches, accounts] = await Promise.all([
    readByIds<{ id: string; method: string; description: string | null; account_id: string }>(ids, (chunk, from, to) => db.from("financial_receipts")
      .select("id,method,description,account_id").eq("property_id", property).in("id", chunk).order("id").range(from, to)),
    readByIds<{ receipt_id: string }>(ids, (chunk, from, to) => db.from("bank_statement_matches").select("receipt_id")
      .eq("property_id", property).is("revoked_at", null).in("receipt_id", chunk).order("id").range(from, to)),
    accountKinds(db, property),
  ]);
  const contexts = await receiptContexts(db, property, receipts.map(row => row.id));
  const matched = new Set(matches.map(row => row.receipt_id));
  const overview: Record<string, ReceiptOverview> = {};
  for (const row of receipts) {
    const context = contexts.get(row.id);
    if (!context) continue;
    overview[row.id] = { ...context, kindLabel: RECEIPT_KIND_LABELS[context.kind], accountId: row.account_id ?? null, accountKind: accounts.get(row.account_id)?.kind ?? null,
      bankState: receiptBankState({ method: row.method, description: row.description, matched: matched.has(row.id), accountKind: accounts.get(row.account_id)?.kind ?? null }) };
  }
  return overview;
}

/**
 * Ids das entradas do sistema do período que passam nos filtros que a listagem comum não sabe aplicar: situação no
 * extrato ("Conciliada", "Pendente", "Dinheiro") e busca por código, descrição, valor, código da reserva ou nome do
 * hóspede (a mesma busca da coluna "No sistema" da Conciliação). Lê o período inteiro e
 * devolve na ordem da lista (mais recentes primeiro); quem chama corta a página.
 * Com filtro de situação, entradas canceladas ficam de fora.
 */
export async function listReceiptIdsByFilter(input: TransactionPeriod & {
  /** Situações aceitas. Vazio ou ausente = todas. */
  bankStates?: readonly ReceiptBankState[] | null; search?: string | null; method?: string | null; status?: string | null;
}): Promise<string[]> {
  const { db, property } = await bankScope();
  type Row = { id: string; receipt_code: string; description: string | null; amount_cents: number | string; method: string; account_id: string; status: string };
  const text = cleanSearch(input.search ?? "");
  const states = input.bankStates?.length ? input.bankStates : null;
  const [rows, matched, accounts, byReservation] = await Promise.all([
    readAllRows<Row>((from, to) => {
      let query = db.from("financial_receipts").select("id,receipt_code,description,amount_cents,method,account_id,status").eq("property_id", property);
      if (input.dateFrom) query = query.gte("effective_date", input.dateFrom);
      if (input.dateTo) query = query.lte("effective_date", input.dateTo);
      if (input.method) query = query.eq("method", input.method);
      if (input.status) query = query.eq("status", input.status);
      return query.order("effective_date", { ascending: false }).order("id", { ascending: false }).range(from, to);
    }),
    states ? matchedReceiptIds(db, property) : Promise.resolve(new Set<string>()),
    states ? accountKinds(db, property) : Promise.resolve(new Map<string, { name: string; kind: string }>()),
    text.length >= 3 && searchesText(input.search ?? "") ? receiptIdsByReservationSearch(db, property, text) : Promise.resolve(new Set<string>()),
  ]);
  return rows.filter(row => {
    if (states) {
      if (row.status === "cancelled") return false;
      if (!states.includes(receiptBankState({ method: row.method, description: row.description, matched: matched.has(row.id), accountKind: accounts.get(row.account_id)?.kind ?? null }))) return false;
    }
    return byReservation.has(row.id)
      || receiptMatchesSearch({ code: row.receipt_code, description: row.description, amountCents: Number(row.amount_cents) }, input.search ?? "");
  }).map(row => row.id);
}

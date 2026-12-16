/**
 * Regras puras da tela de Transações: leitura dos filtros da URL, o que cada combinação mostra e os links.
 * Sem banco de dados e sem tela.
 */
import { CATEGORY_CODE_PATTERN, cleanSearch, isPendingCategory, searchAmountRange, searchesText, type BankDirection, type ReceiptBankState } from "./bank-entry-situation";
import { financialReceiptMethods, financialReceiptStatuses } from "./financial-receipts";
import { isCalendarDate, monthDateRange } from "./transaction-classification";

/** Linhas por página em cada lista. */
export const RECEIPT_PAGE = 50, STATEMENT_ONLY_PAGE = 25, OUT_PAGE = 50;

export type TransactionsView = "all" | "in" | "out";
export const TRANSACTIONS_VIEWS: readonly TransactionsView[] = ["all", "in", "out"];
export const TRANSACTIONS_VIEW_LABELS: Record<TransactionsView, string> = { all: "Tudo", in: "Entradas", out: "Saídas" };

/** Situação de uma entrada: as três do sistema e "Só no extrato" (crédito classificado, sem entrada do sistema). */
export type InSituation = ReceiptBankState | "statement_only";
export type OutSituation = "open" | "classified";
/** Filtro rápido, que vale nos dois lados: o que ainda falta resolver e o que já está resolvido. */
export type GroupSituation = "pending" | "done";
export type TransactionsSituation = InSituation | OutSituation | GroupSituation;
export const isGroupSituation = (value: string | null): value is GroupSituation => value === "pending" || value === "done";
/** Saída não tem par no sistema: resolvida é a que já tem categoria. */
export const DONE_LABELS: Record<TransactionsView, string> = { all: "Conciliadas ou resolvidas", in: "Conciliadas ou resolvidas", out: "Classificadas" };
export const IN_SITUATION_LABELS: Record<InSituation, string> = {
  with: "Conciliada com o banco", without: "Pendente no sistema", cash: "Não passa no banco", statement_only: "Só no extrato",
};
export const OUT_SITUATION_LABELS: Record<OutSituation, string> = { classified: "Classificada", open: "Pendente" };
const isInSituation = (value: string): value is InSituation => Object.hasOwn(IN_SITUATION_LABELS, value);
const isOutSituation = (value: string): value is OutSituation => Object.hasOwn(OUT_SITUATION_LABELS, value);

/** Mesma chave que o servidor usa para saídas sem categoria. */
export const UNCLASSIFIED_CATEGORY = "sem_classificacao";
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export type TransactionsQuery = {
  view: TransactionsView;
  /** Mês rápido (AAAA-MM). Quando existe, dateFrom e dateTo são o primeiro e o último dia dele. */
  month: string | null;
  dateFrom: string | null; dateTo: string | null;
  situation: TransactionsSituation | null;
  /** Categoria do extrato (código) ou "sem_classificacao". */
  category: string | null;
  method: string | null; status: string | null;
  search: string;
  /** Uma única entrada (depois de registrar, ou vinda de outro lugar). Os outros filtros deixam de valer. */
  receiptId: string | null; registered: boolean;
  /** Um único movimento do extrato (vindo da Conciliação). Os outros filtros deixam de valer. */
  entryId: string | null;
  page: number; statementPage: number; outPage: number;
};
export type RawSearch = Record<string, string | string[] | undefined>;
const one = (value: string | string[] | undefined) => (Array.isArray(value) ? value[0] : value) ?? "";
const pageNumber = (value: string) => { const page = Number(value); return Number.isInteger(page) && page > 0 && page <= 100_000 ? page : 1; };

/**
 * Lê a URL. Filtro inválido é ignorado. Um filtro que só vale para um lado escolhe o lado:
 * situação de entrada, forma ou andamento -> Entradas; situação de saída -> Saídas; categoria -> o lado dela.
 * Quando dois filtros apontam para lados diferentes, vale a situação, depois a categoria.
 */
export function parseTransactionsQuery(raw: RawSearch, categories: readonly { code: string; direction: BankDirection }[]): TransactionsQuery {
  const receiptId = UUID.test(one(raw.receiptId)) ? one(raw.receiptId) : null;
  const base: TransactionsQuery = { view: "all", month: null, dateFrom: null, dateTo: null, situation: null, category: null, method: null,
    status: null, search: "", receiptId, registered: false, entryId: null, page: 1, statementPage: 1, outPage: 1 };
  if (receiptId) return { ...base, view: "in", registered: one(raw.registered) === "1" };
  if (UUID.test(one(raw.entryId))) return { ...base, entryId: one(raw.entryId) };

  const monthRange = monthDateRange(one(raw.month));
  let dateFrom = monthRange ? monthRange.from : isCalendarDate(one(raw.dateFrom)) ? one(raw.dateFrom) : null;
  const dateTo = monthRange ? monthRange.to : isCalendarDate(one(raw.dateTo)) ? one(raw.dateTo) : null;
  if (dateFrom && dateTo && dateFrom > dateTo) dateFrom = null;
  // De/até que cobrem um mês inteiro contam como o mês rápido (é o que o formulário de filtros envia).
  const wholeMonth = dateFrom && dateTo ? monthDateRange(dateFrom.slice(0, 7)) : null;
  const month = monthRange ? one(raw.month) : wholeMonth && wholeMonth.from === dateFrom && wholeMonth.to === dateTo ? dateFrom!.slice(0, 7) : null;

  const requestedView = one(raw.view);
  let view: TransactionsView = requestedView === "in" || requestedView === "out" ? requestedView : "all";
  const rawSituation = one(raw.situation);
  let situation: TransactionsSituation | null = isInSituation(rawSituation) || isOutSituation(rawSituation) || isGroupSituation(rawSituation) ? rawSituation : null;
  const rawCategory = one(raw.category);
  const categoryDirection: BankDirection | null = rawCategory === UNCLASSIFIED_CATEGORY ? "debit"
    : CATEGORY_CODE_PATTERN.test(rawCategory) ? categories.find(category => category.code === rawCategory)?.direction ?? null : null;
  let category = categoryDirection ? rawCategory : null;
  let method = Object.hasOwn(financialReceiptMethods, one(raw.method)) ? one(raw.method) : null;
  let status = Object.hasOwn(financialReceiptStatuses, one(raw.status)) ? one(raw.status) : null;

  if (situation && !isGroupSituation(situation)) view = isInSituation(situation) ? "in" : "out";
  else if (categoryDirection) view = categoryDirection === "credit" ? "in" : "out";
  else if (method || status) view = "in";
  // Categoria tem de combinar com o lado e com a situação escolhidos.
  if (category && ((categoryDirection === "credit") !== (view === "in"))) category = null;
  if (category && view === "in" && situation && situation !== "statement_only" && !isGroupSituation(situation)) category = null;
  if (category === UNCLASSIFIED_CATEGORY && (situation === "classified" || situation === "done")) category = null;
  // Categoria que nunca está naquela situação (ex.: Pendentes + Energia): vale a categoria, senão a lista viria sempre vazia.
  if (category && category !== UNCLASSIFIED_CATEGORY
    && (situation === "done" ? isPendingCategory(category) : (situation === "pending" || situation === "open") && !isPendingCategory(category))) situation = null;
  // Forma e andamento são das entradas do sistema.
  if (view === "out" || situation === "statement_only" || category) { method = null; status = null; }

  return { ...base, view, month, dateFrom, dateTo, situation, category, method, status,
    search: one(raw.q).trim().slice(0, 80), page: pageNumber(one(raw.page)), statementPage: pageNumber(one(raw.statementPage)),
    outPage: pageNumber(one(raw.outPage)) };
}

/** O que a combinação de filtros mostra. */
export function transactionsSections(query: TransactionsQuery) {
  if (query.entryId) return { receipts: false, statementOnly: false, out: false, receiptsNeedScan: false };
  const inSide = query.view !== "out", outSide = query.view !== "in";
  const systemOnly = Boolean(query.receiptId || query.method || query.status
    || (query.situation && query.situation !== "statement_only" && !isGroupSituation(query.situation)));
  const statementOnly = query.situation === "statement_only" || (query.view === "in" && Boolean(query.category));
  return {
    /** Entradas do sistema (recebimentos). */
    receipts: inSide && !statementOnly,
    /** Créditos do extrato classificados e sem entrada do sistema. */
    statementOnly: inSide && !systemOnly,
    /** Débitos do extrato. */
    out: outSide,
    /** A lista de entradas precisa da leitura filtrada (situação no extrato ou busca), que a listagem comum não faz. */
    receiptsNeedScan: inSide && !statementOnly && !query.receiptId
      && Boolean(query.search || (query.situation && query.situation !== "statement_only")),
  };
}

/** Quantos filtros além do período e do lado estão valendo (para o resumo do bloco de filtros). */
export function activeFilterCount(query: TransactionsQuery): number {
  return [query.situation, query.category, query.method, query.status, query.search].filter(Boolean).length
    + (!query.month && (query.dateFrom || query.dateTo) ? 1 : 0);
}

/**
 * Caminho da tela com os filtros dados (sem o prefixo da área). Mudou filtro -> as páginas voltam para a primeira,
 * a não ser que a mudança seja a própria página.
 */
export function transactionsHref(query: TransactionsQuery, change: Partial<TransactionsQuery> = {}): string {
  const pagesOnly = Object.keys(change).every(key => key === "page" || key === "statementPage" || key === "outPage");
  const next = { ...query, ...(pagesOnly ? {} : { page: 1, statementPage: 1, outPage: 1 }), ...change };
  const params = new URLSearchParams();
  if (next.receiptId) {
    params.set("receiptId", next.receiptId);
    if (next.registered) params.set("registered", "1");
    return `/financeiro/transacoes?${params}`;
  }
  if (next.entryId) return `/financeiro/transacoes?entryId=${next.entryId}`;
  if (next.view !== "all") params.set("view", next.view);
  if (next.month) params.set("month", next.month);
  else {
    if (next.dateFrom) params.set("dateFrom", next.dateFrom);
    if (next.dateTo) params.set("dateTo", next.dateTo);
  }
  if (next.situation) params.set("situation", next.situation);
  if (next.category) params.set("category", next.category);
  if (next.method) params.set("method", next.method);
  if (next.status) params.set("status", next.status);
  if (next.search) params.set("q", next.search);
  if (next.page > 1) params.set("page", String(next.page));
  if (next.statementPage > 1) params.set("statementPage", String(next.statementPage));
  if (next.outPage > 1) params.set("outPage", String(next.outPage));
  const text = params.toString();
  return text ? `/financeiro/transacoes?${text}` : "/financeiro/transacoes";
}

type Line = { count: number; cents: number };
export type SourceLine = Line & { label: string };
/**
 * Quanto falta e quanto já está resolvido, sempre separado por origem: o mesmo dinheiro costuma estar no sistema E no
 * banco, então somar os dois contaria o valor em dobro. Entradas e saídas do banco também não se misturam. Centavos positivos.
 */
export function situationTotals(view: TransactionsView, summary: {
  receipts: { withBank: Line; withoutBank: Line; cash: Line };
  statement: { creditsMatched: Line; creditsOnlyInStatement: Line; creditsPending: Line; creditsOpen: Line; debitsClassified: Line; debitsOpen: Line };
}): Record<"all" | GroupSituation, SourceLine[]> {
  const { receipts, statement } = summary;
  const sum = (...lines: Line[]): Line => ({ count: lines.reduce((total, line) => total + line.count, 0), cents: lines.reduce((total, line) => total + Math.abs(line.cents), 0) });
  const notNeeded = { count: statement.creditsOnlyInStatement.count - statement.creditsPending.count, cents: statement.creditsOnlyInStatement.cents - statement.creditsPending.cents };
  const system = { label: "No sistema", pending: sum(receipts.withoutBank), done: sum(receipts.withBank, receipts.cash) };
  const credits = { label: view === "all" ? "Entradas do banco" : "No banco", pending: sum(statement.creditsPending, statement.creditsOpen), done: sum(statement.creditsMatched, notNeeded) };
  const debits = { label: view === "all" ? "Saídas do banco" : "No banco", pending: sum(statement.debitsOpen), done: sum(statement.debitsClassified) };
  const sources = view === "in" ? [system, credits] : view === "out" ? [debits] : [system, credits, debits];
  return {
    all: sources.map(item => ({ label: item.label, ...sum(item.pending, item.done) })),
    pending: sources.map(item => ({ label: item.label, ...item.pending })),
    done: sources.map(item => ({ label: item.label, ...item.done })),
  };
}

/** Trocar de lado: tira os filtros que só valem para o outro lado. */
export function viewChange(query: TransactionsQuery, view: TransactionsView): Partial<TransactionsQuery> {
  const keepSituation = query.situation && (isGroupSituation(query.situation) || (view === "in" ? isInSituation(query.situation) : view === "out" ? isOutSituation(query.situation) : false));
  return { view, receiptId: null, entryId: null, registered: false, situation: keepSituation ? query.situation : null, category: null,
    method: view === "in" ? query.method : null, status: view === "in" ? query.status : null };
}

const plain = (value: string) => value.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();
/** Busca em uma entrada do sistema: código, descrição (sem acento) ou valor ("150" vale de 150,00 a 150,99). Busca vazia aceita tudo. */
export function receiptMatchesSearch(receipt: { code: string; description: string | null; amountCents: number }, search: string): boolean {
  const text = plain(cleanSearch(search));
  const amount = searchAmountRange(search);
  if (!text && !amount) return true;
  const cents = Math.abs(receipt.amountCents);
  if (amount && cents >= amount.from && cents <= amount.to) return true;
  // Valor curto não procura em texto: "150" apareceria dentro de datas e documentos. Só vale como fim do código ("123" acha REC-000123).
  if (!searchesText(search)) return /^\d+$/.test(text) && plain(receipt.code).endsWith(`0${text}`);
  const haystack = plain(`${receipt.code} ${receipt.description ?? ""}`);
  return text.split(" ").every(word => haystack.includes(word));
}

/** Página pedida dentro do que existe. */
export function clampPage(page: number, count: number, pageSize: number): { page: number; pages: number } {
  const pages = Math.max(1, Math.ceil(count / pageSize));
  return { page: Math.min(Math.max(1, page), pages), pages };
}

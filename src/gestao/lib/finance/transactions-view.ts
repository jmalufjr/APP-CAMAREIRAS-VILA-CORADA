/**
 * Regras puras da tela de Transações: leitura dos filtros da URL, totais das abas e links. Aqui só entram os lançamentos
 * do sistema, conciliados ou não; o extrato do banco fica na Conciliação. Sem banco de dados e sem tela.
 */
import { cleanSearch, searchAmountRange, searchesText, type ReceiptBankState } from "./bank-entry-situation";
import { financialReceiptMethods } from "./financial-receipts";
import { isCalendarDate, monthDateRange, type MoneyLine } from "./transaction-classification";

/** Linhas por página. */
export const TRANSACTIONS_PAGE = 50;

/** "done" = ligada ao extrato, ou que não passa no banco da pousada (dinheiro, Conta da Érika, Outros) e já está comprovada. */
export type TransactionsSituation = "pending" | "done" | "cancelled";
export type TransactionState = ReceiptBankState | "cancelled";
/** Situações de links antigos, quando a tela ainda separava cada caso. */
const SITUATIONS: Record<string, TransactionsSituation> = { pending: "pending", done: "done", cancelled: "cancelled", without: "pending", with: "done", cash: "done" };
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export type PeriodQuery = {
  /** Mês rápido (AAAA-MM). Quando existe, dateFrom e dateTo são o primeiro e o último dia dele. */
  month: string | null; dateFrom: string | null; dateTo: string | null;
};
/**
 * "all" = entradas e saídas juntas (como a tela abre); "in" = entradas; "out" = saídas. Saída ainda não é lançada no
 * sistema: a aba dela existe, e fica vazia; em "all" só há entradas.
 */
export type TransactionsFlow = "all" | "in" | "out";
export type TransactionsQuery = PeriodQuery & {
  flow: TransactionsFlow;
  situation: TransactionsSituation | null; method: string | null; search: string;
  /** Uma única entrada (depois de registrar, ou vinda de outro lugar). Os outros filtros deixam de valer. */
  receiptId: string | null; registered: boolean;
  page: number;
};
export type RawSearch = Record<string, string | string[] | undefined>;
const one = (value: string | string[] | undefined) => (Array.isArray(value) ? value[0] : value) ?? "";
const pageNumber = (value: string) => { const page = Number(value); return Number.isInteger(page) && page > 0 && page <= 100_000 ? page : 1; };

/** Período da URL: mês rápido ou de/até. Data que não existe é ignorada. */
export function parsePeriod(raw: RawSearch): PeriodQuery {
  const monthRange = monthDateRange(one(raw.month));
  let dateFrom = monthRange ? monthRange.from : isCalendarDate(one(raw.dateFrom)) ? one(raw.dateFrom) : null;
  const dateTo = monthRange ? monthRange.to : isCalendarDate(one(raw.dateTo)) ? one(raw.dateTo) : null;
  if (dateFrom && dateTo && dateFrom > dateTo) dateFrom = null;
  // De/até que cobrem um mês inteiro contam como o mês rápido (é o que o formulário de filtros envia).
  const wholeMonth = dateFrom && dateTo ? monthDateRange(dateFrom.slice(0, 7)) : null;
  const month = monthRange ? one(raw.month) : wholeMonth && wholeMonth.from === dateFrom && wholeMonth.to === dateTo ? dateFrom!.slice(0, 7) : null;
  return { month, dateFrom, dateTo };
}

/** Lê a URL. Filtro inválido é ignorado. */
export function parseTransactionsQuery(raw: RawSearch): TransactionsQuery {
  const base: TransactionsQuery = { flow: "all", month: null, dateFrom: null, dateTo: null, situation: null, method: null, search: "", receiptId: null, registered: false, page: 1 };
  if (UUID.test(one(raw.receiptId))) return { ...base, receiptId: one(raw.receiptId), registered: one(raw.registered) === "1" };
  // Nas saídas não há o que filtrar ainda; o período só é guardado para a volta às outras abas.
  if (one(raw.flow) === "out") return { ...base, flow: "out", ...parsePeriod(raw) };
  // status=cancelled vem de links antigos.
  const situation = one(raw.situation) || (one(raw.status) === "cancelled" ? "cancelled" : "");
  return { ...base, flow: one(raw.flow) === "in" ? "in" : "all", ...parsePeriod(raw), situation: Object.hasOwn(SITUATIONS, situation) ? SITUATIONS[situation] : null,
    method: Object.hasOwn(financialReceiptMethods, one(raw.method)) ? one(raw.method) : null,
    search: one(raw.q).trim().slice(0, 80), page: pageNumber(one(raw.page)) };
}

/** Quantos filtros do formulário estão valendo: busca, forma e um de/até que não seja um mês inteiro. */
export function activeFilterCount(query: TransactionsQuery): number {
  return [query.method, query.search].filter(Boolean).length + (!query.month && (query.dateFrom || query.dateTo) ? 1 : 0);
}

const periodParams = (period: PeriodQuery) => {
  const params = new URLSearchParams();
  if (period.month) params.set("month", period.month);
  else {
    if (period.dateFrom) params.set("dateFrom", period.dateFrom);
    if (period.dateTo) params.set("dateTo", period.dateTo);
  }
  return params;
};
const withParams = (path: string, params: URLSearchParams) => params.size ? `${path}?${params}` : path;

/** Caminho da tela com os filtros dados (sem o prefixo da área). Mudou filtro -> volta para a primeira página. */
export function transactionsHref(query: TransactionsQuery, change: Partial<TransactionsQuery> = {}): string {
  const next = { ...query, page: 1, ...change };
  if (next.receiptId) return `/financeiro/transacoes?receiptId=${next.receiptId}${next.registered ? "&registered=1" : ""}`;
  const params = periodParams(next);
  if (next.flow === "out") { params.set("flow", "out"); return withParams("/financeiro/transacoes", params); }
  if (next.flow === "in") params.set("flow", "in");
  if (next.situation) params.set("situation", next.situation);
  if (next.method) params.set("method", next.method);
  if (next.search) params.set("q", next.search);
  if (next.page > 1) params.set("page", String(next.page));
  return withParams("/financeiro/transacoes", params);
}
export const financeReportHref = (period: PeriodQuery) => withParams("/financeiro/relatorio", periodParams(period));

/** A transação aparece na aba escolhida? Sem aba = todas, menos as canceladas. */
export function inSituation(state: TransactionState, situation: TransactionsSituation | null): boolean {
  if (situation === "cancelled" || state === "cancelled") return situation === "cancelled" && state === "cancelled";
  return situation === null || (situation === "pending") === (state === "without");
}
/** Quantidade e valor de cada aba. "all" não conta as canceladas. */
export function transactionTotals(rows: readonly { state: TransactionState; cents: number }[]): Record<"all" | TransactionsSituation, MoneyLine> {
  const sum = (situation: TransactionsSituation | null) => rows.filter(row => inSituation(row.state, situation))
    .reduce((total, row) => ({ count: total.count + 1, cents: total.cents + row.cents }), { count: 0, cents: 0 });
  return { all: sum(null), pending: sum("pending"), done: sum("done"), cancelled: sum("cancelled") };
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

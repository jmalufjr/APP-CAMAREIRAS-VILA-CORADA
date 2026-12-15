import { NextRequest } from "next/server";
import { requestHasDirectorSession } from "@/gestao/lib/auth/manual-transaction-request-auth.server";
import { CATEGORY_CODE_PATTERN } from "@/gestao/lib/finance/bank-entry-situation";
import { isUuid } from "@/gestao/lib/finance/reservation-receivables";
import { isCalendarDate, monthDateRange } from "@/gestao/lib/finance/transaction-classification";
import { UNCLASSIFIED_KEY, listReceiptOverview, listStatementMovements, transactionsSummary } from "@/gestao/lib/finance/transactions-overview.server";
import { json, pageParam, readFailure } from "../respostas";

const invalid = () => json({ error: "Filtro inválido." }, 400);

/** Período: month=AAAA-MM, ou dateFrom/dateTo (AAAA-MM-DD, cada um opcional). null = inválido. */
function period(params: URLSearchParams): { dateFrom: string | null; dateTo: string | null } | null {
  const month = params.get("month") || null, dateFrom = params.get("dateFrom") || null, dateTo = params.get("dateTo") || null;
  if (month) {
    const range = monthDateRange(month);
    return range && !dateFrom && !dateTo ? { dateFrom: range.from, dateTo: range.to } : null;
  }
  if ((dateFrom && !isCalendarDate(dateFrom)) || (dateTo && !isCalendarDate(dateTo)) || (dateFrom && dateTo && dateFrom > dateTo)) return null;
  return { dateFrom, dateTo };
}

/** O resumo soma o período inteiro linha a linha: pela rota, só com período fechado de até um ano (366 dias). */
const SUMMARY_MAX_DAYS = 366;
function summaryPeriodAllowed(range: { dateFrom: string | null; dateTo: string | null }): boolean {
  if (!range.dateFrom || !range.dateTo) return false;
  return (Date.parse(`${range.dateTo}T12:00:00Z`) - Date.parse(`${range.dateFrom}T12:00:00Z`)) / 86_400_000 < SUMMARY_MAX_DAYS;
}

/**
 * Leituras da tela de Transações (somente consulta):
 *   view=summary   resumo do período com quebra por categoria (exige month, ou dateFrom e dateTo com até um ano);
 *   view=movements saídas do extrato (kind=out) ou créditos "só no extrato" (kind=statement_only);
 *   view=receipts  reserva, hóspede, tipo e situação no extrato de até 100 entradas do sistema (ids=uuid,uuid).
 */
export async function GET(request: NextRequest) {
  if (!requestHasDirectorSession(request)) return json({ error: "Não autorizado." }, 401);
  const params = request.nextUrl.searchParams;
  const view = params.get("view") ?? "summary";
  try {
    if (view === "receipts") {
      const ids = (params.get("ids") ?? "").split(",").filter(Boolean);
      if (ids.length < 1 || ids.length > 100 || !ids.every(isUuid)) return invalid();
      return json({ receipts: await listReceiptOverview(ids) });
    }
    const range = period(params);
    if (!range) return invalid();
    if (view === "summary") {
      if (!summaryPeriodAllowed(range)) return json({ error: "Informe o período do resumo: um mês, ou de/até com no máximo um ano." }, 400);
      return json(await transactionsSummary(range));
    }
    if (view !== "movements") return invalid();
    const kind = params.get("kind") ?? "out";
    const situation = params.get("situation") ?? "all";
    const category = params.get("category") || null;
    const search = params.get("search") ?? "";
    const accountId = params.get("accountId") || null;
    const page = pageParam(params.get("page"));
    if ((kind !== "out" && kind !== "statement_only") || (situation !== "all" && situation !== "open" && situation !== "classified")
      || (kind === "statement_only" && (situation === "open" || category === UNCLASSIFIED_KEY))
      || (category !== null && !CATEGORY_CODE_PATTERN.test(category)) || search.length > 80 || page === null
      || (accountId !== null && !isUuid(accountId))) return invalid();
    return json(await listStatementMovements({ ...range, kind, situation, category, search, accountId, page }));
  } catch (caught) { return readFailure(caught); }
}

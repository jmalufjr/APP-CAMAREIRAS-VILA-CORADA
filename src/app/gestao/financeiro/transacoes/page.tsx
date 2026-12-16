import { cookies } from "next/headers";
import area from "@/gestao/components/finance/finance-area.module.css";
import { TransactionsScreen } from "@/gestao/components/finance/transactions-screen";
import { PagePerformanceReporter } from "@/gestao/components/observability/performance-reporter";
import { currentFortalezaDate } from "@/gestao/lib/finance/financial-receipts";
import { listFinancialReceipts } from "@/gestao/lib/finance/financial-receipts.server";
import { listFinancialAccountChoices } from "@/gestao/lib/finance/financial-accounts.server";
import { listBankCategories } from "@/gestao/lib/finance/bank-statements.server";
import { listReceiptIdsByFilter, getStatementMovement, listReceiptOverview, listStatementMovements, transactionsSummary } from "@/gestao/lib/finance/transactions-overview.server";
import { OUT_PAGE, RECEIPT_PAGE, STATEMENT_ONLY_PAGE, clampPage, parseTransactionsQuery, transactionsSections, type RawSearch } from "@/gestao/lib/finance/transactions-view";
import { measureServerPage } from "@/gestao/lib/observability/performance-observability.server";
import { getBoundSessionIdentity } from "@/gestao/lib/auth/session-auth.server";

export const dynamic = "force-dynamic";

export default async function FinancialReceiptsPage({ searchParams }: { searchParams: Promise<RawSearch> }) {
  return measureServerPage("financial_receipts", async () => {
    const [raw, categories, accountStore, cookieStore] = await Promise.all([searchParams, listBankCategories().catch(() => null), listFinancialAccountChoices(), cookies()]);
    const readOnly = getBoundSessionIdentity(cookieStore.getAll())?.readOnly === true;
    const query = parseTransactionsQuery(raw, categories ?? []);
    const sections = transactionsSections(query);
    // Uma transação só (link da Conciliação ou entrada recém-registrada): sem resumo, período nem filtros.
    const focused = Boolean(query.receiptId || query.entryId);
    const period = { dateFrom: query.dateFrom, dateTo: query.dateTo };

    const movementSituation = query.situation === "pending" || query.situation === "open" ? "open" as const
      : query.situation === "done" || query.situation === "classified" ? "classified" as const : "all" as const;

    async function readReceipts() {
      if (!sections.receipts) return null;
      if (!sections.receiptsNeedScan) {
        return listFinancialReceipts({ page: query.page, pageSize: RECEIPT_PAGE, filters: { dateFrom: query.dateFrom ?? undefined, dateTo: query.dateTo ?? undefined,
          method: query.method ?? undefined, status: query.status ?? undefined, receiptId: query.receiptId ?? undefined } });
      }
      // Situação no extrato e busca: escolhe os ids no período inteiro e só então lê a página.
      try {
        const ids = await listReceiptIdsByFilter({ ...period, method: query.method, status: query.status, search: query.search,
          bankStates: query.situation === "pending" ? ["without"] : query.situation === "done" ? ["with", "cash"]
            : query.situation === "with" || query.situation === "without" || query.situation === "cash" ? [query.situation] : null });
        const { page } = clampPage(query.page, ids.length, RECEIPT_PAGE);
        const store = await listFinancialReceipts({ ids: ids.slice((page - 1) * RECEIPT_PAGE, page * RECEIPT_PAGE) });
        return store.state === "connected" ? { ...store, count: ids.length, page, pageSize: RECEIPT_PAGE } : store;
      } catch { return { state: "unavailable" as const }; }
    }
    const [summary, receiptStore, statementOnly, out, focusedEntry] = await Promise.all([
      focused ? null : transactionsSummary(period).catch(() => null),
      readReceipts(),
      sections.statementOnly ? listStatementMovements({ ...period, kind: "statement_only", situation: movementSituation, category: query.category, search: query.search,
        page: query.statementPage, pageSize: STATEMENT_ONLY_PAGE }).catch(() => null) : null,
      sections.out ? listStatementMovements({ ...period, kind: "out", situation: movementSituation,
        category: query.category, search: query.search, page: query.outPage, pageSize: OUT_PAGE }).catch(() => null) : null,
      query.entryId ? getStatementMovement(query.entryId).catch(() => undefined) : null,
    ]);
    const receipts = receiptStore?.state === "connected" ? receiptStore.receipts : [];
    // Hóspede, reserva, tipo e situação no extrato de cada entrada da página. Se a leitura falhar, a lista aparece sem isso.
    const statementInfo = receipts.length ? await listReceiptOverview(receipts.map(receipt => receipt.id)).catch(() => undefined) : undefined;

    return <section className={`financialWorkspace financeAreaWorkspace vidro-tons ${area.workspace}`}><PagePerformanceReporter routeKey="financial_receipts"/>
      <TransactionsScreen query={query} today={currentFortalezaDate()} categories={categories} summary={summary} accounts={accountStore.accounts}
        canEdit={accountStore.state === "connected" && !readOnly} receiptStore={receiptStore} statementInfo={statementInfo}
        statementOnly={statementOnly} out={out} focusedEntry={focusedEntry}/>
    </section>;
  });
}

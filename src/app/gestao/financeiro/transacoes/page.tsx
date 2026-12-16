import { cookies } from "next/headers";
import area from "@/gestao/components/finance/finance-area.module.css";
import { TransactionsScreen } from "@/gestao/components/finance/transactions-screen";
import { PagePerformanceReporter } from "@/gestao/components/observability/performance-reporter";
import { currentFortalezaDate } from "@/gestao/lib/finance/financial-receipts";
import { listFinancialReceipts } from "@/gestao/lib/finance/financial-receipts.server";
import { listFinancialAccountChoices } from "@/gestao/lib/finance/financial-accounts.server";
import { listReceiptOverview, listTransactions } from "@/gestao/lib/finance/transactions-overview.server";
import { TRANSACTIONS_PAGE, clampPage, inSituation, parseTransactionsQuery, transactionTotals, type RawSearch } from "@/gestao/lib/finance/transactions-view";
import { measureServerPage } from "@/gestao/lib/observability/performance-observability.server";
import { getBoundSessionIdentity } from "@/gestao/lib/auth/session-auth.server";

export const dynamic = "force-dynamic";

export default async function TransactionsPage({ searchParams }: { searchParams: Promise<RawSearch> }) {
  return measureServerPage("financial_receipts", async () => {
    const [raw, accountStore, cookieStore] = await Promise.all([searchParams, listFinancialAccountChoices(), cookies()]);
    const readOnly = getBoundSessionIdentity(cookieStore.getAll())?.readOnly === true;
    const query = parseTransactionsQuery(raw);

    // Saídas ainda não são lançadas no sistema: nada a ler.
    if (query.flow === "out") return <section className={`financialWorkspace financeAreaWorkspace vidro-tons ${area.workspace}`}><PagePerformanceReporter routeKey="financial_receipts"/>
      <TransactionsScreen query={query} today={currentFortalezaDate()} totals={null} receipts={[]} page={1} pages={1} accounts={accountStore.accounts} canEdit={false}/>
    </section>;
    // Uma transação só (link da Conciliação ou entrada recém-registrada): sem abas, período nem filtros.
    // Tudo e Entradas leem o mesmo, até existirem saídas lançadas para juntar em Tudo.
    const rows = query.receiptId ? [] : await listTransactions(query).catch(() => null);
    const shown = (rows ?? []).filter(row => inSituation(row.state, query.situation));
    const { page, pages } = clampPage(query.page, shown.length, TRANSACTIONS_PAGE);
    const store = rows === null ? null : await listFinancialReceipts(query.receiptId ? { filters: { receiptId: query.receiptId } }
      : { ids: shown.slice((page - 1) * TRANSACTIONS_PAGE, page * TRANSACTIONS_PAGE).map(row => row.id) });
    const receipts = store?.state === "connected" ? store.receipts : null;
    // Hóspede, reserva, tipo e situação de cada entrada da página. Se a leitura falhar, a lista aparece sem isso.
    const statementInfo = receipts?.length ? await listReceiptOverview(receipts.map(receipt => receipt.id)).catch(() => undefined) : undefined;

    return <section className={`financialWorkspace financeAreaWorkspace vidro-tons ${area.workspace}`}><PagePerformanceReporter routeKey="financial_receipts"/>
      <TransactionsScreen query={query} today={currentFortalezaDate()} totals={rows && !query.receiptId ? transactionTotals(rows) : null} receipts={receipts}
        page={page} pages={pages} statementInfo={statementInfo} accounts={accountStore.accounts} canEdit={accountStore.state === "connected" && !readOnly}/>
    </section>;
  });
}

import area from "@/gestao/components/finance/finance-area.module.css";
import { FinanceReportScreen } from "@/gestao/components/finance/finance-report-screen";
import { PagePerformanceReporter } from "@/gestao/components/observability/performance-reporter";
import { currentFortalezaDate } from "@/gestao/lib/finance/financial-receipts";
import { transactionsSummary } from "@/gestao/lib/finance/transactions-overview.server";
import { parsePeriod, type RawSearch } from "@/gestao/lib/finance/transactions-view";
import { measureServerPage } from "@/gestao/lib/observability/performance-observability.server";

export const dynamic = "force-dynamic";

export default async function FinanceReportPage({ searchParams }: { searchParams: Promise<RawSearch> }) {
  return measureServerPage("financial_receipts", async () => {
    const period = parsePeriod(await searchParams);
    const summary = await transactionsSummary(period).catch(() => null);
    return <section className={`financialWorkspace financeAreaWorkspace vidro-tons ${area.workspace}`}><PagePerformanceReporter routeKey="financial_receipts"/>
      <FinanceReportScreen period={period} today={currentFortalezaDate()} summary={summary}/>
    </section>;
  });
}

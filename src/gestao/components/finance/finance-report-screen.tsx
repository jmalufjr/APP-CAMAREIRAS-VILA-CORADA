import { FinancePeriodHero } from "./finance-period-hero";
import { FlowArrow } from "./flow-arrow";
import { TransactionCategoryBreakdown } from "./transaction-category-breakdown";
import { gestaoPath } from "@/gestao/lib/base-path";
import type { TransactionsSummary } from "@/gestao/lib/finance/transactions-overview.server";
import { financeReportHref, type PeriodQuery } from "@/gestao/lib/finance/transactions-view";
import styles from "./finance-report-screen.module.css";

const money = (value: number) => new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL" }).format(value / 100);
const plural = (count: number, one: string, many: string) => `${count} ${count === 1 ? one : many}`;

/** Indicadores do período: junta o sistema e o extrato do banco, sem contar o mesmo dinheiro duas vezes. summary null = leitura falhou. */
export function FinanceReportScreen({ period, today, summary }: { period: PeriodQuery; today: string; summary: TransactionsSummary | null }) {
  const open = summary?.statement.creditsOpen;
  return <div className={styles.screen}>
    <FinancePeriodHero title="Relatório financeiro" description="Entradas, saídas e resultado do período, somando o sistema e o extrato do banco." today={today} period={period}
      hrefFor={next => gestaoPath(financeReportHref(next))}/>
    {summary ? <>
      <section className={styles.figures} aria-label="Resumo do período">
        <article data-tone="in"><span><FlowArrow flow="in"/>Entradas</span><strong>{money(summary.in.cents)}</strong><small>{plural(summary.in.count, "lançamento", "lançamentos")}</small></article>
        <article data-tone="out"><span><FlowArrow flow="out"/>Saídas</span><strong>{money(summary.out.cents)}</strong><small>{plural(summary.out.count, "saída do banco", "saídas do banco")}</small></article>
        <article data-tone={summary.resultCents < 0 ? "out" : "in"}><span>Resultado</span><strong>{money(summary.resultCents)}</strong><small>Entradas menos saídas</small></article>
        <article><span>Resolvido</span><strong>{summary.resolved.percentByCount === null ? "—" : `${summary.resolved.percentByCount}%`}</strong>
          <small>{summary.resolved.percentByCount === null ? "Nada neste período" : `${summary.resolved.resolvedCount} de ${plural(summary.resolved.totalCount, "lançamento", "lançamentos")}`}</small></article>
      </section>
      {open?.count || summary.statement.creditsPending.count ? <p className={styles.note}>
        {open?.count ? `${plural(open.count, "entrada do banco sem categoria está", "entradas do banco sem categoria estão")} fora deste total (${money(open.cents)}). ` : ""}
        {summary.statement.creditsPending.count ? `${plural(summary.statement.creditsPending.count, "entrada do banco ainda pendente pode", "entradas do banco ainda pendentes podem")} repetir uma entrada do sistema (${money(summary.statement.creditsPending.cents)}).` : ""}
      </p> : null}
      <div className={styles.breakdowns}>
        <TransactionCategoryBreakdown tone="in" title="Entradas por tipo" hint="Do sistema, pelo que pagaram, e do banco, pela categoria." lines={summary.inByCategory} totalCents={summary.in.cents} emptyText="Nenhuma entrada neste período."/>
        <TransactionCategoryBreakdown tone="out" title="Saídas por categoria" hint="Do banco, pela categoria dada na conciliação." lines={summary.outByCategory} totalCents={summary.out.cents} emptyText="Nenhuma saída no extrato neste período."/>
      </div>
    </> : <p className={styles.unavailable} role="status">O relatório está indisponível. Atualize a página para tentar novamente.</p>}
  </div>;
}

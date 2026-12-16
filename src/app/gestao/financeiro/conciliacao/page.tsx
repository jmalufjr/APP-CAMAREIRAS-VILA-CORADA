import Link from "next/link";
import { cookies } from "next/headers";
import { FinancialAreaHeading } from "@/gestao/components/finance/financial-area-heading";
import { BankStatementBoard } from "@/gestao/components/finance/bank-statement-board";
import { parseReconciliationQuery } from "@/gestao/components/finance/bank-reconciliation-view";
import { PagePerformanceReporter } from "@/gestao/components/observability/performance-reporter";
import { listBankAccounts } from "@/gestao/lib/finance/bank-statements.server";
import { measureServerPage } from "@/gestao/lib/observability/performance-observability.server";
import { getBoundSessionIdentity } from "@/gestao/lib/auth/session-auth.server";
import styles from "./reconciliation-page.module.css";
import { gestaoPath } from "@/gestao/lib/base-path";

export const dynamic = "force-dynamic";

/**
 * A URL diz onde abrir (links de item pendente de Transações e Reservas): accountId, direction (credit|debit),
 * situation, month (AAAA-MM), q (busca em "No banco"), sq (busca em "No sistema") e pane=system. Tudo validado; o que
 * for inválido é ignorado.
 */
export default async function ReconciliationPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  return measureServerPage("financial_receipts", async () => {
    const [accounts, cookieStore, raw] = await Promise.all([listBankAccounts().catch(() => null), cookies(), searchParams]);
    const initial = parseReconciliationQuery(raw, (accounts ?? []).map(account => account.id));
    const readOnly = getBoundSessionIdentity(cookieStore.getAll())?.readOnly === true;
    const heading = <>
      <FinancialAreaHeading active="receipts" eyebrow="Financeiro" title="Conciliação bancária" description="O que entrou no banco, ligado ao que está no sistema. Um par de cada vez, sem duplicar dinheiro."/>
      <nav className={styles.sectionNav} aria-label="Áreas financeiras"><Link href={gestaoPath("/financeiro/transacoes")}>Transações</Link><span aria-current="page">Conciliação</span></nav>
    </>;
    return <section className={`financialWorkspace financeAreaWorkspace vidro-tons ${styles.workspace}`}>
      <PagePerformanceReporter routeKey="financial_receipts"/>
      {accounts ? <BankStatementBoard accounts={accounts} readOnly={readOnly} initial={initial} heading={heading}/>
        : <>{heading}<p className={styles.unavailable} role="status">A consulta das contas está indisponível. Atualize a página para tentar novamente.</p></>}
    </section>;
  });
}

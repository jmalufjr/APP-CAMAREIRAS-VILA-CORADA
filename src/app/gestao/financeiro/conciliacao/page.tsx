import Link from "next/link";
import { cookies } from "next/headers";
import { FinancialAreaHeading } from "@/gestao/components/finance/financial-area-heading";
import { BankStatementBoard } from "@/gestao/components/finance/bank-statement-board";
import { PagePerformanceReporter } from "@/gestao/components/observability/performance-reporter";
import { listBankAccounts } from "@/gestao/lib/finance/bank-statements.server";
import { measureServerPage } from "@/gestao/lib/observability/performance-observability.server";
import { getSessionIdentity, SESSION_COOKIE } from "@/gestao/lib/auth/session-auth.server";
import styles from "./reconciliation-page.module.css";
import { gestaoPath } from "@/gestao/lib/base-path";

export const dynamic = "force-dynamic";

export default async function ReconciliationPage() {
  return measureServerPage("financial_receipts", async () => {
    const [accounts, cookieStore] = await Promise.all([listBankAccounts().catch(() => null), cookies()]);
    const readOnly = getSessionIdentity(cookieStore.get(SESSION_COOKIE)?.value, process.env.APP_SESSION_SECRET)?.readOnly === true;
    return <section className={`financialWorkspace financeAreaWorkspace ${styles.workspace}`}>
      <PagePerformanceReporter routeKey="financial_receipts"/>
      <FinancialAreaHeading active="receipts" eyebrow="Financeiro" title="Conciliação bancária" description="Compare o extrato do banco com as entradas do Vila Corada, sem duplicar dinheiro."/>
      <nav className={styles.sectionNav} aria-label="Áreas financeiras"><Link href={gestaoPath("/financeiro/transacoes")}>Transações</Link><span aria-current="page">Conciliação</span></nav>
      {accounts ? <BankStatementBoard accounts={accounts} readOnly={readOnly}/> : <p className={styles.unavailable} role="status">A consulta das contas está indisponível. Atualize a página para tentar novamente.</p>}
    </section>;
  });
}

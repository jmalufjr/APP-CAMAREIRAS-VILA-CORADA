import area from "@/gestao/components/finance/finance-area.module.css";
import { FinancialAreaHeading } from "@/gestao/components/finance/financial-area-heading";
import styles from "../transacoes/transactions-loading.module.css";

/** Aparece na hora do toque no menu ou em um mês. */
export default function FinanceReportLoading() {
  return <section className={`financialWorkspace financeAreaWorkspace vidro-tons ${area.workspace}`} aria-busy="true" aria-label="Carregando relatório">
    <div className={styles.hero}><FinancialAreaHeading active="receipts" eyebrow="Financeiro" title="Relatório financeiro" description="Somando o período…"/></div>
    <p className={styles.srOnly} role="status">Carregando o relatório…</p>
    <div className={styles.rows} aria-hidden="true">{Array.from({ length: 8 }, (_, index) => <span key={index}/>)}</div>
  </section>;
}

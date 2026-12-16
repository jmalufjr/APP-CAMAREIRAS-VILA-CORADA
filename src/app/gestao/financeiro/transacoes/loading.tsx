import area from "@/gestao/components/finance/finance-area.module.css";
import { FinancialAreaHeading } from "@/gestao/components/finance/financial-area-heading";
import styles from "./transactions-loading.module.css";

/** Aparece na hora do toque em um mês, aba ou filtro. Comprido de propósito: assim a página não volta para o topo. */
export default function TransactionsLoading() {
  return <section className={`financialWorkspace financeAreaWorkspace vidro-tons ${area.workspace}`} aria-busy="true" aria-label="Carregando transações">
    <div className={styles.hero}><FinancialAreaHeading active="receipts" eyebrow="Financeiro" title="Transações" description="Buscando os lançamentos…"/></div>
    <p className={styles.srOnly} role="status">Carregando as transações…</p>
    <div className={styles.tabs} aria-hidden="true"/>
    <div className={styles.rows} aria-hidden="true">{Array.from({ length: 24 }, (_, index) => <span key={index}/>)}</div>
  </section>;
}

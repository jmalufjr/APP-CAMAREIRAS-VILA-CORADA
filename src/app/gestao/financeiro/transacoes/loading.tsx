import area from "@/gestao/components/finance/finance-area.module.css";
import { FinancialAreaHeading } from "@/gestao/components/finance/financial-area-heading";
import styles from "./transactions-loading.module.css";

/**
 * Cada mês, aba (Tudo | Entradas | Saídas), linha da quebra por categoria e "Aplicar filtros" é uma navegação inteira.
 * Este esqueleto aparece na hora do toque, no formato da tela (resumo, quebra e listas), até a resposta chegar. Ele é
 * comprido de propósito: as abas e os filtros não voltam a página para o topo, e um esqueleto curto faria isso.
 */
export default function TransactionsLoading() {
  return <section className={`financialWorkspace financeAreaWorkspace vidro-tons ${area.workspace}`} aria-busy="true" aria-label="Carregando transações">
    <div className={styles.hero}><FinancialAreaHeading active="receipts" eyebrow="Financeiro" title="Transações" description="Buscando o que entrou e saiu no período escolhido…"/></div>
    <p className={styles.srOnly} role="status">Carregando o resumo e as listas…</p>
    <div className={styles.summary} aria-hidden="true"/>
    <div className={styles.tabs} aria-hidden="true"/>
    <div className={styles.blocks} aria-hidden="true"><span/><span/></div>
    <div className={styles.rows} aria-hidden="true">{Array.from({ length: 24 }, (_, index) => <span key={index}/>)}</div>
  </section>;
}

import { FinancialAreaHeading } from "@/gestao/components/finance/financial-area-heading";
import styles from "./transactions-page.module.css";

/**
 * Cada mês, aba (Tudo | Entradas | Saídas), linha da quebra por categoria e "Aplicar filtros" é uma navegação inteira.
 * Este esqueleto aparece na hora do toque, no formato da tela (cartões, quebra e lista), até a resposta chegar.
 */
export default function TransactionsLoading() {
  return <section className={`financialWorkspace financeAreaWorkspace ${styles.workspace}`} aria-busy="true" aria-label="Carregando transações">
    <FinancialAreaHeading active="receipts" eyebrow="Financeiro" title="Transações" description="Buscando o que entrou e saiu no período escolhido…"/>
    <nav className={styles.sectionNav} aria-label="Áreas financeiras"><span aria-current="page">Transações</span></nav>
    <p className={styles.summaryTitle} role="status">Carregando o resumo e as listas…</p>
    <div className={styles.loadingCards} aria-hidden="true">{Array.from({ length: 4 }, (_, index) => <span key={index}/>)}</div>
    <div className={styles.loadingBlock} aria-hidden="true"/>
    <div className={styles.loadingRows} aria-hidden="true">{Array.from({ length: 6 }, (_, index) => <span key={index}/>)}</div>
  </section>;
}

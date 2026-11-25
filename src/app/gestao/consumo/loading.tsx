import styles from "./page.module.css";

export default function ConsumptionLoading() {
  return <section className={styles.workspace} role="status" aria-live="polite" aria-busy="true">
    <span className={styles.srOnly}>Carregando contas de consumo.</span>
    <header className={styles.hero}>
      <div><p className={styles.kicker}>Hospedagem / Conferência</p><h1>Consumo</h1></div>
    </header>
    <div className={styles.loadingProgress} aria-hidden="true"/>
    <div className={styles.loadingOverview} aria-hidden="true">
      {[0, 1, 2].map(index => <div key={index}><i/><b/><i/></div>)}
    </div>
    <div className={styles.loadingTabs} aria-hidden="true">
      {[0, 1, 2].map(index => <i key={index}/>)}
    </div>
    <div className={styles.loadingCards} aria-hidden="true">
      {[0, 1, 2].map(index => <div key={index} className={styles.loadingCard}>
        <i/><span><b/><i/></span><b/>
      </div>)}
    </div>
  </section>;
}

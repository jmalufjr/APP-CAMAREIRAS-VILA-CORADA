import styles from "./issuance.module.css";
export default function LoadingFiscal() {
  return <section className={styles.workspace} aria-busy="true" aria-label="Carregando informações fiscais"><header className={styles.heading}><span className={styles.kicker}>Fiscal · Reservas</span><h1>Notas da hospedagem</h1></header><div className={styles.panel}><p role="status" className={styles.hint}>Conferindo os valores e a situação fiscal…</p><div className={styles.loadingRows} aria-hidden="true"><span/><span/><span/></div></div></section>;
}

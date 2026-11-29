import { LoadingPanel } from "./fiscal-ui";
import styles from "./fiscal.module.css";

/** Estado de carregamento comum às seções fiscais. */
export default function LoadingFiscal() {
  return <div className={styles.page} aria-busy="true" aria-label="Carregando a área fiscal">
    <header className={styles.header}><div><p className={styles.eyebrow}>Fiscal</p><h1>Carregando…</h1></div></header>
    <LoadingPanel label="Buscando as informações mais recentes…" />
  </div>;
}

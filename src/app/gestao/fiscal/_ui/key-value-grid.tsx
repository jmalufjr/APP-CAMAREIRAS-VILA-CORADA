import type { ReactNode } from "react";
import styles from "./fiscal-kit.module.css";

export type KeyValueItem = {
  label: string;
  value: ReactNode;
  /** Linha pequena sob o valor. */
  hint?: ReactNode;
};

export type KeyValueGridProps = {
  items: readonly KeyValueItem[];
  /** "grid" (padrão): rótulo em cima, valor embaixo, em colunas. "rows": uma linha por item, valor à direita. */
  layout?: "grid" | "rows";
  /** Número fixo de colunas no computador (1 a 4). Sem isso, cabem quantas couberem. */
  columns?: 1 | 2 | 3 | 4;
};

/** Pares rótulo/valor (lista de definição): dados de uma nota, de um certificado, de uma busca. */
export function KeyValueGrid({ items, layout = "grid", columns }: KeyValueGridProps) {
  return <dl className={styles.keyValue} data-layout={layout} data-columns={columns}>
    {items.map(item => <div key={item.label}>
      <dt>{item.label}</dt>
      <dd>{item.value}{item.hint ? <small>{item.hint}</small> : null}</dd>
    </div>)}
  </dl>;
}

export type DisclosureProps = {
  /** Texto do botão que abre (padrão: "Detalhes técnicos"). */
  summary?: string;
  open?: boolean;
  /** true quando fica fora de um cartão (ganha borda própria). */
  standalone?: boolean;
  children: ReactNode;
};

/**
 * Bloco recolhido. É o lugar das siglas e dos códigos (número de protocolo, chave de acesso, código de retorno):
 * fora dele a tela fala português simples.
 */
export function Disclosure({ summary = "Detalhes técnicos", open, standalone = false, children }: DisclosureProps) {
  return <details className={styles.disclosure} open={open} data-standalone={standalone ? "true" : undefined}>
    <summary>{summary}</summary>
    <div className={styles.disclosureBody}>{children}</div>
  </details>;
}

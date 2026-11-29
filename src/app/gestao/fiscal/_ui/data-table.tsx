import type { ReactNode } from "react";
import { ButtonLink } from "./actions";
import styles from "./fiscal-kit.module.css";

export type DataColumn = {
  /** Texto do cabeçalho. */
  label: string;
  /** Alinha à direita (valores e quantidades). */
  numeric?: boolean;
  /** Cabeçalho só para leitor de tela (coluna de ações). */
  hidden?: boolean;
};

export type DataTableProps = {
  /** Nome da tabela para leitor de tela (ex.: "Notas emitidas em novembro"). */
  caption: string;
  columns: readonly DataColumn[];
  /** As linhas: <DataRow> com um <DataCell> por coluna, na mesma ordem. */
  children: ReactNode;
};

/**
 * Tabela limpa que vira cartões no celular: abaixo de 760px cada linha é um cartão e cada célula mostra o seu
 * rótulo (o "label" do DataCell, gravado em data-label); a célula "primary" sobe para o topo do cartão e a de
 * ações desce para o pé. No computador, cabeçalho discreto, linhas altas e as ações da linha à direita.
 */
export function DataTable({ caption, columns, children }: DataTableProps) {
  return <div className={styles.tableWrap}>
    <table className={styles.table}>
      <caption>{caption}</caption>
      <thead><tr>{columns.map(column => <th key={column.label} scope="col" data-numeric={column.numeric ? "true" : undefined}>
        {column.hidden ? <span className={styles.srOnly}>{column.label}</span> : column.label}</th>)}</tr></thead>
      <tbody>{children}</tbody>
    </table>
  </div>;
}

/** Linha da tabela. "muted" apaga a linha (nota cancelada, por exemplo). */
export function DataRow({ muted = false, children }: { muted?: boolean; children: ReactNode }) {
  return <tr data-muted={muted ? "true" : undefined}>{children}</tr>;
}

export type DataCellProps = {
  /** Nome da coluna: aparece ao lado do valor quando a linha vira cartão. Dispensado em "actions" e "full". */
  label?: string;
  numeric?: boolean;
  /** Célula das ações da linha: à direita no computador, no pé do cartão no celular. Ponha um <ActionBar> dentro. */
  actions?: boolean;
  /** No celular ocupa a largura toda, sem rótulo. */
  full?: boolean;
  /** No celular vira o título do cartão (use na célula que identifica a linha). Implica "full". */
  primary?: boolean;
  colSpan?: number;
  children?: ReactNode;
};

/** Célula. O conteúdo vai dentro de um bloco próprio, para o rótulo do cartão (celular) ficar sempre ao lado dele. */
export function DataCell({ label = "", numeric, actions, full, primary, colSpan, children }: DataCellProps) {
  return <td data-label={label} data-numeric={numeric ? "true" : undefined} data-actions={actions ? "true" : undefined}
    data-full={full || primary ? "true" : undefined} data-primary={primary ? "true" : undefined} colSpan={colSpan}><div>{children}</div></td>;
}

export type PaginationProps = {
  page: number;
  pageCount: number;
  /** Endereço de uma página da lista. */
  href: (page: number) => string;
  /** Nome para leitor de tela (ex.: "Páginas das notas emitidas"). */
  label: string;
};

/** Rodapé de lista com "Anterior" e "Próxima". Não aparece quando só existe uma página. */
export function Pagination({ page, pageCount, href, label }: PaginationProps) {
  if (pageCount <= 1) return null;
  return <nav className={styles.pagination} aria-label={label}>
    <span>Página {page} de {pageCount}</span>
    <div>
      {page > 1 ? <ButtonLink size="sm" href={href(page - 1)}>Anterior</ButtonLink> : null}
      {page < pageCount ? <ButtonLink size="sm" href={href(page + 1)}>Próxima</ButtonLink> : null}
    </div>
  </nav>;
}

import Link from "next/link";
import type { BreakdownLine } from "@/gestao/lib/finance/transaction-classification";
import styles from "./transaction-category-breakdown.module.css";

const money = (cents: number) => new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL" }).format(cents / 100);
const percent = (value: number) => `${new Intl.NumberFormat("pt-BR", { maximumFractionDigits: 1 }).format(value)}%`;

/**
 * Quebra por categoria com barra proporcional. Cada linha vira link quando `hrefFor` devolve um endereço
 * (filtra a lista por aquela categoria); a linha do filtro que está valendo fica marcada.
 */
export function TransactionCategoryBreakdown({ tone, title, hint, lines, totalCents, emptyText, hrefFor, activeKey }: {
  tone: "in" | "out"; title: string; hint: string; lines: readonly BreakdownLine[]; totalCents: number; emptyText: string;
  hrefFor?: (line: BreakdownLine) => string | null; activeKey?: string | null;
}) {
  return <section className={styles.breakdown} data-tone={tone} aria-label={title}>
    <header><div><h2>{title}</h2><p>{hint}</p></div><strong>{money(totalCents)}</strong></header>
    {lines.length ? <ol>{lines.map(line => {
      const href = hrefFor?.(line) ?? null;
      const active = activeKey === line.key && line.source === "statement";
      const body = <>
        <span className={styles.label}><b>{line.label}</b>{tone === "in" && line.source === "statement" ? <i>só no extrato</i> : null}</span>
        <span className={styles.count}>{line.count} {line.count === 1 ? "lançamento" : "lançamentos"}</span>
        <span className={styles.value}>{money(line.cents)}</span>
        <span className={styles.percent}>{percent(line.percent)}</span>
        <span className={styles.bar} aria-hidden="true"><i style={{ inlineSize: `${Math.max(line.percent, line.cents ? 1 : 0)}%` }}/></span>
      </>;
      return <li key={`${line.source}:${line.key}`} data-active={active}>
        {href ? <Link href={href} aria-current={active ? "true" : undefined} title={`Ver só ${line.label}`}>{body}</Link> : <div>{body}</div>}
      </li>;
    })}</ol> : <p className={styles.empty}>{emptyText}</p>}
  </section>;
}

import type { BreakdownLine } from "@/gestao/lib/finance/transaction-classification";
import styles from "./transaction-category-breakdown.module.css";

const money = (cents: number) => new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL" }).format(cents / 100);
const percent = (value: number) => `${new Intl.NumberFormat("pt-BR", { maximumFractionDigits: 1 }).format(value)}%`;

/** Linhas à vista; as menores ficam recolhidas. */
const VISIBLE = 6;

/** Quebra por categoria com barra proporcional (Relatório financeiro). */
export function TransactionCategoryBreakdown({ tone, title, hint, lines, totalCents, emptyText }: {
  tone: "in" | "out"; title: string; hint: string; lines: readonly BreakdownLine[]; totalCents: number; emptyText: string;
}) {
  const first = lines.length > VISIBLE + 1 ? lines.slice(0, VISIBLE) : lines, rest = lines.slice(first.length);
  const list = (items: readonly BreakdownLine[]) => <ol>{items.map(line => <li key={`${line.source}:${line.key}`}>
      <span className={styles.label}><b>{line.label}</b>{tone === "in" && line.source === "statement" ? <i>só no extrato</i> : null}<small>{line.count} {line.count === 1 ? "lançamento" : "lançamentos"}</small></span>
      <span className={styles.bar} aria-hidden="true"><i style={{ inlineSize: `${Math.max(line.percent, line.cents ? 1 : 0)}%` }}/></span>
      <span className={styles.percent}>{percent(line.percent)}</span>
      <span className={styles.value}>{money(line.cents)}</span>
    </li>)}</ol>;
  return <section className={styles.breakdown} data-tone={tone} aria-label={title}>
    <header><div><h2>{title}</h2><p>{hint}</p></div><strong>{money(totalCents)}</strong></header>
    {lines.length ? <>{list(first)}{rest.length ? <details><summary>Mais {rest.length} categorias<b>{money(rest.reduce((total, line) => total + line.cents, 0))}</b></summary>{list(rest)}</details> : null}</>
      : <p className={styles.empty}>{emptyText}</p>}
  </section>;
}

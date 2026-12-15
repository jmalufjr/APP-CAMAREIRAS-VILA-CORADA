"use client";

import type { BankSummary } from "@/gestao/lib/finance/bank-statements.server";
import { situationFilterLabel, type BankDirection, type BankSituationFilter } from "@/gestao/lib/finance/bank-entry-situation";
import { creditProgress, debitProgress, money, monthName, plural, progressHeadline, type ProgressBar } from "./bank-reconciliation-view";
import styles from "./bank-statement-board.module.css";

function Meter({ bar, label }: { bar: ProgressBar; label: string }) {
  return <div className={styles.meter} role="progressbar" aria-label={label} aria-valuemin={0} aria-valuemax={100}
    aria-valuenow={bar.percentByCount ?? 0} aria-valuetext={bar.percentByCount === null ? "Sem movimentos" : `${bar.resolvedCount} de ${bar.totalCount} resolvidas`}>
    {bar.segments.map(segment => <span key={segment.key} data-part={segment.key} style={{ inlineSize: `${segment.percent}%` }}/>)}
  </div>;
}

function Stat({ label, line, tone, active, onClick }: { label: string; line: { count: number; cents: number };
  tone: "todo" | "ok" | "info"; active: boolean; onClick: () => void }) {
  return <button type="button" className={styles.stat} data-tone={tone} data-done={tone === "todo" && line.count === 0}
    aria-pressed={active} onClick={onClick}>
    <span>{label}</span><b>{line.count}</b><small>{money(Math.abs(line.cents))}</small>
  </button>;
}

/** Topo da tela: quanto do extrato já está resolvido, com números que filtram a lista ao clicar. */
export function BankStatementProgress({ summary, loading, failed, direction, situation, month = "", onPick, onShowSystem, onRetry }: {
  summary: BankSummary | null; loading: boolean; failed: boolean;
  direction: BankDirection; situation: BankSituationFilter;
  /** Mês escolhido no topo (AAAA-MM). Vale para o extrato; as entradas do sistema sem extrato são sempre de todos os meses. */
  month?: string;
  onPick: (direction: BankDirection, situation: BankSituationFilter) => void; onShowSystem: () => void; onRetry: () => void;
}) {
  if (!summary) {
    return <section className={styles.progress} aria-label="Andamento da conciliação" aria-busy={loading}>
      {failed ? <p className={styles.inlineError} role="alert">Não foi possível calcular o andamento. <button type="button" onClick={onRetry}>Tentar de novo</button></p>
        : <p className={styles.progressLoading} role="status">Calculando o andamento…</p>}
    </section>;
  }
  const credits = creditProgress(summary.credits);
  const debits = debitProgress(summary.debits);
  const active = (dir: BankDirection, value: BankSituationFilter) => direction === dir && situation === value;
  return <section className={styles.progress} aria-label="Andamento da conciliação" aria-busy={loading}>
    <div className={styles.progressBlock} data-main="true">
      <header><span className={styles.eyebrow}>Entradas do banco</span>
        <strong>{progressHeadline(credits, { one: "entrada", many: "entradas" })}</strong>
        {credits.percentByCount !== null ? <small>{credits.resolvedCount} de {plural(credits.totalCount, "entrada", "entradas")} · {money(credits.resolvedCents)} de {money(credits.totalCents)}{credits.percentByCents !== null ? ` (${credits.percentByCents}% do valor)` : ""}</small> : null}
      </header>
      <Meter bar={credits} label="Entradas do banco resolvidas"/>
      <div className={styles.stats}>
        <Stat label={situationFilterLabel("credit", "open")} line={summary.credits.open} tone="todo" active={active("credit", "open")} onClick={() => onPick("credit", "open")}/>
        <Stat label="Conciliadas" line={summary.credits.matched} tone="ok" active={active("credit", "matched")} onClick={() => onPick("credit", "matched")}/>
        <Stat label={situationFilterLabel("credit", "classified")} line={summary.credits.classified} tone="info" active={active("credit", "classified")} onClick={() => onPick("credit", "classified")}/>
      </div>
    </div>
    <div className={styles.progressBlock}>
      <header><span className={styles.eyebrow}>Saídas do banco</span>
        <strong>{progressHeadline(debits, { one: "saída", many: "saídas" })}</strong>
        {debits.percentByCount !== null ? <small>{debits.resolvedCount} de {plural(debits.totalCount, "saída classificada", "saídas classificadas")}</small> : null}
      </header>
      <Meter bar={debits} label="Saídas do banco classificadas"/>
      <div className={styles.stats}>
        <Stat label="Em aberto" line={summary.debits.open} tone="todo" active={active("debit", "open")} onClick={() => onPick("debit", "open")}/>
        <Stat label="Classificadas" line={summary.debits.classified} tone="info" active={active("debit", "classified")} onClick={() => onPick("debit", "classified")}/>
      </div>
    </div>
    <div className={styles.progressBlock}>
      <header><span className={styles.eyebrow}>No sistema</span>
        <strong>{plural(summary.receiptsWithoutBank.count, "entrada sem extrato", "entradas sem extrato")}</strong>
        <small>{money(summary.receiptsWithoutBank.cents)} registrados no sistema que ainda não foram ligados a uma entrada do banco.
          {month ? ` Este número é de todos os meses, não só de ${monthName(month)}: o dinheiro pode cair no banco em outro mês.` : ""}</small>
      </header>
      {summary.cashReceipts.count ? <p className={styles.cashNote}>Mais {plural(summary.cashReceipts.count, "entrada", "entradas")} em dinheiro ({money(summary.cashReceipts.cents)}): dinheiro não passa pelo banco e não precisa de extrato.</p> : null}
      <button type="button" className={styles.linkButton} onClick={onShowSystem}>Ver entradas sem extrato</button>
    </div>
  </section>;
}

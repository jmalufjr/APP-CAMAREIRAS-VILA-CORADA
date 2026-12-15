"use client";

import { money, type ProgressBar } from "./bank-reconciliation-view";
import styles from "./bank-statement-board.module.css";

export type StatusTab<T extends string> = {
  value: T; label: string; count: number | null;
  /** Soma em centavos (com ou sem sinal). null = não mostrar valor (durante a busca do banco só há a quantidade). */
  cents: number | null; tone: "todo" | "ok" | "info";
};

/**
 * Situação de um lado da conciliação: cada botão diz quanto há (quantidade e valor) e filtra a lista logo abaixo.
 * É o único lugar com estes números, para banco e sistema nunca se misturarem.
 */
export function StatusTabs<T extends string>({ label, tabs, active, loading, onPick }: {
  label: string; tabs: readonly StatusTab<T>[]; active: T; loading: boolean; onPick: (value: T) => void;
}) {
  return <div className={styles.statusTabs} role="group" aria-label={label} aria-busy={loading}>
    {tabs.map(tab => <button key={tab.value} type="button" className={styles.stat} data-tone={tab.tone} data-done={tab.tone === "todo" && tab.count === 0}
      aria-pressed={active === tab.value} onClick={() => onPick(tab.value)}>
      <span>{tab.label}</span><b>{tab.count ?? "…"}</b><small>{tab.cents === null ? "\u00a0" : money(Math.abs(tab.cents))}</small>
    </button>)}
  </div>;
}

export function Meter({ bar, label }: { bar: ProgressBar; label: string }) {
  return <div className={styles.meter} role="progressbar" aria-label={label} aria-valuemin={0} aria-valuemax={100}
    aria-valuenow={bar.percentByCount ?? 0} aria-valuetext={bar.percentByCount === null ? "Sem movimentos" : `${bar.resolvedCount} de ${bar.totalCount} resolvidas`}>
    {bar.segments.map(segment => <span key={segment.key} data-part={segment.key} style={{ inlineSize: `${segment.percent}%` }}/>)}
  </div>;
}

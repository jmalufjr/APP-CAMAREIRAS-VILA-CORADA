"use client";

import { useLayoutEffect, useRef } from "react";
import type { BankEntry, ReceiptCandidate } from "@/gestao/lib/finance/bank-statements.server";
import { money, plural, shortDate, signedMoney, type PairLink, type ReconciliationPane, type SelectionPlan } from "./bank-reconciliation-view";
import styles from "./bank-statement-board.module.css";

const entryName = (entry: BankEntry) => entry.payerName ?? entry.description;
const receiptName = (receipt: ReceiptCandidate) => receipt.guestName ?? receipt.batch?.title ?? receipt.description;

/** Estado do desenho: procurando, ligado, com diferença, sem par ou esperando a escolha. */
type PairState = "seeking" | "linked" | "warn" | "blocked" | "choices" | "waiting";
function pairState(plan: SelectionPlan, link: PairLink | null): PairState {
  if (plan.kind === "exact") return "linked";
  if (plan.kind === "within_limit") return "warn";
  if (plan.kind === "over_limit") return "blocked";
  if (link && link.outcome === null) return "seeking";
  return link?.outcome === "choices" ? "choices" : "waiting";
}

function Side({ label, empty, total, items }: { label: string; empty: string; total: number; items: { name: string; detail: string }[] }) {
  return <div className={styles.pairSide} data-filled={items.length > 0}>
    <small>{label}</small>
    {items.length ? <><b>{money(total)}</b><span>{items.length === 1 ? items[0].name : plural(items.length, "entrada", "entradas")}</span>
      {items.length === 1 ? <i>{items[0].detail}</i> : null}</> : <em>{empty}</em>}
  </div>;
}

/** O par na barra de baixo: banco de um lado, sistema do outro, e o elo no meio. No celular mostra os dois lados de uma vez. */
export function PairSummary({ plan, link, entries, receipts }: {
  plan: SelectionPlan; link: PairLink | null; entries: readonly BankEntry[]; receipts: readonly ReceiptCandidate[];
}) {
  const state = pairState(plan, link);
  const empty = state === "seeking" ? "Procurando o par…" : state === "choices" ? "Escolha o par" : "Falta o par";
  return <div className={styles.pair} data-state={state}>
    <Side label="Banco" empty={empty} total={plan.bank.cents} items={entries.map(entry => ({ name: entryName(entry), detail: shortDate(entry.postedOn) }))}/>
    <div className={styles.pairJoint}>
      <span className={styles.pairKnot} aria-hidden="true"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round">
        {state === "linked" ? <path className={styles.pairCheck} d="m5 12.5 4.5 4.5L19 7.5"/> : state === "warn" || state === "blocked" ? <path d="M12 6v7M12 17.5v.1"/>
          : <path d="M10 14a4 4 0 0 0 6 .4l2.6-2.6a4 4 0 0 0-5.7-5.7l-1 1M14 10a4 4 0 0 0-6-.4l-2.6 2.6a4 4 0 0 0 5.7 5.7l1-1"/>}</svg></span>
      {plan.difference && plan.difference.differenceCents !== 0 ? <span className={styles.pairGap}><span className={styles.srOnly}>Diferença </span>{signedMoney(plan.difference.differenceCents)}</span> : null}
    </div>
    <Side label="Sistema" empty={empty} total={plan.system.cents} items={receipts.map(receipt => ({ name: receiptName(receipt), detail: `${shortDate(receipt.date)} · ${receipt.code}` }))}/>
    {plan.refunds.count ? <p className={styles.pairRefund}>Devolvido <b>{signedMoney(-plan.refunds.cents)}</b> ({plan.refunds.count})</p> : null}
  </div>;
}

export type PairOption = { id: string; name: string; detail: string; amountCents: number };
export const entryOption = (entry: BankEntry): PairOption => ({ id: entry.id, name: entryName(entry), detail: shortDate(entry.postedOn), amountCents: entry.amountCents });
export const receiptOption = (receipt: ReceiptCandidate): PairOption => ({ id: receipt.id, name: receiptName(receipt),
  detail: `${shortDate(receipt.date)} · ${receipt.code}${receipt.reservations[0] ? ` · ${receipt.reservations[0].reference}` : ""}`, amountCents: receipt.amountCents });

export type PairFinder = {
  /** Lado que falta marcar. */
  side: ReconciliationPane; query: string; onQuery: (value: string) => void; options: readonly PairOption[];
  loading: boolean; failed: boolean;
};
/** O par não veio sozinho: os possíveis e a busca ficam aqui mesmo, sem sair da lista nem trocar de lado no celular. */
export function PairSearch({ finder, targetCents, busy, onChoose }: { finder: PairFinder; targetCents: number; busy: boolean; onChoose: (id: string) => void }) {
  const searching = finder.query.trim().length > 0;
  const label = finder.side === "system" ? "Procurar o par no sistema por hóspede, reserva ou valor" : "Procurar o par no banco por nome ou valor";
  return <div className={styles.finder}>
    <label className={styles.search}><span className={styles.srOnly}>{label}</span>
      <input type="search" value={finder.query} maxLength={80} placeholder={finder.side === "system" ? "Hóspede, reserva ou valor" : "Nome ou valor no banco"} onChange={event => finder.onQuery(event.target.value)}/></label>
    {finder.options.length ? <div className={styles.pairChoices} role="group" aria-label="Possíveis pares" data-refreshing={finder.loading}>
      {finder.options.map(option => {
        const gap = option.amountCents - targetCents;
        return <button key={option.id} type="button" disabled={busy} onClick={() => onChoose(option.id)}>
          <span><b>{option.name}</b><small>{option.detail}</small></span>
          <span data-same={gap === 0}><b>{money(option.amountCents)}</b><small>{gap === 0 ? "mesmo valor" : `${signedMoney(gap)}`}</small></span></button>;
      })}
    </div> : searching ? <p className={styles.finderNote} role="status">{finder.failed ? "Não foi possível procurar agora." : finder.loading ? "Procurando…" : "Nada encontrado entre as pendentes. Confira o nome ou o valor."}</p> : null}
  </div>;
}

type OverviewLine = { count: number; cents: number } | null;
/** Topo da página: quanto falta de cada lado e o quanto do extrato já está resolvido. Conta sem extrato só tem o lado do sistema. */
export function Overview({ bank, system, percent, statement = true }: { bank: OverviewLine; system: OverviewLine; percent: number | null; statement?: boolean }) {
  const side = (label: string, line: OverviewLine) => <div><small>{label}</small><b>{line?.count ?? "…"}</b><span>{line ? money(line.cents) : "\u00a0"}</span></div>;
  return <div className={styles.overview} role="group" aria-label="Entradas a conciliar">
    {statement ? side("Faltam no banco", bank) : null}
    {side("Faltam no sistema", system)}
    {statement ? <div role="img" aria-label={percent === null ? "Sem movimentos" : `${percent}% das entradas do banco resolvidas`}>
      <small aria-hidden="true">Extrato resolvido</small><b aria-hidden="true">{percent ?? "–"}%</b>
      <i aria-hidden="true"><i style={{ inlineSize: `${percent ?? 0}%` }}/></i></div> : null}
  </div>;
}

const RADIUS = 3;
/** Sai de uma linha, desce (ou sobe) pelo vão entre as colunas e entra na outra, com os cantos arredondados. */
export function cablePath(x1: number, y1: number, x2: number, y2: number): string {
  const middle = (x1 + x2) / 2, down = y2 >= y1 ? 1 : -1;
  const radius = Math.min(RADIUS, Math.abs(y2 - y1) / 2, (x2 - x1) / 2);
  return `M${x1} ${y1}H${middle - radius}Q${middle} ${y1} ${middle} ${y1 + down * radius}V${y2 - down * radius}Q${middle} ${y2} ${middle + radius} ${y2}H${x2}`;
}
/**
 * Cabo entre as linhas marcadas das duas colunas (só em tela larga, onde as duas aparecem). Fica dentro da grade das
 * colunas e acompanha a rolagem. O traçado é escrito direto no SVG: rolar não refaz a tela.
 */
export function PairCable({ state }: { state: "linked" | "warn" }) {
  const svg = useRef<SVGSVGElement>(null);
  const path = useRef<SVGPathElement>(null);
  const knot = useRef<SVGGElement>(null);
  // Sem lista de dependências: cada mudança da tela (linha que chega, filtro, aviso) pode mover as linhas.
  useLayoutEffect(() => {
    const root = svg.current?.parentElement;
    if (!root) return;
    let frame = 0;
    const draw = () => {
      frame = 0;
      const base = root.getBoundingClientRect();
      const ends = (side: "bank" | "system") => {
        const scroller = root.querySelector<HTMLElement>(`[data-side=${side}] [data-scroller]`);
        const list = scroller?.getBoundingClientRect();
        if (!scroller || !list?.height) return [];
        return [...scroller.querySelectorAll<HTMLElement>("li[data-picked=true]")].map(row => {
          // offset*: a posição final da linha, sem contar o movimento de chegada dela.
          const top = list.top + row.offsetTop - scroller.scrollTop + Math.min(34, row.offsetHeight / 2);
          // Linha fora da parte visível: o cabo para na borda da lista.
          const y = Math.max(list.top + 14, Math.min(list.bottom - 14, top));
          return { x: list.left + row.offsetLeft + (side === "bank" ? row.offsetWidth : 0) - base.left, y: y - base.top };
        });
      };
      const bank = ends("bank"), system = ends("system");
      const lines = bank.flatMap(from => system.map(to => ({ from, to })));
      path.current?.setAttribute("d", lines.map(({ from, to }) => cablePath(from.x, from.y, to.x, to.y)).join(""));
      const first = lines[0];
      knot.current?.setAttribute("transform", first ? `translate(${(first.from.x + first.to.x) / 2} ${(first.from.y + first.to.y) / 2})` : "translate(-99 -99)");
    };
    const schedule = () => { frame ||= window.requestAnimationFrame(draw); };
    draw();
    const observer = new ResizeObserver(schedule);
    observer.observe(root);
    root.addEventListener("scroll", schedule, { capture: true, passive: true });
    return () => { observer.disconnect(); root.removeEventListener("scroll", schedule, { capture: true }); if (frame) window.cancelAnimationFrame(frame); };
  });
  return <svg ref={svg} className={styles.cable} data-state={state} aria-hidden="true">
    <path ref={path} pathLength={1}/>
    <g ref={knot}><g className={styles.cableKnot}><rect x="-10" y="-10" width="20" height="20" rx="3"/>{state === "linked" ? <path d="m-4.5.5 3 3 6-6.5"/> : <path d="M0-5v5.5M0 4.6v.1"/>}</g></g>
  </svg>;
}

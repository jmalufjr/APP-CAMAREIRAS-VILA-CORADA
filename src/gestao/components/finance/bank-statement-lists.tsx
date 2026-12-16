"use client";

import Link from "next/link";
import { useEffect, useRef, type ReactNode } from "react";
import type { BankEntry, ReceiptCandidate } from "@/gestao/lib/finance/bank-statements.server";
import { RECEIPT_BANK_LABELS, bankDirection, reservationCodes, situationLabel } from "@/gestao/lib/finance/bank-entry-situation";
import { financialReceiptMethods } from "@/gestao/lib/finance/financial-receipts";
import { gestaoPath } from "@/gestao/lib/base-path";
import { monthName, money, plural, shortDate, signedMoney, type PickState } from "./bank-reconciliation-view";
import styles from "./bank-statement-board.module.css";

/** Abre em outra aba: o que está marcado, a busca e a página da Conciliação continuam como estavam. */
function OpenLink({ href, label, children }: { href: string; label: string; children: ReactNode }) {
  return <Link className={styles.openLink} href={gestaoPath(href)} target="_blank" rel="noopener" prefetch={false} aria-label={`${label} (abre em outra aba)`}>
    {children}<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" aria-hidden="true"><path d="M9 5h10v10M19 5 6 18"/></svg></Link>;
}
const receiptHref = (id: string) => `/financeiro/transacoes?receiptId=${encodeURIComponent(id)}`;
const entryHref = (id: string) => `/financeiro/transacoes?entryId=${encodeURIComponent(id)}`;
const ReservationLink = ({ reference }: { reference: string }) =>
  <OpenLink href={`/reservas/${encodeURIComponent(reference)}`} label={`Reserva ${reference}, abrir`}>Reserva {reference}</OpenLink>;

/** Dia em destaque, mês e ano embaixo. A data inteira fica para o leitor de tela e ao passar o mouse. */
function RowDate({ value }: { value: string }) {
  const month = monthName(value.slice(0, 7));
  return <time className={styles.rowDate} dateTime={value} title={shortDate(value)}><span className={styles.srOnly}>{shortDate(value)}</span>
    <b aria-hidden="true">{value.slice(8, 10)}</b><small aria-hidden="true">{month.slice(0, 3)} {value.slice(2, 4)}</small></time>;
}
/** Carregando, erro ou vazio de uma lista. Devolve null quando há linhas para mostrar. */
export function ListStatus({ loading, failed, empty, loadingText, emptyContent, onRetry }: {
  loading: boolean; failed: boolean; empty: boolean; loadingText: string; emptyContent: ReactNode; onRetry: () => void;
}) {
  if (failed) return <div className={styles.empty} role="alert">Não foi possível consultar. <button type="button" className={styles.linkButton} onClick={onRetry}>Tentar de novo</button></div>;
  if (loading && empty) return <div className={styles.loadingRows} role="status"><span className={styles.srOnly}>{loadingText}</span><i/><i/><i/><i/></div>;
  if (empty) return <div className={styles.empty}>{emptyContent}</div>;
  return null;
}

/**
 * Lista de altura fixa que rola por dentro. Perto do fim, busca sozinha o que falta; o rodapé diz quanto já apareceu.
 * Quem usa passa `key` com a consulta: trocar de filtro começa do topo.
 */
export function ScrollList({ label, shown, count, noun, hasMore, loadingMore, moreFailed, onMore, topKey = null, children }: {
  label: string; shown: number; count: number; noun: { one: string; many: string };
  hasMore: boolean; loadingMore: boolean; moreFailed: boolean; onMore: () => void;
  /** Linha trazida para o topo: quando muda, a lista rola até ela. */
  topKey?: string | null; children: ReactNode;
}) {
  const scroller = useRef<HTMLDivElement>(null);
  const end = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const target = end.current;
    if (!target || !hasMore || loadingMore || moreFailed) return;
    const observer = new IntersectionObserver(items => { if (items.some(item => item.isIntersecting)) onMore(); },
      { root: scroller.current, rootMargin: "0px 0px 600px 0px" });
    observer.observe(target);
    return () => observer.disconnect();
  }, [hasMore, loadingMore, moreFailed, onMore, shown]);
  useEffect(() => {
    if (topKey) scroller.current?.scrollTo({ top: 0, behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" });
  }, [topKey]);
  return <>
    <div ref={scroller} data-scroller className={styles.scroller} role="group" aria-label={label} tabIndex={0}>
      {children}
      {hasMore ? <div ref={end} className={styles.scrollEnd}>{moreFailed
        ? <span role="alert">Não foi possível carregar o restante. <button type="button" className={styles.linkButton} onClick={onMore}>Tentar de novo</button></span>
        : "Carregando mais…"}</div> : null}
    </div>
    <p className={styles.paneFooter}>{count === 0 ? "\u00a0" : shown < count ? `${shown} de ${plural(count, noun.one, noun.many)} · role para ver mais` : plural(count, noun.one, noun.many)}</p>
  </>;
}

/** seeking = procurando o par desta linha; pulled = esta linha veio sozinha, como par da outra; linked = par fechado. */
export type RowFlow = "seeking" | "pulled" | "linked";

/** Linha do extrato do banco. Conciliada não tem caixa de marcar: mostra as entradas ligadas e o Desfazer. */
export function BankEntryRow({ entry, pick, selectable, readOnly, busy, describedBy, flow, onToggle, onUndo, onReclassify, onUnclassify }: {
  entry: BankEntry; pick: PickState; selectable: boolean; readOnly: boolean; busy: boolean; describedBy?: string; flow?: RowFlow;
  onToggle: () => void; onUndo: () => void; onReclassify: () => void; onUnclassify: () => void;
}) {
  const credit = entry.amountCents > 0;
  const categorized = entry.situation !== "matched" && entry.categoryCode !== null;
  const title = entry.payerName ?? entry.description;
  const body = <>
    <RowDate value={entry.postedOn}/>
    <span className={styles.rowBody}>
      <strong className={entry.payerName ? styles.payer : undefined}>{title}</strong>
      {entry.payerName ? <small>{entry.description}</small> : null}
      <span className={styles.tags}>
        {entry.situation !== "classified" ? <span className={styles.tag} data-tone={entry.situation}>{situationLabel(bankDirection(entry.amountCents), entry.situation)}</span> : null}
        {categorized ? <span className={styles.tag} data-tone="classified">{entry.categoryLabel ?? "Classificada"}</span> : null}
        {entry.documentNumber ? <small>Doc. {entry.documentNumber}</small> : null}
      </span>
      {categorized && (entry.reservationReference || entry.categoryNote) ? <small>
        {entry.reservationReference ? `Reserva ${entry.reservationReference}` : ""}{entry.reservationReference && entry.categoryNote ? " · " : ""}{entry.categoryNote ?? ""}</small> : null}
      {entry.refundOf ? <small>Descontada da entrada de {money(entry.refundOf.amountCents)} em {shortDate(entry.refundOf.postedOn)}</small> : null}
    </span>
    <b className={styles.amount} data-sign={credit ? "credit" : "debit"}>{signedMoney(entry.amountCents)}</b>
  </>;
  const matched = entry.situation === "matched";
  return <li className={styles.row} data-picked={pick.picked} data-situation={entry.situation} data-flow={pick.picked ? flow : undefined}>
    {selectable && !matched ? <label className={styles.rowMain} data-blocked={!pick.allowed}>
      <input type="checkbox" checked={pick.picked} disabled={!pick.allowed || busy} onChange={onToggle}
        aria-describedby={!pick.allowed ? describedBy : undefined} title={pick.reason ?? undefined}/>
      {body}
    </label> : <div className={styles.rowMain} data-static="true"><span className={styles.rowMark} data-done={matched} aria-hidden="true">{matched ? "✓" : ""}</span>{body}</div>}
    {matched ? <div className={styles.rowFoot}>
      <OpenLink href={entryHref(entry.id)} label={`Abrir transação ${title}, ${signedMoney(entry.amountCents)}`}>Abrir transação</OpenLink>
      <span>Ligada a {entry.receipts.length ? entry.receipts.map((receipt, index) => <span key={receipt.id} title={money(receipt.amountCents)}>{index ? ", " : ""}
        <OpenLink href={receiptHref(receipt.id)} label={`${receipt.code}, abrir transação`}>{receipt.code}</OpenLink></span>) : "entrada do sistema"}
        {entry.groupSize > 1 ? ` · junto com ${entry.groupSize === 2 ? "outra entrada do banco" : `outras ${entry.groupSize - 1} entradas do banco`}` : ""}
        {entry.refunds.length ? <em> · já descontada a devolução de {entry.refunds.map((refund, index) => <span key={refund.id}>{index ? ", " : ""}<OpenLink href={entryHref(refund.id)}
          label={`Devolução de ${money(Math.abs(refund.amountCents))}, abrir transação`}>{money(Math.abs(refund.amountCents))} em {shortDate(refund.postedOn)}</OpenLink></span>)}</em> : null}
        {entry.differenceCents !== 0 ? <em> · diferença aceita de {signedMoney(entry.differenceCents)}</em> : null}</span>
      {!readOnly ? <button type="button" className={styles.rowAction} disabled={busy} onClick={onUndo}>Desfazer</button> : null}
    </div> : null}
    {!matched ? <div className={styles.rowFoot} data-align="end">
      <OpenLink href={entryHref(entry.id)} label={`Abrir transação ${title}, ${signedMoney(entry.amountCents)}`}>Abrir transação</OpenLink>
      {reservationCodes(entry.reservationReference).map(code => <ReservationLink key={code} reference={code}/>)}
      {categorized && !readOnly && !entry.refundOf ? <>
        <button type="button" className={styles.rowAction} disabled={busy} onClick={onReclassify}>Mudar</button>
        <button type="button" className={styles.rowAction} disabled={busy} onClick={onUnclassify}>Tirar classificação</button>
      </> : null}
    </div> : null}
  </li>;
}

const methodLabel = (method: string) => (financialReceiptMethods as Record<string, string>)[method] ?? "Outro";
function proximityText(candidate: ReceiptCandidate): string | null {
  if (candidate.amountDeltaCents === null || candidate.dayDistance === null) return null;
  const value = candidate.amountDeltaCents === 0 ? "Mesmo valor" : `${money(candidate.amountDeltaCents)} de diferença`;
  const days = candidate.dayDistance === 0 ? "mesmo dia" : Number.isFinite(candidate.dayDistance) ? `${plural(candidate.dayDistance, "dia", "dias")} de distância` : null;
  return days ? `${value} · ${days}` : value;
}
function reservationText(candidate: ReceiptCandidate): string | null {
  if (candidate.batch) return `Repasse · ${candidate.batch.title}${candidate.reservationCount ? ` · ${plural(candidate.reservationCount, "reserva", "reservas")}` : ""}`;
  if (!candidate.reservations.length) return null;
  const shown = candidate.reservations.slice(0, 2).map(reservation => reservation.reference).join(", ");
  const rest = candidate.reservationCount - Math.min(2, candidate.reservations.length);
  const guest = candidate.guestName ? `${candidate.guestName} · ` : "";
  return `${guest}${candidate.reservationCount === 1 ? "Reserva" : "Reservas"} ${shown}${rest > 0 ? ` e mais ${rest}` : ""}`;
}

/** Linha de entrada do sistema (recebimento) . Recebida em dinheiro já está resolvida: nunca tem caixa de marcar. */
export function ReceiptRow({ candidate, pick, readOnly, busy, describedBy, flow, onToggle }: {
  candidate: ReceiptCandidate; pick: PickState; readOnly: boolean; busy: boolean; describedBy?: string; flow?: RowFlow; onToggle: () => void;
}) {
  const near = proximityText(candidate);
  const reservation = reservationText(candidate);
  const body = <>
    <RowDate value={candidate.date}/>
    <span className={styles.rowBody}>
      <strong>{candidate.code}{candidate.suggestion ? <span className={styles.suggestion}>Sugestão</span> : null}</strong>
      {reservation ? <small className={styles.guest}>{reservation}</small> : null}
      <small>{methodLabel(candidate.method)}{candidate.description ? ` · ${candidate.description}` : ""}</small>
      {near || candidate.bankState !== "without" ? <span className={styles.tags}>
        {candidate.bankState !== "without" ? <span className={styles.tag} data-tone={"matched"}>{RECEIPT_BANK_LABELS[candidate.bankState]}</span> : null}
        {near ? <small data-near={candidate.amountDeltaCents === 0}>{near}</small> : null}
      </span> : null}
    </span>
    <b className={styles.amount}>{money(candidate.amountCents)}</b>
  </>;
  return <li className={styles.row} data-picked={pick.picked} data-suggestion={candidate.suggestion} data-flow={pick.picked ? flow : undefined}>
    {readOnly || candidate.bankState === "cash" ? <div className={styles.rowMain} data-static="true"><span className={styles.rowMark} aria-hidden="true"/>{body}</div>
      : <label className={styles.rowMain} data-blocked={!pick.allowed}>
        <input type="checkbox" checked={pick.picked} disabled={!pick.allowed || busy} onChange={onToggle}
          aria-describedby={!pick.allowed ? describedBy : undefined} title={pick.reason ?? undefined}/>
        {body}
      </label>}
    <div className={styles.rowFoot} data-align="end">
      <OpenLink href={receiptHref(candidate.id)} label={`Abrir transação ${candidate.code}`}>Abrir transação</OpenLink>
      {candidate.reservations.slice(0, 2).map(item => <ReservationLink key={item.reference} reference={item.reference}/>)}
    </div>
  </li>;
}

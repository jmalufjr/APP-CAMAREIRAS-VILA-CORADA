import Link from "next/link";
import { Fragment, type ReactNode } from "react";
import { reservationCodes } from "@/gestao/lib/finance/bank-entry-situation";
import type { StatementMovement } from "@/gestao/lib/finance/transactions-overview.server";
import { gestaoPath } from "@/gestao/lib/base-path";
import { amountSearch, reconciliationHref } from "./bank-reconciliation-view";
import styles from "./financial-transaction-statement.module.css";

const money = (cents: number) => new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL" }).format(cents / 100);
const date = (value: string) => new Intl.DateTimeFormat("pt-BR", { timeZone: "UTC" }).format(new Date(`${value}T12:00:00Z`));
const longDate = (value: string) => new Intl.DateTimeFormat("pt-BR", { dateStyle: "full", timeZone: "UTC" }).format(new Date(`${value}T12:00:00Z`));
const plural = (count: number, one: string, many: string) => `${count} ${count === 1 ? one : many}`;

export type MovementPager = { page: number; pages: number; previousHref: string | null; nextHref: string | null };

/**
 * Movimentos do extrato do banco na tela de Transações, só para ver: saídas (direction "out") ou entradas do banco
 * classificadas sem entrada do sistema (direction "in", "Só no extrato"). Quem resolve pendência é a Conciliação: cada
 * link abre lá já na conta, no sentido e no mês do movimento, com o valor dele na busca.
 */
export function StatementMovementList({ direction, eyebrow, title, description, movements, count, emptyText, pager, pagerLabel }: {
  direction: "in" | "out"; eyebrow: string; title: string; description: string;
  movements: readonly StatementMovement[]; count: number; emptyText: ReactNode; pager: MovementPager; pagerLabel: string;
}) {
  const bankDirection = direction === "out" ? "debit" as const : "credit" as const;
  const movementHref = (movement: StatementMovement) => gestaoPath(reconciliationHref({ accountId: movement.accountId, direction: bankDirection,
    situation: movement.situation, month: movement.postedOn.slice(0, 7), search: amountSearch(movement.amountCents) }));
  const firstOpen = movements.find(movement => movement.situation === "open");
  const reconciliation = gestaoPath(reconciliationHref({ accountId: (firstOpen ?? movements[0])?.accountId, direction: bankDirection,
    situation: firstOpen ? "open" : movements[0]?.situation ?? "open" }));
  const days = new Map<string, StatementMovement[]>();
  for (const movement of movements) days.set(movement.postedOn, [...(days.get(movement.postedOn) ?? []), movement]);
  const hasOpen = Boolean(firstOpen);
  return <section className={`financialReceiptLedger ${styles.ledger}`} data-direction={direction}>
    <header><div><p>{eyebrow}</p><h2>{title}</h2><span>{description}</span></div>
      <Link className={styles.ledgerLink} href={reconciliation}>{hasOpen ? direction === "in" ? "Conciliar" : "Classificar na conciliação" : "Abrir a conciliação"}</Link></header>
    <div className={styles.statement}>
      <div className={styles.toolbar}><strong>{plural(count, "movimento", "movimentos")}<small>{count > movements.length ? ` · ${movements.length} nesta página` : ""}</small></strong></div>
      {movements.length ? <div className={styles.groups}>{[...days].map(([day, items]) => <section className={styles.day} key={day} aria-label={longDate(day)}>
        <h3>{longDate(day)}<span>{plural(items.length, "movimento", "movimentos")}</span></h3>
        <div className={styles.rows}>{items.map(movement => {
          const open = movement.situation === "open";
          const codes = reservationCodes(movement.reservationReference);
          const matched = movement.situation === "matched";
          const detail = [movement.payerName ? movement.description : null, movement.documentNumber ? `Doc. ${movement.documentNumber}` : null,
            movement.reservationReference && !codes.length ? `Reserva ${movement.reservationReference}` : null, movement.categoryNote].filter(Boolean).join(" · ");
          return <article className={styles.row} data-direction={direction} key={movement.id}>
            <div className={`${styles.rowMain} ${styles.movementMain}`}>
              <span className={styles.glyph} aria-label={direction === "out" ? "Saída" : "Entrada"}><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true">
                {direction === "out" ? <path d="M12 21V7m0 0-5 5m5-5 5 5M4 4h16"/> : <path d="M12 3v14m0 0-5-5m5 5 5-5M4 20h16"/>}</svg></span>
              <time dateTime={movement.postedOn}>{date(movement.postedOn)}</time>
              <div className={styles.identity}><strong>{movement.payerName ?? movement.description}</strong><span>{detail || (direction === "out" ? "Saída do banco" : "Entrada do banco")}{codes.map(code => <Fragment key={code}> · <Link href={gestaoPath(`/reservas/${encodeURIComponent(code)}`)}>Reserva {code}</Link></Fragment>)}
                {movement.receipts.map(receipt => <Fragment key={receipt.id}> · <Link href={gestaoPath(`/financeiro/transacoes?receiptId=${encodeURIComponent(receipt.id)}`)}>Ligada a {receipt.code}</Link></Fragment>)}{movement.refunds.map(refund => <Fragment key={refund.id}> · Descontada a devolução de {money(Math.abs(refund.amountCents))}</Fragment>)}{movement.refundOf ? ` · Descontada da entrada de ${money(movement.refundOf.amountCents)}` : ""}</span></div>
              <span className={styles.account}>{movement.accountName}<small>{movement.bankType ?? "Extrato do banco"}</small></span>
              <strong className={styles.amount}>{direction === "in" ? "+" : ""}{money(movement.amountCents)}</strong>
              <span className={styles.movementState}>
                {open && direction === "in" ? <><span className={styles.tag} data-tone="todo">Pendente</span>
                  {movement.categoryLabel ? <span className={styles.tag} title={movement.categoryLabel}>{movement.categoryLabel}</span> : null}
                  <Link href={movementHref(movement)} aria-label={`Conciliar a entrada de ${money(movement.amountCents)}`}>Conciliar</Link></>
                  : open ? <><span className={styles.tag} data-tone="todo">Pendente</span><Link href={movementHref(movement)} aria-label={`Classificar a saída de ${money(Math.abs(movement.amountCents))} na conciliação`}>Classificar</Link></>
                  : matched ? <><span className={styles.tag}>Conciliada</span><Link href={movementHref(movement)} aria-label={`Ver na conciliação a entrada de ${money(movement.amountCents)}`}>Ver na conciliação</Link></>
                  : <><span className={styles.tag} title={movement.categoryLabel ?? undefined}>{movement.categoryLabel ?? "Classificada"}</span>
                    {direction === "in" ? <span className={styles.tag} data-tone="statement">Só no extrato</span> : null}</>}
              </span>
            </div>
          </article>;
        })}</div>
      </section>)}</div> : <p className={styles.listEmpty}>{emptyText}</p>}
      {pager.pages > 1 ? <nav className={styles.listFoot} aria-label={pagerLabel}><span>Página {pager.page} de {pager.pages}</span>
        <div>{pager.previousHref ? <Link href={pager.previousHref}>Anterior</Link> : null}{pager.nextHref ? <Link href={pager.nextHref}>Próxima</Link> : null}</div></nav> : null}
    </div>
  </section>;
}

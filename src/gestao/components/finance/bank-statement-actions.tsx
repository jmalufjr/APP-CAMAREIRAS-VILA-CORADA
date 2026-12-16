"use client";

import { useId, useState, type FormEvent, type ReactNode } from "react";
import type { BankCategory, BankEntry, ReceiptCandidate, RefundCandidate } from "@/gestao/lib/finance/bank-statements.server";
import { CATEGORY_NOTE_MAX, isPendingCategory, type BankDirection } from "@/gestao/lib/finance/bank-entry-situation";
import { FinanceDialog } from "./finance-dialog";
import { PairSearch, PairSummary, type PairFinder } from "./bank-pair-link";
import { classifyDraftError, money, pairHint, plural, shortDate, signedMoney, type ClassifyDraft, type PairLink, type ReconciliationPane, type SelectionPlan } from "./bank-reconciliation-view";
import styles from "./bank-statement-board.module.css";

/**
 * Barra fixa no rodapé: soma dos dois lados, diferença e a ação possível agora.
 * Em tela estreita só um lado fica à vista: pane/onShowPane dão o botão que leva ao outro lado (escondido em tela larga).
 */
export function SelectionBar({ direction, plan, entries, receipts, refunds = [], busy, link = null, finder = null, onChoose, pane, onShowPane, onMatch, onDeduct, onClassify, onClear, onDropEntry, onDropReceipt, onDropRefund }: {
  direction: BankDirection; plan: SelectionPlan; entries: readonly BankEntry[]; receipts: readonly ReceiptCandidate[]; refunds?: readonly RefundCandidate[]; busy: boolean;
  link?: PairLink | null; finder?: PairFinder | null; onChoose?: (id: string) => void;
  pane?: ReconciliationPane; onShowPane?: (pane: ReconciliationPane) => void;
  onMatch: () => void; onDeduct?: () => void; onClassify: () => void; onClear: () => void;
  onDropEntry: (entry: BankEntry) => void; onDropReceipt: (receipt: ReceiptCandidate) => void; onDropRefund?: (refund: RefundCandidate) => void;
}) {
  const credit = direction === "credit";
  const ready = plan.canMatch || link?.outcome === null;
  return <section className={styles.selectionBar} aria-label="Seleção atual" data-state={plan.kind}>
    {credit ? <PairSummary plan={plan} link={link} entries={entries} receipts={receipts}/> : <div className={styles.totals}>
      <span><small>Saídas marcadas</small><b>{money(Math.abs(plan.bank.cents))}</b><i>({plan.bank.count})</i></span></div>}
    <p className={styles.barHint} role="status">{pairHint(link, plan.kind, plan.bank.cents || plan.system.cents) ?? plan.hint}</p>
    {finder && onChoose ? <PairSearch finder={finder} targetCents={plan.bank.cents || plan.system.cents} busy={busy} onChoose={onChoose}/> : null}
    <div className={styles.barActions}>
      {plan.canMatch && plan.matchLabel ? <button type="button" className={`${styles.primary} ${styles.confirm}`} disabled={busy} onClick={onMatch}>{busy ? "Gravando…" : plan.matchLabel}</button> : null}
      {plan.canDeduct && onDeduct ? <button type="button" className={styles.secondary} disabled={busy} onClick={onDeduct}>Descontar devolução</button> : null}
      {plan.canClassify ? <button type="button" className={credit ? styles.secondary : styles.primary} disabled={busy} onClick={onClassify}>
        Classificar {credit ? plural(plan.bank.count, "entrada do banco", "entradas do banco") : plural(plan.bank.count, "saída", "saídas")}</button> : null}
      {credit && pane && onShowPane && !ready ? <button type="button" className={`${styles.secondary} ${styles.paneJump}`} disabled={busy}
        onClick={() => onShowPane(pane === "bank" ? "system" : "bank")}>{pane === "bank" ? "Ver entradas do sistema" : "Voltar ao banco"}</button> : null}
      <button type="button" className={styles.ghost} disabled={busy} onClick={onClear}>Limpar seleção</button>
    </div>
    {credit && entries.length + receipts.length + refunds.length < 3 ? null : <details className={styles.barList}>
      <summary>Ver o que está marcado</summary>
      <ul>
        {entries.map(entry => <li key={entry.id}><span><b>Banco</b> {shortDate(entry.postedOn)} · {entry.payerName ?? entry.description}</span>
          <span>{signedMoney(entry.amountCents)}<button type="button" disabled={busy} onClick={() => onDropEntry(entry)} aria-label={`Desmarcar movimento do banco de ${money(Math.abs(entry.amountCents))}`}>Tirar</button></span></li>)}
        {refunds.map(refund => <li key={refund.id}><span><b>Devolvido</b> {shortDate(refund.postedOn)} · {refund.payerName ?? refund.description}</span>
          <span>{signedMoney(refund.amountCents)}<button type="button" disabled={busy} onClick={() => onDropRefund?.(refund)} aria-label={`Não descontar a devolução de ${money(Math.abs(refund.amountCents))}`}>Tirar</button></span></li>)}
        {receipts.map(receipt => <li key={receipt.id}><span><b>Sistema</b> {shortDate(receipt.date)} · {receipt.code}</span>
          <span>{money(receipt.amountCents)}<button type="button" disabled={busy} onClick={() => onDropReceipt(receipt)} aria-label={`Desmarcar entrada ${receipt.code}`}>Tirar</button></span></li>)}
      </ul>
    </details>}
  </section>;
}

/** Categoria + reserva (opcional) + observação (opcional) para um ou vários movimentos. */
export function ClassifyDialog({ direction, entries, categories, categoriesFailed, categoriesLoading = false, busy, error, onSubmit, onClose }: {
  direction: BankDirection; entries: readonly BankEntry[]; categories: readonly BankCategory[]; categoriesFailed: boolean;
  /** A lista de categorias ainda não chegou: não é o mesmo que "nenhuma cadastrada". */
  categoriesLoading?: boolean;
  busy: boolean; error: string; onSubmit: (draft: ClassifyDraft) => void; onClose: () => void;
}) {
  const single = entries.length === 1 ? entries[0] : null;
  // null = ainda não escolheu: vale a categoria atual do movimento, mesmo que a lista chegue depois de o diálogo abrir.
  const [pickedCategory, setPickedCategory] = useState<string | null>(null);
  const [fields, setFields] = useState({ note: single?.categoryNote ?? "", reservationReference: single?.reservationReference ?? "" });
  const currentCategory = single?.categoryCode && categories.some(category => category.code === single.categoryCode) ? single.categoryCode : "";
  const draft: ClassifyDraft = { categoryCode: pickedCategory ?? currentCategory, ...fields };
  const [touched, setTouched] = useState(false);
  const id = useId();
  const problem = classifyDraftError(draft);
  const total = entries.reduce((sum, entry) => sum + entry.amountCents, 0);
  const noun = direction === "credit" ? plural(entries.length, "entrada do banco", "entradas do banco") : plural(entries.length, "saída", "saídas");
  const option = (category: BankCategory) => <option key={category.code} value={category.code}>{category.label}</option>;
  function submit(event: FormEvent) {
    event.preventDefault(); setTouched(true);
    if (!problem) onSubmit(draft);
  }
  return <FinanceDialog title={direction === "credit" ? "Classificar entrada do banco" : "Classificar saída"} busy={busy} onClose={onClose} compact>
    <form className={styles.dialogForm} onSubmit={submit} noValidate>
      <p className={styles.dialogLead}><b>{noun}</b> · {money(Math.abs(total))}
        {single ? <span>{shortDate(single.postedOn)} · {single.payerName ?? single.description}</span> : null}</p>
      {direction === "credit" ? <p className={styles.helper}>Use quando o dinheiro que entrou não é recebimento de hóspede (rendimento, devolução, transferência entre contas). Se é de hóspede e falta a entrada no sistema, a classificação só anota o que é: o movimento continua em Pendentes.</p> : null}
      <fieldset disabled={busy}>
        <label htmlFor={`${id}-category`}>Categoria</label>
        {categories.length ? <select id={`${id}-category`} autoFocus required value={draft.categoryCode}
          onChange={event => setPickedCategory(event.target.value)}>
          <option value="">Escolha…</option>
          {direction === "debit" ? categories.map(option) : <>
            <optgroup label="Não precisa conciliar (sai da lista)">{categories.filter(category => !isPendingCategory(category.code)).map(option)}</optgroup>
            <optgroup label="Continua em Pendentes">{categories.filter(category => isPendingCategory(category.code)).map(option)}</optgroup></>}
        </select> : categoriesLoading && !categoriesFailed ? <p className={styles.helper} role="status">Carregando categorias…</p>
          : <p className={styles.inlineError} role="alert">{categoriesFailed ? "Não foi possível carregar as categorias. Feche e tente de novo." : "Nenhuma categoria cadastrada para este tipo de movimento."}</p>}
        <label htmlFor={`${id}-reservation`}>Reserva <small>opcional</small></label>
        <input id={`${id}-reservation`} type="text" maxLength={80} value={draft.reservationReference} placeholder="Código da reserva"
          aria-describedby={`${id}-reservation-help`} onChange={event => setFields({ ...fields, reservationReference: event.target.value })}/>
        <small id={`${id}-reservation-help`}>Se este movimento tem a ver com uma reserva, anote o código dela.</small>
        <label htmlFor={`${id}-note`}>Observação <small>opcional</small></label>
        <textarea id={`${id}-note`} rows={2} maxLength={CATEGORY_NOTE_MAX} value={draft.note}
          onChange={event => setFields({ ...fields, note: event.target.value })}/>
      </fieldset>
      {error ? <p className={styles.error} role="alert">{error}</p> : touched && problem ? <p className={styles.error} role="alert">{problem}</p> : null}
      <footer className={styles.dialogFooter}>
        <button type="button" className={styles.secondary} disabled={busy} onClick={onClose}>Voltar</button>
        <button type="submit" className={styles.primary} disabled={busy || !categories.length}>{busy ? "Gravando…" : `Classificar ${noun}`}</button>
      </footer>
    </form>
  </FinanceDialog>;
}

/** Escolhe a saída que devolveu parte do dinheiro ao hóspede, para descontar do que entrou. */
export function RefundDialog({ candidates, loading, failed, picked, onToggle, onRetry, onClose }: {
  candidates: readonly RefundCandidate[]; loading: boolean; failed: boolean; picked: readonly RefundCandidate[];
  onToggle: (refund: RefundCandidate) => void; onRetry: () => void; onClose: () => void;
}) {
  return <FinanceDialog title="Descontar devolução" busy={false} onClose={onClose} compact>
    <div className={styles.dialogForm}>
      <p className={styles.dialogText}>Marque a saída que devolveu parte deste dinheiro ao hóspede. O valor dela é abatido do que entrou no banco.</p>
      {failed ? <p className={styles.error} role="alert">Não foi possível buscar as saídas. <button type="button" className={styles.linkButton} onClick={onRetry}>Tentar de novo</button></p>
        : loading ? <p className={styles.helper} role="status">Procurando as devoluções…</p>
        : candidates.length ? <ul className={styles.refundList}>{candidates.map(refund => <li key={refund.id}><label>
          <input type="checkbox" checked={picked.some(item => item.id === refund.id)} onChange={() => onToggle(refund)}/>
          <span><strong>{refund.payerName ?? refund.description}</strong><small>{shortDate(refund.postedOn)}{refund.likely ? " · mesma pessoa que pagou" : ""}</small></span>
          <b>{signedMoney(refund.amountCents)}</b></label></li>)}</ul>
        : <p className={styles.helper}>Nenhuma devolução encontrada depois desta entrada. Se ela existe, classifique a saída como “Devolução a hóspede” em Saídas e volte aqui.</p>}
      <footer className={styles.dialogFooter}><button type="button" className={styles.primary} onClick={onClose}>Pronto</button></footer>
    </div>
  </FinanceDialog>;
}

/** Confirmação simples: diz o que vai acontecer e pede um sim explícito. */
export function ConfirmDialog({ title, confirmLabel, busy, error, onConfirm, onClose, children }: {
  title: string; confirmLabel: string; busy: boolean; error: string; onConfirm: () => void; onClose: () => void; children: ReactNode;
}) {
  return <FinanceDialog title={title} busy={busy} onClose={onClose} compact>
    <div className={styles.dialogForm}>
      {children}
      {error ? <p className={styles.error} role="alert">{error}</p> : null}
      <footer className={styles.dialogFooter}>
        <button type="button" className={styles.secondary} disabled={busy} onClick={onClose}>Voltar</button>
        <button type="button" className={styles.primary} autoFocus disabled={busy} onClick={onConfirm}>{busy ? "Gravando…" : confirmLabel}</button>
      </footer>
    </div>
  </FinanceDialog>;
}

import Link from "next/link";
import type { ReactNode } from "react";
import type { NoteKind } from "@/gestao/lib/integrations/fiscal/notes-contract";
import {
  TEST_NOTE_WARNING, blockLink, formatCents, formatQuantity, issueConfirmationSentence, serviceFeeLine,
  type NoteBlock, type NoteFeedback, type NotePreview,
} from "@/gestao/components/reservations/reservation-notes-model";
import styles from "@/gestao/components/reservations/reservation-notes-panel.module.css";
import { TEST_NOTE_STATE, noteStateDescription, noteStateLabel, noteStateTone, type ShownNoteState } from "./note-state-display";

/**
 * Peças de apresentação das notas (sem estado e sem rede), usadas pelo painel da reserva e pela confirmação de
 * emissão compartilhada com a área fiscal.
 */

export function NoteStateBadge({ kind, state }: { kind: NoteKind; state: ShownNoteState }) {
  return <span className={styles.badge} data-tone={noteStateTone(state)} data-test={state === TEST_NOTE_STATE ? "true" : undefined}
    title={noteStateDescription(kind, state)}><i aria-hidden="true"/>{noteStateLabel(state)}</span>;
}

export function NoteBlockList({ blocks }: { blocks: readonly NoteBlock[] }) {
  if (!blocks.length) return null;
  return <ul className={styles.blocks} aria-label="O que falta para emitir">{blocks.map((entry, index) => {
    const link = blockLink(entry);
    return <li key={`${entry.code}:${entry.productId ?? index}`}>
      <span>{entry.message}</span>
      {link ? <Link href={link.href}>{link.label} <span aria-hidden="true">→</span></Link> : null}
    </li>;
  })}</ul>;
}

export function NoteFeedbackLine({ value }: { value?: NoteFeedback | null }) {
  if (!value) return null;
  return <p className={styles.feedback} data-tone={value.tone} role={value.tone === "danger" ? "alert" : "status"}>{value.message}</p>;
}

/** Prévia dos itens que vão na nota de consumo. */
export function NoteItemsTable({ preview }: { preview: NotePreview }) {
  const fee = serviceFeeLine(preview.serviceFeeCents, preview.serviceFeeMode);
  return <div className={styles.tableWrap}>
    <table className={styles.items}>
      <caption>Itens que vão na nota</caption>
      <thead><tr><th scope="col">Produto</th><th scope="col">Qtd.</th><th scope="col">Preço</th><th scope="col">Total</th></tr></thead>
      <tbody>{preview.items.map(item => <tr key={item.lineNumber} data-blocked={item.blocks.length ? "true" : undefined}>
        <th scope="row">{item.description}{item.blocks.length ? <small>Falta resolver este produto</small> : null}</th>
        <td>{formatQuantity(item.quantity)}</td><td>{formatCents(item.unitPriceCents)}</td><td>{formatCents(item.totalCents)}</td>
      </tr>)}
      {!preview.items.length ? <tr><td colSpan={4}>Esta conta não tem itens para a nota.</td></tr> : null}</tbody>
      <tfoot>
        <tr><th scope="row" colSpan={3}>Produtos</th><td>{formatCents(preview.productsCents)}</td></tr>
        {fee ? <tr data-muted={preview.serviceFeeMode === "excluded" ? "true" : undefined}><th scope="row" colSpan={3}>{fee.label}</th><td>{fee.value}</td></tr> : null}
        <tr data-total="true"><th scope="row" colSpan={3}>Valor da nota</th><td>{formatCents(preview.amountCents)}</td></tr>
      </tfoot>
    </table>
    {fee && preview.serviceFeeMode === "excluded" ? <p className={styles.hint}>A taxa de serviço é gorjeta da equipe e não entra na nota de consumo. Por isso o valor da nota é menor que o total pago{typeof preview.paidCents === "number" ? ` (${formatCents(preview.paidCents)})` : ""}.</p> : null}
  </div>;
}

/** O que a confirmação mostra antes de enviar: a frase única e, na nota de consumo de teste, o aviso. */
export function IssueConfirmation({ amountCents, target, test = false, children }: { amountCents: number | null; target: string; test?: boolean; children?: ReactNode }) {
  return <>
    <p className={styles.confirmSentence}>{issueConfirmationSentence({ amountCents, target, test })}</p>
    {test ? <p className={styles.testWarning}><strong>{TEST_NOTE_WARNING}.</strong></p> : null}
    {children}
  </>;
}

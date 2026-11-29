import Link from "next/link";
import type { ReactNode } from "react";
import type { NoteKind } from "@/gestao/lib/integrations/fiscal/notes-contract";
import {
  TEST_NOTE_WARNING, blockLink, formatCents, formatQuantity, issueConfirmationSentence, serviceFeeLine,
  type NoteAmountLine, type NoteBlock, type NoteFeedback, type NotePreview,
} from "@/gestao/components/reservations/reservation-notes-model";
import styles from "@/gestao/components/reservations/reservation-notes-panel.module.css";
import { TEST_NOTE_STATE, noteStateDescription, noteStateLabel, noteStateTone, type ShownNoteState } from "./note-state-display";

/**
 * Peças de apresentação das notas (sem estado e sem rede), usadas pelo painel da reserva e pela confirmação de
 * emissão compartilhada com a área fiscal.
 */

/** Selo da situação da nota. large: o selo do cabeçalho de cada cartão do painel da reserva. */
export function NoteStateBadge({ kind, state, large = false }: { kind: NoteKind; state: ShownNoteState; large?: boolean }) {
  return <span className={styles.badge} data-tone={noteStateTone(state)} data-test={state === TEST_NOTE_STATE ? "true" : undefined}
    data-size={large ? "large" : undefined} title={noteStateDescription(kind, state)}><i aria-hidden="true"/>{noteStateLabel(state)}</span>;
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

/** Detalhamento em linhas ("Hospedagem R$ X", "Extras R$ Y", "Valor da nota R$ Z"): o mesmo desenho nas duas notas. */
export function NoteLines({ lines, label = "O que compõe o valor da nota" }: { lines: readonly NoteAmountLine[]; label?: string }) {
  if (!lines.length) return null;
  return <dl className={styles.amounts} aria-label={label}>{lines.map(line =>
    <div key={line.label} data-total={line.total ? "true" : undefined}><dt>{line.label}</dt><dd>{line.value}</dd></div>)}</dl>;
}

const ICONS = {
  /** Folha de papel. */ pdf: <><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><path d="M14 2v6h6M8 13h8M8 17h6"/></>,
  /** Seta para baixo. */ download: <><path d="M12 3v12m0 0-4.5-4.5M12 15l4.5-4.5"/><path d="M4 17v2a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-2"/></>,
  /** Consultar de novo. */ refresh: <><path d="M20 11a8 8 0 0 0-14.3-4.9L4 8"/><path d="M4 4v4h4M4 13a8 8 0 0 0 14.3 4.9L20 16"/><path d="M20 20v-4h-4"/></>,
} as const;
/** Ícone de linha dos botões de ação das notas (decorativo: o texto do botão diz o que ele faz). */
export function NoteIcon({ name }: { name: keyof typeof ICONS }) {
  return <svg className={styles.icon} viewBox="0 0 24 24" aria-hidden="true" focusable="false">{ICONS[name]}</svg>;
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

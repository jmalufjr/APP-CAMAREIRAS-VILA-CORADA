import { NOTE_KINDS, NOTE_KIND_LABELS, NOTE_STATE_LABELS, type NoteState } from "@/gestao/lib/integrations/fiscal/notes-contract";
import { mapNoteLines, type MapNotes } from "@/gestao/lib/reservations/reservation-map";
import styles from "./reservation-map.module.css";

const LEGEND_STATES: readonly NoteState[] = ["issued", "pending", "processing", "rejected", "cancelled", "not_applicable", "unavailable"];

/**
 * Dois pontinhos na barra da reserva: círculo = nota de hospedagem, quadradinho = nota de consumo; a cor e o
 * preenchimento dizem o estado. Sem texto (a barra é estreita): a frase por extenso vai no title e no aria-label.
 * Bloqueio e manutenção não têm nota: nada é desenhado.
 */
export function MapNoteDots({ notes }: { notes: MapNotes | null | undefined }) {
  const lines = mapNoteLines(notes);
  if (!lines.length) return null;
  return <i className={styles.noteDots}>{lines.map(line =>
    <b key={line.kind} role="img" className={styles.noteDot} data-kind={line.kind} data-state={line.state}
      title={line.text} aria-label={line.text}/>)}</i>;
}

/** As mesmas notas, por extenso, dentro do resumo que abre ao passar o mouse ou focar a barra. */
export function MapNoteLines({ notes }: { notes: MapNotes | null | undefined }) {
  const lines = mapNoteLines(notes);
  if (!lines.length) return null;
  return <ul className={styles.previewNotes} aria-label="Notas fiscais">{lines.map(line =>
    <li key={line.kind} data-tone={line.tone}>
      <i className={styles.legendChip} aria-hidden="true"><b className={styles.noteDot} data-kind={line.kind} data-state={line.state}/></i>
      <span>{line.text}</span>
    </li>)}</ul>;
}

/** Legenda dos pontinhos, desenhados sobre a mesma cor escura das barras para a cor bater com o que se vê no mapa. */
export function MapNoteLegend() {
  return <div className={styles.noteLegend} role="group" aria-label="Legenda das notas fiscais">
    <strong>Notas fiscais na barra</strong>
    {NOTE_KINDS.map(kind => <span key={kind}><i className={styles.legendChip} aria-hidden="true">
      <b className={styles.noteDot} data-kind={kind} data-state="issued"/></i>{NOTE_KIND_LABELS[kind]}</span>)}
    <em aria-hidden="true"/>
    {LEGEND_STATES.map(state => <span key={state}><i className={styles.legendChip} aria-hidden="true">
      <b className={styles.noteDot} data-kind="lodging" data-state={state}/></i>{NOTE_STATE_LABELS[state]}</span>)}
  </div>;
}

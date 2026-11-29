import { NOTE_KINDS, NOTE_KIND_LABELS } from "@/gestao/lib/integrations/fiscal/notes-contract";
import type { MapNotes } from "@/gestao/lib/reservations/reservation-map";
import {
  AFTER_CHECKOUT_STATE, AWAITING_PAYMENT_STATE, INCLUDED_IN_LODGING_STATE, TEST_NOTE_STATE, noteLines, noteStateLabel,
  type NoteLine, type ShownNoteState,
} from "@/gestao/components/fiscal/note-state-display";
import styles from "./reservation-map.module.css";

const LEGEND_STATES: readonly ShownNoteState[] = ["issued", "pending", "processing", "rejected", "cancelled", TEST_NOTE_STATE,
  INCLUDED_IN_LODGING_STATE, AWAITING_PAYMENT_STATE, AFTER_CHECKOUT_STATE, "not_applicable", "unavailable"];

/**
 * testNotes = false: a nota de consumo está ligada em produção e o mapa não mostra nenhum sinal de nota de teste
 * (nem marca na barra, nem linha no resumo, nem item na legenda). A rota já não manda a marca nesse caso; o mapa
 * também a ignora, para uma resposta guardada de antes não reacender o aviso. Sem informar, vale o de sempre.
 */
export type MapTestNotes = { testNotes?: boolean };

type Raw = Record<string, unknown>;

/**
 * As duas notas de uma reserva do mapa, com o mesmo estado e o mesmo rótulo da lista e da ficha da reserva.
 * A rota manda o estado puro e marcas sim/não (check-out passou, há nota de teste, valor diferente); resposta antiga
 * sem as marcas continua valendo, e o estágio da barra decide o que faltar.
 */
export function mapNoteMarks(notes: MapNotes | null | undefined, stage?: string, testNotes = true): NoteLine[] {
  if (!notes) return [];
  const marks = notes as unknown as Raw;
  return noteLines({ lodging: notes.lodging, consumption: notes.consumption,
    hasTestNote: testNotes && marks.hasTestNote === true, lodgingDiffers: marks.lodgingDiffers === true },
  { stage, checkoutPassed: typeof marks.checkoutPassed === "boolean" ? marks.checkoutPassed : undefined, testEnvironment: testNotes && marks.testEnvironment === true });
}

/**
 * Dois pontinhos na barra da reserva: círculo = nota de hospedagem, quadradinho = nota de consumo; a cor e o
 * preenchimento dizem o estado. Sem texto (a barra é estreita): a frase por extenso vai no title e no aria-label.
 * Bloqueio e manutenção não têm nota: nada é desenhado.
 */
export function MapNoteDots({ notes, stage, testNotes = true }: { notes: MapNotes | null | undefined; stage?: string } & MapTestNotes) {
  const lines = mapNoteMarks(notes, stage, testNotes);
  if (!lines.length) return null;
  return <i className={styles.noteDots}>{lines.map(line =>
    <b key={line.kind} role="img" className={styles.noteDot} data-kind={line.kind} data-state={line.state}
      data-attention={line.differs || line.testMark ? "true" : undefined} title={line.text} aria-label={line.text}/>)}</i>;
}

/** As mesmas notas, por extenso, dentro do resumo que abre ao passar o mouse, focar ou tocar a barra. */
export function MapNoteLines({ notes, stage, testNotes = true }: { notes: MapNotes | null | undefined; stage?: string } & MapTestNotes) {
  const lines = mapNoteMarks(notes, stage, testNotes);
  if (!lines.length) return null;
  return <ul className={styles.previewNotes} aria-label="Notas fiscais">{lines.map(line =>
    <li key={line.kind} data-tone={line.tone}>
      <i className={styles.legendChip} aria-hidden="true"><b className={styles.noteDot} data-kind={line.kind} data-state={line.state}
        data-attention={line.differs || line.testMark ? "true" : undefined}/></i>
      <span>{line.text}</span>
    </li>)}</ul>;
}

/** Legenda dos pontinhos, desenhados sobre a mesma cor escura das barras para a cor bater com o que se vê no mapa. */
export function MapNoteLegend({ testNotes = true }: MapTestNotes = {}) {
  const states = testNotes ? LEGEND_STATES : LEGEND_STATES.filter(state => state !== TEST_NOTE_STATE);
  return <div className={styles.noteLegend} role="group" aria-label="Legenda das notas fiscais">
    <strong>Notas fiscais na barra</strong>
    {NOTE_KINDS.map(kind => <span key={kind}><i className={styles.legendChip} aria-hidden="true">
      <b className={styles.noteDot} data-kind={kind} data-state="issued"/></i>{NOTE_KIND_LABELS[kind]}</span>)}
    <em aria-hidden="true"/>
    {states.map(state => <span key={state}><i className={styles.legendChip} aria-hidden="true">
      <b className={styles.noteDot} data-kind="lodging" data-state={state}/></i>{noteStateLabel(state)}</span>)}
    <span><i className={styles.legendChip} aria-hidden="true">
      <b className={styles.noteDot} data-kind="lodging" data-state="issued" data-attention="true"/></i>{testNotes ? "Com contorno: conferir (valor diferente ou nota de teste)" : "Com contorno: conferir (valor diferente)"}</span>
  </div>;
}

/**
 * Em tela de toque não existe "passar o mouse": o primeiro toque numa barra abre o resumo e o segundo abre a
 * reserva. tap é o que se sabia quando o dedo encostou; sem toque (mouse ou teclado) o clique abre a reserva direto.
 */
export function tapOpensPreviewFirst(tap: { id: string; wasOpen: boolean } | null, id: string): boolean {
  return tap !== null && tap.id === id && !tap.wasOpen;
}

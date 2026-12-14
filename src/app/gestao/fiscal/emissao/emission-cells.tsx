import type { ReactNode } from "react";
import type { ReservationNotesSummary } from "@/gestao/lib/integrations/fiscal/notes-contract";
import { LODGING_WAIVER_LABEL, lodgingWaiverActive, lodgingWaiverSentence, lodgingWaiverStale } from "@/gestao/lib/integrations/fiscal/lodging-waiver";
import { StatusPill } from "../_ui";
import { money, plural } from "../fiscal-format";
import { hasTestNote } from "../fiscal-note-state";
import type { ConsumptionSplit } from "./emission-board";
import styles from "./emission.module.css";

/**
 * As duas notas de uma reserva em "Emitir notas": cada uma é um bloco com o nome ("Hospedagem" ou "Consumo"), o
 * selo, o valor em destaque e uma frase. O selo usa o mesmo estado e o mesmo nome dos selos da reserva; a frase diz
 * o que aquele estado quer dizer para quem vai emitir. O botão de emitir fica logo abaixo, na linha (emission-row).
 */
function NoteBlock({ title, state, pill, value, children }: {
  title: string;
  state: string;
  /** Selo no lugar do padrão (ex.: emitida com diferença a conferir, que não fica verde). */
  pill?: ReactNode;
  /** Valor em destaque; sem ele o bloco mostra só o selo e a frase. */
  value?: string | null;
  children?: ReactNode;
}) {
  return <div className={styles.note}>
    <div className={styles.noteHead}><span className={styles.noteTitle}>{title}</span>{pill ?? <StatusPill state={state} wrap />}</div>
    {value ? <strong className={styles.noteValue}>{value}</strong> : null}
    {children}
  </div>;
}

export function LodgingCell({ notes, expectedCents, differenceCents }: {
  notes: ReservationNotesSummary;
  /** Valor previsto da próxima nota; null = sem dados confiáveis. */
  expectedCents: number | null;
  /** Reserva de hoje menos a nota emitida; null = não comparado. */
  differenceCents: number | null;
}) {
  const { lodging } = notes;
  const state: string = lodging.state;
  const settled = state === "issued" || state === "processing";
  const amount = settled && lodging.amountCents !== undefined ? lodging.amountCents : expectedCents;
  const difference = differenceCents ?? 0;
  const differs = difference !== 0;
  // Cortesia 100% (sem nota): "Não se aplica", com quem marcou e quando. Se a reserva hoje daria nota com valor, avisa.
  if (lodging.waiver && lodgingWaiverActive(lodging)) return <NoteBlock title="Hospedagem" state={state}>
    <small>{LODGING_WAIVER_LABEL}</small>
    <small>{lodgingWaiverSentence(lodging.waiver)}</small>
    {lodgingWaiverStale(lodging.waiver, expectedCents)
      ? <small className={styles.noteWarn}>A reserva hoje daria uma nota de {money(expectedCents)}. Se a cortesia não vale mais, desfaça e emita a nota.</small> : null}
  </NoteBlock>;
  // Estado que esta tela não conhece nunca vira "falta emitir": mostra o selo e manda conferir na reserva.
  if (!["issued", "processing", "pending", "rejected", "cancelled", "unavailable", "not_applicable"].includes(state))
    return <NoteBlock title="Hospedagem" state={state}><small>Abra a reserva para ver a situação desta nota</small></NoteBlock>;
  return <NoteBlock title="Hospedagem" state={state}
    pill={differs ? <StatusPill state={state} tone="pending" suffix="conferir diferença" wrap /> : undefined}
    value={state === "not_applicable" ? null : state === "unavailable" ? "—" : money(amount, "A conferir")}>
    <small>{differs ? `Nota nº ${lodging.number ?? "—"} · a reserva hoje vale ${money(Math.abs(difference))} ${difference > 0 ? "a mais" : "a menos"} que a nota`
      : state === "issued" ? `Nota nº ${lodging.number ?? "—"}`
      : state === "processing" ? "Enviada, aguardando resposta"
      : state === "cancelled" ? `Nota nº ${lodging.number ?? "—"} cancelada · valor previsto para a nova`
      : state === "rejected" ? "Não foi aceita · corrija e emita de novo"
      : state === "unavailable" ? "Consulta indisponível agora"
      : state === "not_applicable" ? "Esta reserva não tem nota de hospedagem a emitir"
      : "Valor previsto da nota"}</small>
  </NoteBlock>;
}

export function ConsumptionCell({ notes, split }: {
  notes: ReservationNotesSummary;
  /** Consumo do aplicativo desta reserva; null = as cobranças não puderam ser lidas. */
  split: ConsumptionSplit | null;
}) {
  const { consumption } = notes;
  const state: string = consumption.state;
  // Motivos de pendência que a linha já sabe dizer sozinha; o motivo completo vem do servidor (consumption.detail).
  const adjusted = <>
    {split && split.adjustedCents > 0 ? <small>Valor ajustado à mão ({money(split.adjustedCents)}): pendente até os itens fecharem com o valor</small> : null}
    {split && split.manualCents > 0 ? <small>Consumo lançado sem os produtos ({money(split.manualCents)}): lance os produtos pelo aplicativo de consumo, na conta da suíte</small> : null}
  </>;
  const testNote = hasTestNote(consumption) ? <small>Já existe nota de teste (sem valor fiscal)</small> : null;
  if (state === "not_applicable") return <NoteBlock title="Consumo" state={state}><small>Nada lançado pelo bar ou frigobar</small>{adjusted}</NoteBlock>;
  if (state === "unavailable") return <NoteBlock title="Consumo" state={state}><small>Consulta indisponível agora</small></NoteBlock>;
  if (state === "awaiting_payment") return <NoteBlock title="Consumo" state={state}><small>A nota de consumo sai depois que a conta for paga</small></NoteBlock>;
  // Só histórico: o consumo já saiu numa nota de hospedagem ANTIGA. Consumo novo nunca entra na nota de hospedagem.
  if (state === "included_in_lodging") return <NoteBlock title="Consumo" state={state} value={split ? money(split.ownNoteCents) : null}>
    <small>Este consumo já saiu na nota de hospedagem antiga desta reserva</small>{testNote}</NoteBlock>;
  if (state === "test") return <NoteBlock title="Consumo" state={state}><small>Nota emitida só em teste, sem valor fiscal</small>{adjusted}</NoteBlock>;
  // Estado que esta tela não conhece nunca vira "falta emitir": mostra o selo e manda conferir na reserva.
  if (!["issued", "processing", "pending", "rejected", "cancelled"].includes(state))
    return <NoteBlock title="Consumo" state={state}><small>Abra a reserva para ver a situação desta nota</small></NoteBlock>;
  const issued = state === "issued";
  return <NoteBlock title="Consumo" state={state} value={issued ? money(consumption.amountCents) : money(split ? split.ownNoteCents : null, "A conferir")}>
    <small>{issued ? `${plural(consumption.issuedCount, "nota emitida", "notas emitidas")}`
      : state === "processing" ? "Enviada, aguardando resposta"
      : `Consumo lançado · ${plural(Math.max(1, consumption.pendingCount), "conta sem nota", "contas sem nota")}${consumption.issuedCount ? ` · ${plural(consumption.issuedCount, "já emitida", "já emitidas")}` : ""}`}</small>
    {testNote}
    {/* Motivo da pendência, na frase da regra única (ex.: "A nota de consumo está desligada. Veja em Fiscal > Situação."). */}
    {!issued && state !== "processing" && consumption.detail && !/ajustado à mão|sem os produtos/.test(consumption.detail) ? <small>{consumption.detail}</small> : null}
    {adjusted}
  </NoteBlock>;
}

/** O vazio que é boa notícia: nada pendente no período. Ícone verde, título serifado, uma frase e as saídas. */
export function AllIssued({ title, children, action }: { title: string; children?: ReactNode; action?: ReactNode }) {
  return <div className={styles.done} role="status">
    <span className={styles.doneIcon} aria-hidden="true">
      <svg width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" focusable="false"><path d="M5 12.5l4.5 4.5L19 7.5" /></svg>
    </span>
    <p className={styles.doneTitle}>{title}</p>
    {children ? <p className={styles.doneText}>{children}</p> : null}
    {action ? <div className={styles.doneActions}>{action}</div> : null}
  </div>;
}

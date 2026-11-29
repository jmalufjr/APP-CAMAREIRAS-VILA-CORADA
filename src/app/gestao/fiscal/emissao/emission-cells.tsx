import type { ReservationNotesSummary } from "@/gestao/lib/integrations/fiscal/notes-contract";
import { money, plural } from "../fiscal-format";
import { hasTestNote } from "../fiscal-note-state";
import { StatePill } from "../fiscal-ui";
import shared from "../fiscal.module.css";
import type { ConsumptionSplit } from "./emission-board";

/**
 * As duas células de nota de uma linha de "Emitir notas". O selo usa o mesmo estado e o mesmo nome dos selos da
 * reserva; a frase de baixo diz o que aquele estado quer dizer para quem vai emitir.
 */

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
  // Estado que esta tela não conhece nunca vira "falta emitir": mostra o selo e manda conferir na reserva.
  if (!["issued", "processing", "pending", "rejected", "cancelled", "unavailable", "not_applicable"].includes(state))
    return <div className={shared.noteCell}><StatePill state={state} /><small>Abra a reserva para ver a situação desta nota</small></div>;
  return <div className={shared.noteCell}>
    {differs ? <StatePill state={state} tone="pending" suffix="conferir diferença" /> : <StatePill state={state} />}
    {state === "not_applicable" ? null : <strong className={shared.numeric}>{state === "unavailable" ? "—" : money(amount, "A conferir")}</strong>}
    <small>{differs ? `Nota nº ${lodging.number ?? "—"} · a reserva hoje vale ${money(Math.abs(difference))} ${difference > 0 ? "a mais" : "a menos"} que a nota`
      : state === "issued" ? `Nota nº ${lodging.number ?? "—"}`
      : state === "processing" ? "Enviada, aguardando resposta"
      : state === "cancelled" ? `Nota nº ${lodging.number ?? "—"} cancelada · valor previsto para a nova`
      : state === "rejected" ? "Não foi aceita · corrija e emita de novo"
      : state === "unavailable" ? "Consulta indisponível agora"
      : state === "not_applicable" ? "Esta reserva não tem nota de hospedagem a emitir"
      : "Valor previsto da nota"}</small>
  </div>;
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
  if (state === "not_applicable") return <div className={shared.noteCell}><StatePill state={state} /><small>Nada lançado pelo bar ou frigobar</small>{adjusted}</div>;
  if (state === "unavailable") return <div className={shared.noteCell}><StatePill state={state} /><small>Consulta indisponível agora</small></div>;
  if (state === "awaiting_payment") return <div className={shared.noteCell}><StatePill state={state} /><small>A nota de consumo sai depois que a conta for paga</small></div>;
  // Só histórico: o consumo já saiu numa nota de hospedagem ANTIGA. Consumo novo nunca entra na nota de hospedagem.
  if (state === "included_in_lodging") return <div className={shared.noteCell}><StatePill state={state} />
    {split ? <strong className={shared.numeric}>{money(split.ownNoteCents)}</strong> : null}
    <small>Este consumo já saiu na nota de hospedagem antiga desta reserva</small>
    {hasTestNote(consumption) ? <small>Já existe nota de teste (sem valor fiscal)</small> : null}</div>;
  if (state === "test") return <div className={shared.noteCell}><StatePill state={state} /><small>Nota emitida só em teste, sem valor fiscal</small>{adjusted}</div>;
  // Estado que esta tela não conhece nunca vira "falta emitir": mostra o selo e manda conferir na reserva.
  if (!["issued", "processing", "pending", "rejected", "cancelled"].includes(state))
    return <div className={shared.noteCell}><StatePill state={state} /><small>Abra a reserva para ver a situação desta nota</small></div>;
  const issued = state === "issued";
  return <div className={shared.noteCell}>
    <StatePill state={state} />
    <strong className={shared.numeric}>{issued ? money(consumption.amountCents) : money(split ? split.ownNoteCents : null, "A conferir")}</strong>
    <small>{issued ? `${plural(consumption.issuedCount, "nota emitida", "notas emitidas")}`
      : state === "processing" ? "Enviada, aguardando resposta"
      : `Consumo lançado · ${plural(Math.max(1, consumption.pendingCount), "conta sem nota", "contas sem nota")}${consumption.issuedCount ? ` · ${plural(consumption.issuedCount, "já emitida", "já emitidas")}` : ""}`}</small>
    {hasTestNote(consumption) ? <small>Já existe nota de teste (sem valor fiscal)</small> : null}
    {/* Motivo da pendência, na frase da regra única (ex.: "A nota de consumo está desligada. Veja em Fiscal > Situação."). */}
    {!issued && state !== "processing" && consumption.detail && !/ajustado à mão|sem os produtos/.test(consumption.detail) ? <small>{consumption.detail}</small> : null}
    {adjusted}
  </div>;
}

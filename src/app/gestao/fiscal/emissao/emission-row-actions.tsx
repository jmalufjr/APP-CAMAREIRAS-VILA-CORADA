"use client";

import { useRef, useState, useTransition, type ComponentType, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import {
  LODGING_WAIVER_CONFIRM_TEXT, LODGING_WAIVER_MARK_ACTION, LODGING_WAIVER_NOTE_MAX, LODGING_WAIVER_UNDO_ACTION, LODGING_WAIVER_UNDO_TEXT,
} from "@/gestao/lib/integrations/fiscal/lodging-waiver";
import { Button, TextLink } from "../_ui";
import { callFiscalApi } from "../fiscal-client";
import { money } from "../fiscal-format";
import shared from "../fiscal.module.css";
import { accountChoices, type AccountChoice } from "./emission-accounts";
import styles from "./emission.module.css";

/** O que a confirmação compartilhada recebe (src/gestao/components/fiscal/note-issue-dialog.tsx). */
export type IssueDialogProps = { reference: string; kind: "lodging" | "consumption"; accountId?: string; onDone: () => void };
export type IssueTarget = { kind: "lodging"; accountId?: undefined } | { kind: "consumption"; accountId: string };

/** Monta a confirmação para a nota escolhida. A chave muda a cada abertura: a conferência do valor recomeça sempre. */
export function IssueConfirmation({ Dialog, reference, target, turn, onDone }: {
  Dialog: ComponentType<IssueDialogProps>; reference: string; target: IssueTarget; turn: number; onDone: () => void;
}) {
  return <Dialog key={`${target.kind}:${target.accountId ?? ""}:${turn}`} reference={reference} kind={target.kind} accountId={target.accountId} onDone={onDone} />;
}

/**
 * Cartão-linha de uma reserva em "Emitir notas": quem é (hóspede, reserva, estadia) e as duas notas lado a lado,
 * cada uma com o seu botão de emitir. A emissão acontece aqui mesmo, na MESMA confirmação usada no painel da
 * reserva: a pessoa vê o valor, confirma e a nota sai, sem abrir a página da reserva.
 * Reserva com mais de uma conta de consumo: a linha pergunta ao servidor quais estão prontas e deixa escolher.
 * "Dialog" é a confirmação; quem liga a confirmação de verdade é emission-row.tsx.
 */
export function EmissionRowActionsView({ Dialog, reference, guest, reservationHref, lodging, consumption, consumptionIsTest, accountIds, pending, stay, status, lodgingNote, consumptionNote, waiver }: {
  Dialog: ComponentType<IssueDialogProps>;
  reference: string;
  guest: string;
  reservationHref: string;
  /** Mostrar "Emitir hospedagem". */
  lodging: boolean;
  /** Mostrar "Emitir consumo". */
  consumption: boolean;
  /** A nota de consumo emitida agora é só de teste. */
  consumptionIsTest: boolean;
  /** Contas de consumo que a lista já conhece para esta reserva. */
  accountIds: readonly string[];
  /** Há algo a resolver nesta reserva (muda o texto do atalho para a reserva e a cor da frase do que falta). */
  pending: boolean;
  /** Período da estadia, por extenso (ex.: "12/11/2026 a 15/11/2026"). */
  stay?: string;
  /** Frase do que falta nesta reserva (ex.: "Falta a nota de hospedagem"). */
  status?: string;
  /** Bloco da nota de hospedagem (LodgingCell) e da nota de consumo (ConsumptionCell), desenhados pela página. */
  lodgingNote?: ReactNode;
  consumptionNote?: ReactNode;
  /** Cortesia 100% (sem nota de hospedagem): marcar (valor da nota R$ 0,00) ou desfazer. O servidor confere de novo. */
  waiver?: { waive: boolean; unwaive: boolean };
}) {
  const router = useRouter();
  const chooserRef = useRef<HTMLDialogElement>(null);
  const waiverRef = useRef<HTMLDialogElement>(null);
  const [waiverMode, setWaiverMode] = useState<"mark" | "remove">(waiver?.waive ? "mark" : "remove");
  const [waiverNote, setWaiverNote] = useState("");
  const [waiverError, setWaiverError] = useState<string | null>(null);
  const [waiverSaving, setWaiverSaving] = useState(false);
  const inFlight = useRef(false);
  const [open, setOpen] = useState<{ target: IssueTarget; turn: number } | null>(null);
  const [choices, setChoices] = useState<AccountChoice[]>([]);
  const [loading, setLoading] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [refreshing, startRefresh] = useTransition();
  const busy = loading || refreshing || waiverSaving;

  const start = (target: IssueTarget) => { setMessage(null); setOpen(current => ({ target, turn: (current?.turn ?? 0) + 1 })); };

  async function startConsumption() {
    if (inFlight.current) return;
    if (accountIds.length === 1) { start({ kind: "consumption", accountId: accountIds[0] }); return; }
    inFlight.current = true;
    setLoading(true);
    setMessage(null);
    const result = await callFiscalApi(`/api/reservations/${encodeURIComponent(reference)}/notes`);
    inFlight.current = false;
    setLoading(false);
    if (!result.ok) { setMessage(result.message); return; }
    const { ready, reason } = accountChoices(result.data);
    if (ready.length === 1) start({ kind: "consumption", accountId: ready[0].accountId });
    else if (ready.length > 1) { setChoices(ready); chooserRef.current?.showModal(); }
    else setMessage(reason ?? "Nenhuma conta de consumo desta reserva está pronta para receber nota agora. Abra a reserva para ver o motivo.");
  }

  // Ao terminar (nota emitida ou confirmação fechada) a lista é lida de novo: o selo da linha mostra o resultado.
  function done() {
    setOpen(null);
    startRefresh(() => router.refresh());
  }

  function openWaiver(mode: "mark" | "remove") {
    setWaiverMode(mode); setWaiverNote(""); setWaiverError(null); setMessage(null);
    waiverRef.current?.showModal();
  }
  async function confirmWaiver() {
    if (inFlight.current) return;
    inFlight.current = true;
    setWaiverSaving(true);
    setWaiverError(null);
    const result = await callFiscalApi("/api/fiscal/cortesia", { method: "POST",
      body: waiverMode === "mark" ? { action: "mark", reference, note: waiverNote.trim() || undefined } : { action: "remove", reference } });
    inFlight.current = false;
    setWaiverSaving(false);
    if (!result.ok) { setWaiverError(result.message); return; }
    waiverRef.current?.close();
    startRefresh(() => router.refresh());
  }

  const consumptionLabel = consumptionIsTest ? "Emitir consumo (teste)" : "Emitir consumo";
  return <li className={styles.row} aria-busy={busy ? "true" : undefined}>
    <div className={styles.who}>
      <p className={styles.guest}>{guest}</p>
      <p className={styles.meta}><span>Reserva {reference}</span>{stay ? <span>{stay}</span> : null}</p>
      {status ? <p className={styles.status} data-pending={pending ? "true" : undefined}>{status}</p> : null}
      <span className={styles.whoLink}><TextLink href={reservationHref}>{pending ? "Abrir a reserva" : "Ver na reserva"}</TextLink></span>
    </div>
    <div className={styles.col}>
      {lodgingNote}
      {lodging || waiver?.waive || waiver?.unwaive ? <div className={styles.lodgingButtons}>
        {lodging ? <Button variant="secondary" disabled={busy} onClick={() => start({ kind: "lodging" })}
          aria-label={`Emitir a nota de hospedagem de ${guest}, reserva ${reference}`}>Emitir hospedagem</Button> : null}
        {waiver?.waive ? <Button disabled={busy} onClick={() => openWaiver("mark")}
          aria-label={`Marcar a reserva ${reference}, de ${guest}, como cortesia 100% sem nota de hospedagem`}>{LODGING_WAIVER_MARK_ACTION}</Button> : null}
        {waiver?.unwaive ? <Button disabled={busy} onClick={() => openWaiver("remove")}
          aria-label={`Desfazer a cortesia da reserva ${reference}, de ${guest}`}>Desfazer</Button> : null}
      </div> : null}
    </div>
    <div className={styles.col}>
      {consumptionNote}
      {consumption ? <Button variant="secondary" disabled={busy} onClick={startConsumption}
        aria-label={`${consumptionIsTest ? "Emitir nota de consumo de teste" : "Emitir a nota de consumo"} de ${guest}, reserva ${reference}`}>
        {loading ? "Conferindo as contas…" : consumptionLabel}</Button> : null}
    </div>
    {message ? <p className={styles.rowMessage} role="alert">{message}</p> : null}

    <dialog ref={chooserRef} className={shared.dialog} data-size="small" aria-label={`Escolher a conta de consumo da reserva ${reference}`}>
      <div className={shared.dialogHead}><div><span>Reserva {reference} · {guest}</span><strong>Qual conta de consumo?</strong></div></div>
      <div className={shared.dialogBody}>
        <p>Esta reserva tem mais de uma conta de consumo pronta. Cada conta tem a sua nota; escolha uma e confira o valor na próxima tela.</p>
        <ul className={styles.choiceList}>{choices.map(choice => <li key={choice.accountId}>
          <Button variant="secondary" className={styles.choice} onClick={() => { chooserRef.current?.close(); start({ kind: "consumption", accountId: choice.accountId }); }}>
            <span>{choice.label}</span>{choice.amountCents !== null ? <strong>{money(choice.amountCents)}</strong> : null}
          </Button></li>)}</ul>
      </div>
      <div className={shared.dialogFoot}>
        <Button onClick={() => chooserRef.current?.close()}>Voltar sem emitir</Button>
      </div>
    </dialog>

    {waiver?.waive || waiver?.unwaive ? <dialog ref={waiverRef} className={shared.dialog} data-size="small" aria-label={`Cortesia 100% da reserva ${reference}`}
      onCancel={event => { if (waiverSaving) event.preventDefault(); }}>
      <div className={shared.dialogHead}><div><span>Reserva {reference} · {guest}</span>
        <strong>{waiverMode === "mark" ? LODGING_WAIVER_MARK_ACTION : LODGING_WAIVER_UNDO_ACTION}</strong></div></div>
      <div className={shared.dialogBody}>
        <p>{waiverMode === "mark" ? LODGING_WAIVER_CONFIRM_TEXT : LODGING_WAIVER_UNDO_TEXT}</p>
        {waiverMode === "mark" ? <label className={styles.waiverNote}>
          <span>Observação (opcional)</span>
          <textarea value={waiverNote} maxLength={LODGING_WAIVER_NOTE_MAX} rows={2} onChange={event => setWaiverNote(event.target.value)}
            placeholder="Ex.: cortesia autorizada pela direção" />
        </label> : null}
        {waiverError ? <p className={shared.feedback} data-tone="bad" role="alert">{waiverError}</p> : null}
      </div>
      <div className={shared.dialogFoot}>
        <Button disabled={waiverSaving} onClick={() => waiverRef.current?.close()}>Voltar</Button>
        <Button variant="primary" disabled={waiverSaving} onClick={() => void confirmWaiver()}>
          {waiverSaving ? "Gravando…" : waiverMode === "mark" ? "Confirmar cortesia" : "Desfazer cortesia"}</Button>
      </div>
    </dialog> : null}

    {open ? <IssueConfirmation Dialog={Dialog} reference={reference} target={open.target} turn={open.turn} onDone={done} /> : null}
  </li>;
}

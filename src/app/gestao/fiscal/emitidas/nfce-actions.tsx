"use client";

import { useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { gestaoPath } from "@/gestao/lib/base-path";
import type { NoteState } from "@/gestao/lib/integrations/fiscal/notes-contract";
import { DocumentPreview } from "../document-preview";
import { callFiscalApi } from "../fiscal-client";
import styles from "../fiscal.module.css";

const REASON_MIN = 15;
const REASON_MAX = 255;

/** Ações de uma nota de consumo na lista de emitidas: ver PDF, baixar XML, consultar resposta e cancelar. */
export function NfceActions({ id, number, state, canWrite }: { id: string; number: string; state: NoteState; canWrite: boolean }) {
  const router = useRouter();
  const dialogRef = useRef<HTMLDialogElement>(null);
  const inFlight = useRef(false);
  const [reason, setReason] = useState("");
  const [cancelOpen, setCancelOpen] = useState(false);
  const [sending, setSending] = useState(false);
  const [refreshing, startRefresh] = useTransition();
  const [feedback, setFeedback] = useState<{ tone: "ok" | "bad"; text: string } | null>(null);
  const busy = sending || refreshing;
  const base = `/api/fiscal/nfce/${encodeURIComponent(id)}`;
  const hasFile = state === "issued" || state === "cancelled";
  const trimmed = reason.trim();
  const reasonValid = trimmed.length >= REASON_MIN && trimmed.length <= REASON_MAX;

  async function run(action: "query" | "cancel") {
    if (inFlight.current) return;
    inFlight.current = true;
    setSending(true);
    setFeedback(null);
    const result = await callFiscalApi(`${base}/${action}`, { method: "POST", body: action === "cancel" ? { reason: trimmed } : {} });
    inFlight.current = false;
    setSending(false);
    if (!result.ok) { setFeedback({ tone: "bad", text: result.message }); return; }
    const message = typeof result.data.message === "string" && result.data.message.trim() ? result.data.message.trim() : null;
    setFeedback({ tone: "ok", text: message ?? (action === "cancel" ? "Cancelamento registrado na SEFAZ." : "Situação conferida na SEFAZ.") });
    if (action === "cancel") { dialogRef.current?.close(); setReason(""); }
    startRefresh(() => router.refresh());
  }

  return <div className={styles.actions}>
    {hasFile ? <DocumentPreview path={`${base}/pdf`} title={`Nota de consumo nº ${number}`} origin="Nota de consumo emitida pela pousada" fileName={`nota-consumo-${number}.pdf`} /> : null}
    {hasFile ? <a className={styles.buttonQuiet} href={gestaoPath(`${base}/xml`)} download={`nota-consumo-${number}.xml`}>Baixar XML</a> : null}
    {state === "processing" ? <button type="button" className={styles.buttonQuiet} disabled={busy || !canWrite} onClick={() => run("query")}>
      {busy ? "Consultando…" : "Consultar resposta"}</button> : null}
    {state === "issued" ? <button type="button" className={styles.buttonDanger} disabled={busy || !canWrite}
      onClick={() => { setFeedback(null); setCancelOpen(true); dialogRef.current?.showModal(); }}>Cancelar</button> : null}
    {feedback && !cancelOpen ? <p className={styles.feedback} data-tone={feedback.tone} role={feedback.tone === "bad" ? "alert" : "status"}>{feedback.text}</p> : null}

    <dialog ref={dialogRef} className={styles.dialog} data-size="small" aria-label={`Cancelar a nota de consumo nº ${number}`}
      onClose={() => setCancelOpen(false)}>
      <div className={styles.dialogHead}><div><span>Nota de consumo</span><strong>Cancelar a nota nº {number}</strong></div></div>
      <div className={styles.dialogBody}>
        <p>O cancelamento é enviado à SEFAZ e não pode ser desfeito. Depois dele, a conta volta a ficar sem nota e pode receber uma nova.</p>
        <label className={styles.field}>Motivo do cancelamento
          <textarea value={reason} maxLength={REASON_MAX} disabled={busy} onChange={event => setReason(event.target.value)}
            placeholder="Ex.: nota emitida com o CPF errado do consumidor" />
          <span className={styles.fieldHint}>Entre {REASON_MIN} e {REASON_MAX} letras. Agora: {trimmed.length}.</span>
        </label>
        {feedback?.tone === "bad" ? <p className={styles.feedback} data-tone="bad" role="alert">{feedback.text}</p> : null}
      </div>
      <div className={styles.dialogFoot}>
        <button type="button" className={styles.buttonSecondary} disabled={busy} onClick={() => dialogRef.current?.close()}>Voltar sem cancelar</button>
        <button type="button" className={styles.buttonDanger} data-solid="true" disabled={busy || !reasonValid || !canWrite} onClick={() => run("cancel")}>
          {busy ? "Enviando o cancelamento…" : "Cancelar esta nota"}</button>
      </div>
    </dialog>
  </div>;
}

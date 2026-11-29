"use client";

import { useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { gestaoPath } from "@/gestao/lib/base-path";
import type { NoteState } from "@/gestao/lib/integrations/fiscal/notes-contract";
import { ActionBar, Button, ButtonLink, Field } from "../_ui";
import { DocumentPreview } from "../document-preview";
import { callFiscalApi } from "../fiscal-client";
import shared from "../fiscal.module.css";
import styles from "./issued.module.css";
import { cancelBlockedText, type NfceRowActions } from "./issued-notes";
import { MenuItem, MenuLink, MenuNote, MoreMenu } from "./more-menu";

const REASON_MIN = 15;
const REASON_MAX = 255;

const QUERY_LABELS: Record<Exclude<NfceRowActions["query"], null>, string> = {
  answer: "Consultar resultado", rejection: "Conferir a recusa na SEFAZ", confirm: "Consultar resultado",
};
const QUERY_HINTS: Record<Exclude<NfceRowActions["query"], null>, string> = {
  answer: "Pergunta à SEFAZ se a nota foi aceita. Não envia a nota de novo.",
  rejection: "Confirma na SEFAZ que a nota não foi aceita. Se ela confirmar, o número volta a ficar livre. Não envia nada.",
  confirm: "Pergunta à SEFAZ como esta nota está. Use quando um cancelamento ficou sem resposta. Não envia nem altera nada.",
};

/**
 * Ações de uma nota de consumo na lista de emitidas. À vista ficam as de todo dia: ver o PDF e baixar o XML. As de
 * uso raro (consultar o resultado, cancelar, XML do cancelamento) ficam no menu "Mais". Nota sem arquivo (recusada
 * ou sem resposta) mostra a consulta à vista, porque é a única coisa a fazer nela.
 * "state" é sempre a situação real do documento; "test" só muda os textos (nota do ambiente de teste).
 * "actions" diz o que esta nota oferece (ver nfceRowActions): sem ela, nem consulta nem cancelamento aparecem.
 */
export function NfceActions({ id, number, state, canWrite, test = false, actions = { query: null, cancel: null } }: {
  id: string; number: string; state: NoteState; canWrite: boolean; test?: boolean; actions?: NfceRowActions;
}) {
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

  const blocked = cancelBlockedText(actions.cancel, test);
  const fileBase = test ? `nota-consumo-teste-${number}` : `nota-consumo-${number}`;
  const cancellationFile = state === "cancelled" && canWrite;
  const queryLabel = actions.query ? (busy ? "Consultando…" : QUERY_LABELS[actions.query]) : "";
  // Com arquivo, a consulta é de uso raro e vai para o menu; sem arquivo, ela é a ação da linha.
  const queryInMenu = !!actions.query && hasFile;
  const hasMenu = queryInMenu || cancellationFile || actions.cancel === "allowed" || !!blocked;
  const noteLabel = `nota de consumo nº ${number}${test ? " (teste)" : ""}`;
  return <div className={styles.rowActions}>
    <ActionBar label={`Ações da ${noteLabel}`}>
      {hasFile ? <DocumentPreview path={`${base}/pdf`} title={`Nota de consumo nº ${number}${test ? " (teste)" : ""}${state === "cancelled" ? " (cancelada)" : ""}`}
        origin={test ? "Nota de consumo de teste, sem valor fiscal" : "Nota de consumo emitida pela pousada"} fileName={`${fileBase}.pdf`} xmlAvailable /> : null}
      {hasFile ? <ButtonLink size="sm" href={gestaoPath(`${base}/xml`)} download={`${fileBase}.xml`}>Baixar XML</ButtonLink> : null}
      {actions.query && !queryInMenu ? <Button size="sm" disabled={busy || !canWrite} title={QUERY_HINTS[actions.query]} onClick={() => run("query")}>{queryLabel}</Button> : null}
      {hasMenu ? <MoreMenu label={noteLabel}>
        {actions.query && queryInMenu ? <MenuItem disabled={busy || !canWrite} title={QUERY_HINTS[actions.query]} onClick={() => run("query")}>{queryLabel}</MenuItem> : null}
        {cancellationFile ? <MenuLink href={gestaoPath(`${base}/xml?tipo=cancelamento`)} download={`${fileBase}-cancelamento.xml`}>Baixar XML do cancelamento</MenuLink> : null}
        {actions.cancel === "allowed" ? <MenuItem danger disabled={busy || !canWrite}
          onClick={() => { setFeedback(null); setCancelOpen(true); dialogRef.current?.showModal(); }}>Cancelar</MenuItem> : null}
        {blocked ? <MenuNote>{blocked}</MenuNote> : null}
      </MoreMenu> : null}
    </ActionBar>
    {feedback && !cancelOpen ? <p className={styles.feedback} data-tone={feedback.tone} role={feedback.tone === "bad" ? "alert" : "status"}>{feedback.text}</p> : null}

    {actions.cancel === "allowed" ? <dialog ref={dialogRef} className={shared.dialog} data-size="small" aria-label={`Cancelar a nota de consumo nº ${number}`}
      onClose={() => setCancelOpen(false)}>
      <div className={shared.dialogHead}><div><span>Nota de consumo</span><strong>Cancelar a nota nº {number}</strong></div></div>
      <div className={shared.dialogBody}>
        <p>{test ? "Esta é uma nota de teste, sem valor fiscal. O cancelamento é enviado ao ambiente de teste da SEFAZ e não pode ser desfeito."
          : "O cancelamento é enviado à SEFAZ e não pode ser desfeito. Depois dele, a conta volta a ficar sem nota e pode receber uma nova."}</p>
        <Field label="Motivo do cancelamento">
          <textarea value={reason} maxLength={REASON_MAX} disabled={busy} onChange={event => setReason(event.target.value)}
            placeholder="Ex.: nota emitida com o CPF errado do consumidor" />
          <span className={styles.reasonHint}>Entre {REASON_MIN} e {REASON_MAX} letras. Agora: {trimmed.length}.</span>
        </Field>
        {feedback?.tone === "bad" ? <p className={styles.dialogError} role="alert">{feedback.text}</p> : null}
        {feedback?.tone === "bad" && actions.query ? <p className={styles.dialogNote}>Se ficou a dúvida se o cancelamento chegou à SEFAZ, feche esta janela e use “{QUERY_LABELS[actions.query]}”, no menu “Mais” da linha da nota, antes de tentar de novo.</p> : null}
      </div>
      <div className={shared.dialogFoot}>
        <Button disabled={busy} onClick={() => dialogRef.current?.close()}>Voltar sem cancelar</Button>
        <Button variant="danger" disabled={busy || !reasonValid || !canWrite} onClick={() => run("cancel")}>
          {busy ? "Enviando o cancelamento…" : "Cancelar esta nota"}</Button>
      </div>
    </dialog> : null}
  </div>;
}

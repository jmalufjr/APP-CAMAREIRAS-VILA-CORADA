"use client";
import { useRef, useState, useTransition, type ComponentType } from "react";
import { useRouter } from "next/navigation";
import type { InvoiceState } from "@/gestao/lib/integrations/fiscal/invoice";
import { gestaoPath } from "@/gestao/lib/base-path";
import { Button, InlineNotice } from "../_ui";
import styles from "./emission.module.css";
import { IssueConfirmation, type IssueDialogProps } from "./emission-row-actions";
import { invoiceFailure, invoiceRequestBody } from "./invoice-request";

type Props = {
  invoiceId?: string; reference: string; revision: number; status: InvoiceState | null;
  eligible: boolean; configured: boolean; canWrite: boolean;
  /** A confirmação compartilhada com o painel da reserva e com "Emitir notas" (ligada em emission-row.tsx). */
  Dialog: ComponentType<IssueDialogProps>;
};

/**
 * A nota de hospedagem de uma reserva, na tela própria da área fiscal. A emissão usa a MESMA confirmação do painel da
 * reserva e da lista "Emitir notas" (CPF ou CNPJ com conferência e busca, valor e confirmação num passo só). Aqui
 * ficam só as consultas ao portal: o cancelamento de uma nota emitida e o resultado de um envio sem resposta.
 */
export function InvoiceFormView(props: Props) {
  const router = useRouter();
  const [sending, setBusy] = useState(false);
  const [refreshing, startRefresh] = useTransition();
  const busy = sending || refreshing;
  const inFlight = useRef(false);
  const [feedback, setFeedback] = useState("");
  const [error, setError] = useState("");
  const [open, setOpen] = useState(0);

  async function check() {
    if (busy || inFlight.current) return;
    const body = invoiceRequestBody({ action: "check", invoiceId: props.invoiceId, reference: props.reference, revision: props.revision,
      recipient: { document: "", name: "", email: "" }, authorized: false, notIssuedElsewhere: false, amountCents: null });
    inFlight.current = true; setBusy(true); setError(""); setFeedback("");
    try {
      const response = await fetch(gestaoPath("/api/fiscal/issuance"), { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
      const result = await response.json().catch(() => null);
      if (!response.ok || result?.ok === false) { setError(invoiceFailure(result).message); return; }
      setFeedback(result.status === "cancelled" ? "Cancelamento confirmado. Já dá para emitir uma nota nova, que só sai com a sua confirmação."
        : result.status === "issued" ? "Emissão confirmada no portal nacional."
        : "Consulta concluída: o portal nacional não mostra cancelamento desta nota. Nada foi alterado.");
      if (result.status !== "no_cancellation") startRefresh(() => router.refresh());
    } catch {
      setError("Falha de comunicação. Atualize a página e confira a situação antes de continuar.");
    } finally {
      inFlight.current = false; setBusy(false);
    }
  }

  const messages = <>
    {error ? <InlineNotice tone="bad">{error}</InlineNotice> : null}
    {feedback ? <InlineNotice tone="ok">{feedback}</InlineNotice> : null}
  </>;
  const readOnly = !props.canWrite ? <InlineNotice>Seu acesso permite consultar. A emissão e as consultas ao portal exigem um administrador.</InlineNotice> : null;

  if (props.status === "issued") return <div className={styles.form} aria-busy={busy}>
    <div className={styles.approval}><strong>Cancelou esta nota no portal?</strong>
      <p className={styles.hint}>Consulte o cancelamento para liberar uma nota nova. Esta ação só consulta o portal nacional: não cancela nem emite notas.
        {" "}Para cancelar pelo sistema, abra a reserva e use “Cancelar nota” no cartão da hospedagem.</p>
      <div className={styles.formActions}><Button variant="secondary" icon="refresh" disabled={busy || !props.canWrite} onClick={check}>{busy ? "Consultando cancelamento…" : "Verificar cancelamento no portal"}</Button></div>
      {messages}
    </div>
    <p className={styles.hint}>Enquanto não houver cancelamento confirmado, outra emissão fica bloqueada para evitar duplicidade.</p>
    {readOnly}
  </div>;

  if (props.status === "unknown" || props.status === "submitting") return <div className={styles.form} aria-busy={busy}>
    <div className={styles.approval}><p className={styles.hint}>O envio já foi iniciado. Consulte o resultado sem reenviar a nota.</p>
      <div className={styles.formActions}><Button variant="secondary" icon="refresh" disabled={busy || !props.canWrite} onClick={check}>{busy ? "Consultando resultado…" : "Consultar resultado da emissão"}</Button></div>
      {messages}
    </div>
    {readOnly}
  </div>;

  // Sem nota, rascunho, recusada ou cancelada: a emissão abre a confirmação compartilhada.
  return <div className={styles.form} aria-busy={busy}>
    {props.status === "cancelled" && <InlineNotice tone="warn">Cancelamento confirmado no portal nacional. A nota anterior fica no histórico. A nota nova só sai com a sua confirmação.</InlineNotice>}
    {props.status === "rejected" && <InlineNotice tone="warn">O portal nacional não aceitou a nota e confirmou que ela não foi emitida. Confira os dados e emita de novo.</InlineNotice>}
    {!props.eligible && <InlineNotice tone="warn">A nota só pode ser emitida depois do check-out. Sem horário informado, ela fica liberada no dia seguinte.</InlineNotice>}
    {!props.configured && <InlineNotice tone="warn">A emissão ainda não foi ligada no servidor.</InlineNotice>}
    <div className={styles.formActions}>
      <Button variant="primary" icon="file" disabled={busy || !props.canWrite || !props.eligible || !props.configured} onClick={() => setOpen(turn => turn + 1)}
        aria-label={`Emitir a nota de hospedagem da reserva ${props.reference}`}>Emitir nota</Button>
      <span className={styles.hint}>Antes de emitir, você confere o valor e, se quiser, informa o CPF ou CNPJ de quem recebe a nota.</span>
    </div>
    {readOnly}
    {open ? <IssueConfirmation Dialog={props.Dialog} reference={props.reference} target={{ kind: "lodging" }} turn={open}
      onDone={() => { setOpen(0); startRefresh(() => router.refresh()); }} /> : null}
  </div>;
}

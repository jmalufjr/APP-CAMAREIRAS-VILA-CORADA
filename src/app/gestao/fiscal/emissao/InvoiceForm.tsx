"use client";
import { useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import type { InvoiceState, Recipient } from "@/gestao/lib/integrations/fiscal/invoice";
import { gestaoPath } from "@/gestao/lib/base-path";
import { Button, Field, InlineNotice } from "../_ui";
import { money } from "../fiscal-format";
import styles from "./emission.module.css";
import { invoiceFailure, invoiceRequestBody, type InvoiceAction } from "./invoice-request";

type Props = {
  invoiceId?: string; reference: string; revision: number; status: InvoiceState | null; recipient: Recipient;
  changed: boolean; eligible: boolean; configured: boolean; canWrite: boolean;
  /** Valor da nota mostrado nesta tela (centavos). É o que vai junto na autorização, para o servidor conferir. */
  amountCents: number | null;
};

/** Preparação e autorização da nota de hospedagem de uma reserva, na tela própria da área fiscal. */
export function InvoiceForm(props: Props) {
  const router = useRouter();
  const [recipient, setRecipient] = useState(props.recipient);
  const [authorized, setAuthorized] = useState(false);
  const [notIssuedElsewhere, setNotIssuedElsewhere] = useState(false);
  const [sending, setBusy] = useState(false);
  const [refreshing, startRefresh] = useTransition();
  const busy = sending || refreshing;
  const inFlight = useRef(false);
  const [feedback, setFeedback] = useState("");
  const [error, setError] = useState("");
  const dirty = JSON.stringify(recipient) !== JSON.stringify(props.recipient);
  const editable = !props.status || ["draft", "rejected", "cancelled"].includes(props.status);
  const amountKnown = typeof props.amountCents === "number" && props.amountCents > 0;

  async function action(action: InvoiceAction) {
    if (busy || inFlight.current) return;
    const body = invoiceRequestBody({ action, invoiceId: props.invoiceId, reference: props.reference, revision: props.revision,
      recipient, authorized, notIssuedElsewhere, amountCents: props.amountCents });
    if (!body) { setError("O valor desta nota não pôde ser conferido agora. Atualize a página antes de autorizar."); return; }
    inFlight.current = true; setBusy(true); setError(""); setFeedback("");
    try {
      const response = await fetch(gestaoPath("/api/fiscal/issuance"), { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
      const result = await response.json().catch(() => null);
      if (!response.ok || result?.ok === false) {
        const failure = invoiceFailure(result);
        setError(failure.message);
        // Valor mudou: nada foi emitido. As confirmações são desmarcadas e a tela recarrega com o valor novo.
        if (failure.amountChanged) { setAuthorized(false); setNotIssuedElsewhere(false); startRefresh(() => router.refresh()); }
        return;
      }
      if (action === "check") setFeedback(result.status === "cancelled" ? "Cancelamento confirmado. A nova preparação está liberada, sem emissão automática."
        : result.status === "issued" ? "Emissão confirmada no portal nacional."
        : "Consulta concluída: o portal nacional não mostra cancelamento desta nota. Nada foi alterado.");
      if (action !== "check" || result.status !== "no_cancellation") startRefresh(() => router.refresh());
      setAuthorized(false); setNotIssuedElsewhere(false);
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

  if (props.status === "issued") return <div className={styles.form} aria-busy={busy}>
    <div className={styles.approval}><strong>Cancelou esta nota no portal?</strong>
      <p className={styles.hint}>Consulte o cancelamento para liberar uma nova preparação. Esta ação só consulta o portal nacional: não cancela nem emite notas.</p>
      <div className={styles.formActions}><Button variant="secondary" icon="refresh" disabled={busy || !props.canWrite} onClick={() => action("check")}>{busy ? "Consultando cancelamento…" : "Verificar cancelamento no portal"}</Button></div>
      {!props.canWrite && <p className={styles.hint}>A consulta exige acesso de administrador.</p>}
      {messages}
    </div>
    <p className={styles.hint}>Enquanto não houver cancelamento confirmado, outra emissão fica bloqueada para evitar duplicidade.</p>
  </div>;

  return <div className={styles.form} aria-busy={busy}>
    {props.status === "cancelled" && <InlineNotice tone="warn">Cancelamento confirmado no portal nacional. A nota anterior permanece no histórico. Salvar uma nova preparação reserva um novo número de envio; nenhuma emissão será automática.</InlineNotice>}
    {editable && <>
      <div className={styles.formHead}><strong>Quem recebe a nota <small>(opcional)</small></strong>
        <p className={styles.hint}>Para a nota sair no nome de uma pessoa ou empresa, preencha CPF ou CNPJ e nome. Para sair sem identificação, deixe todos os campos vazios.</p></div>
      <div className={styles.fields}>
        <Field label="CPF ou CNPJ"><input autoComplete="off" inputMode="numeric" maxLength={18} disabled={!props.canWrite || busy} value={recipient.document} onChange={e => setRecipient({ ...recipient, document: e.target.value })} /></Field>
        <Field label="Nome ou razão social"><input autoComplete="off" maxLength={150} disabled={!props.canWrite || busy} value={recipient.name} onChange={e => setRecipient({ ...recipient, name: e.target.value })} /></Field>
        <Field label="E-mail" hint="opcional"><input type="email" autoComplete="off" maxLength={80} disabled={!props.canWrite || busy} value={recipient.email} onChange={e => setRecipient({ ...recipient, email: e.target.value })} /></Field>
      </div>
      {props.changed && <InlineNotice tone="warn">Os dados da reserva mudaram desde a preparação. Revise e salve novamente antes de autorizar.</InlineNotice>}
      <div className={styles.formActions}>
        <Button variant="secondary" disabled={busy || !props.canWrite} onClick={() => action("prepare")}>{busy ? "Processando…" : props.status === "cancelled" ? "Preparar nova nota" : "Salvar preparação"}</Button>
        <span className={styles.hint}>Salvar não emite a nota.</span>
      </div>
    </>}
    {!props.eligible && <InlineNotice tone="warn">Emissão bloqueada até o check-out. Sem horário informado, a liberação ocorre no dia seguinte.</InlineNotice>}
    {!props.configured && <InlineNotice tone="warn">A emissão ainda não foi ligada no servidor. Você pode revisar e preparar os dados.</InlineNotice>}
    {props.status === "draft" && <div className={styles.approval}>
      <strong>Autorizar a emissão{amountKnown ? ` · valor da nota ${money(props.amountCents)}` : ""}</strong>
      <label className={styles.check}><input type="checkbox" checked={notIssuedElsewhere} onChange={e => setNotIssuedElsewhere(e.target.checked)} disabled={busy || !props.canWrite} /><span>Confirmei que não existe outra nota ativa para esta estadia, no portal ou em outro sistema.</span></label>
      <label className={styles.check}><input type="checkbox" checked={authorized} onChange={e => setAuthorized(e.target.checked)} disabled={busy || !props.canWrite} /><span>Conferi quem recebe a nota e o valor{amountKnown ? ` de ${money(props.amountCents)}` : ""}, e autorizo a emissão desta nota de hospedagem, com valor fiscal.</span></label>
      <div className={styles.formActions}><Button variant="primary" disabled={busy || !props.canWrite || !props.eligible || !props.configured || props.changed || dirty || !authorized || !notIssuedElsewhere || !amountKnown} onClick={() => action("authorize")}>{busy ? "Consultando a emissão…" : "Autorizar e emitir a nota"}</Button></div>
      {dirty && <p className={styles.hint}>Salve as alterações de quem recebe a nota antes de autorizar.</p>}
      {!amountKnown && <p className={styles.hint}>O valor desta nota não pôde ser conferido agora. Atualize a página antes de autorizar.</p>}
      <p className={styles.hint}>Se o valor da reserva mudar entre a conferência e o envio, a nota não é emitida e esta tela pede a confirmação de novo com o valor atualizado.</p>
    </div>}
    {(props.status === "unknown" || props.status === "submitting") && <div className={styles.approval}><p className={styles.hint}>O envio já foi iniciado. Consulte o resultado sem reenviar a nota.</p>
      <div className={styles.formActions}><Button variant="secondary" icon="refresh" disabled={busy || !props.canWrite} onClick={() => action("check")}>{busy ? "Consultando resultado…" : "Consultar resultado da emissão"}</Button></div></div>}
    {props.status === "rejected" && <InlineNotice tone="warn">O portal nacional não aceitou a nota e confirmou que ela não foi emitida. Revise os dados e salve a preparação para autorizar uma nova tentativa.</InlineNotice>}
    {!props.canWrite && <InlineNotice>Seu acesso permite consultar. A autorização de emissão exige um administrador.</InlineNotice>}
    {messages}
  </div>;
}

"use client";
import { useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import type { InvoiceState, Recipient } from "@/gestao/lib/integrations/fiscal/invoice";
import styles from "./issuance.module.css";
import { gestaoPath } from "@/gestao/lib/base-path";
type Props = { invoiceId?:string; reference: string; revision: number; status: InvoiceState | null; recipient: Recipient; changed: boolean; eligible: boolean; configured: boolean; canWrite: boolean };
export function InvoiceForm(props: Props) {
  const router = useRouter(); const [recipient,setRecipient] = useState(props.recipient);
  const [authorized,setAuthorized] = useState(false); const [notIssuedElsewhere,setNotIssuedElsewhere] = useState(false);
  const [sending,setBusy] = useState(false); const [refreshing,startRefresh]=useTransition(); const busy=sending||refreshing;
  const inFlight=useRef(false);const [feedback,setFeedback]=useState(""); const [error,setError] = useState("");
  const dirty = JSON.stringify(recipient)!==JSON.stringify(props.recipient);
  const editable = !props.status || ["draft","rejected","cancelled"].includes(props.status);
  async function action(action: "prepare"|"authorize"|"check") {
    if (busy||inFlight.current) return;
    inFlight.current=true;setBusy(true);setError("");setFeedback("");
    try {
      const response = await fetch(gestaoPath("/api/fiscal/issuance"),{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({action,invoiceId:props.invoiceId,reference:props.reference,revision:props.revision,recipient,authorized,notIssuedElsewhere})});
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || "Não foi possível concluir.");
      if(action==="check")setFeedback(result.status==="cancelled"?"Cancelamento confirmado. A nova preparação está liberada, sem emissão automática.":result.status==="issued"?"Emissão confirmada no portal nacional.":"Consulta concluída: o portal nacional não mostra cancelamento desta nota. Nada foi alterado.");
      if(action!=="check"||result.status!=="no_cancellation")startRefresh(()=>router.refresh());
      setAuthorized(false);setNotIssuedElsewhere(false);
    } catch(error) { setError(error instanceof Error ? error.message : "Falha de comunicação. Atualize a página e confira a situação antes de continuar."); }
    finally {inFlight.current=false;setBusy(false);}
  }
  if (props.status==="issued") return <div className={styles.form} aria-busy={busy}>
    <div className={styles.approval}><strong>Cancelou esta nota no portal?</strong><p className={styles.hint}>Consulte o cancelamento para liberar uma nova preparação. Esta ação só consulta o portal nacional: não cancela nem emite notas.</p>
      <div><button className={styles.secondary} type="button" disabled={busy||!props.canWrite} onClick={()=>action("check")}>{busy?"Consultando cancelamento…":"Verificar cancelamento no portal"}</button></div>
      {!props.canWrite&&<p className={styles.hint}>A atualização exige acesso de administrador.</p>}
      {feedback&&<p role="status" className={styles.success}>{feedback}</p>}{error&&<p role="alert" className={styles.error}>{error}</p>}
    </div><p className={styles.hint}>Enquanto não houver cancelamento confirmado, outra emissão fica bloqueada para evitar duplicidade.</p></div>;
  return <div className={styles.form} aria-busy={busy}>
    {props.status==="cancelled"&&<p className={styles.notice}>Cancelamento confirmado no portal nacional. A nota anterior permanece no histórico. Salvar uma nova preparação reserva um novo número de envio; nenhuma emissão será automática.</p>}
    {editable && <><div><strong>Tomador da nota <small>(opcional)</small></strong><p className={styles.hint}>Para identificar o tomador, preencha CPF ou CNPJ e nome. Sem identificação, deixe todos os campos vazios.</p></div>
      <div className={styles.fields}>
        <label>CPF ou CNPJ<input autoComplete="off" inputMode="numeric" maxLength={18} disabled={!props.canWrite||busy} value={recipient.document} onChange={e=>setRecipient({...recipient,document:e.target.value})}/></label>
        <label>Nome ou razão social<input autoComplete="off" maxLength={150} disabled={!props.canWrite||busy} value={recipient.name} onChange={e=>setRecipient({...recipient,name:e.target.value})}/></label>
        <label>E-mail (opcional)<input type="email" autoComplete="off" maxLength={80} disabled={!props.canWrite||busy} value={recipient.email} onChange={e=>setRecipient({...recipient,email:e.target.value})}/></label>
      </div>
      {props.changed && <p className={styles.notice}>Os dados da reserva mudaram desde a preparação. Revise e salve novamente antes de autorizar.</p>}
      <div className={styles.actions}><button className={styles.secondary} type="button" disabled={busy||!props.canWrite} onClick={()=>action("prepare")}>{busy ? "Processando…" : props.status==="cancelled"?"Preparar nova nota":"Salvar preparação"}</button><span className={styles.hint}>Salvar não emite a nota.</span></div>
    </>}
    {!props.eligible && <p className={styles.notice}>Emissão bloqueada até o check-out. Sem horário informado, a liberação ocorre no dia seguinte.</p>}
    {!props.configured && <p className={styles.notice}>Emissão ainda não habilitada no servidor. Você pode revisar e preparar os dados.</p>}
    {props.status==="draft" && <div className={styles.approval}>
      <strong>Autorizar emissão em produção</strong>
      <label><input type="checkbox" checked={notIssuedElsewhere} onChange={e=>setNotIssuedElsewhere(e.target.checked)} disabled={busy||!props.canWrite}/>Confirmei que não existe outra nota ativa para esta estadia, no portal ou em outro sistema.</label>
      <label><input type="checkbox" checked={authorized} onChange={e=>setAuthorized(e.target.checked)} disabled={busy||!props.canWrite}/>Conferi o tomador e o total da estadia e autorizo a emissão desta NFS-e, com validade fiscal.</label>
      <div><button type="button" className={styles.button} disabled={busy||!props.canWrite||!props.eligible||!props.configured||props.changed||dirty||!authorized||!notIssuedElsewhere} onClick={()=>action("authorize")}>{busy ? "Consultando a emissão…" : "Autorizar e emitir NFS-e"}</button></div>
      {dirty && <p className={styles.hint}>Salve as alterações do tomador antes de autorizar.</p>}
    </div>}
    {(props.status==="unknown"||props.status==="submitting") && <div className={styles.approval}><p className={styles.hint}>O envio já foi iniciado. Consulte o resultado sem reenviar a nota.</p><button type="button" className={styles.secondary} disabled={busy||!props.canWrite} onClick={()=>action("check")}>{busy?"Consultando resultado…":"Consultar resultado da emissão"}</button></div>}
    {props.status==="rejected" && <p className={styles.notice}>O portal nacional recusou a nota e confirmou que ela não foi emitida. Revise os dados e salve a preparação para autorizar uma nova tentativa.</p>}
    {!props.canWrite && <p className={styles.notice}>Seu acesso permite consultar. A autorização de emissão exige um administrador.</p>}
    {error && <p className={styles.error} role="alert">{error}</p>}
    {feedback && <p className={styles.success} role="status">{feedback}</p>}
  </div>;
}

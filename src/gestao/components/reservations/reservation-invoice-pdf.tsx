"use client";
import { useEffect, useRef, useState } from "react";
import styles from "./reservation-invoice-pdf.module.css";
import { gestaoPath } from "@/gestao/lib/base-path";

type PdfKind="nfse"|"nfce";
const documents:Record<PdfKind,{name:string;file:string;endpoint:(id:string,number:string|null)=>string}>={
  // Nota de hospedagem: o número acompanha o pedido para abrir exatamente a nota mostrada, mesmo após nova preparação.
  nfse:{name:"NFS-e",file:"nfse",endpoint:(id,number)=>`/api/reservations/invoices/${encodeURIComponent(id)}/pdf${number?`?number=${encodeURIComponent(number)}`:""}`},
  // Nota de consumo: o id já identifica uma única tentativa de emissão.
  nfce:{name:"NFC-e",file:"nfce",endpoint:id=>`/api/fiscal/nfce/${encodeURIComponent(id)}/pdf`},
};

/** Botão que abre o PDF da nota num diálogo. kind escolhe a nota de hospedagem (padrão) ou a de consumo. */
export function ReservationInvoicePdf({id,number,cancelled=false,kind="nfse",label,test=false,quiet=false,triggerClassName}:{id:string;number:string|null;cancelled?:boolean;kind?:PdfKind;
  /** Texto do botão; por padrão "Ver nota fiscal" ou "Ver nota cancelada". */ label?:string;
  /** Nota de teste (homologação): o aviso acompanha o documento. */ test?:boolean;
  /** Botão com contorno, para ficar ao lado de outras ações. */ quiet?:boolean;
  /** Classe do botão quando a tela de origem tem o seu próprio desenho de botão (substitui o desenho padrão). */ triggerClassName?:string}) {
  const dialog=useRef<HTMLDialogElement>(null);
  const trigger=useRef<HTMLButtonElement>(null);
  const controller=useRef<AbortController|null>(null);
  const objectUrl=useRef<string|null>(null);
  const [url,setUrl]=useState<string|null>(null);
  const [error,setError]=useState(false);
  const [loading,setLoading]=useState(false);
  const doc=documents[kind];
  const endpoint=gestaoPath(doc.endpoint(id,number));
  function release(){
    controller.current?.abort();controller.current=null;
    if(objectUrl.current)URL.revokeObjectURL(objectUrl.current);
    objectUrl.current=null;
  }
  useEffect(()=>()=>release(),[]);
  async function load(){
    release();setUrl(null);setError(false);setLoading(true);
    const request=new AbortController();controller.current=request;
    const timer=setTimeout(()=>request.abort("timeout"),25000);
    try{
      const response=await fetch(endpoint,{signal:request.signal,cache:"no-store"});
      if(!response.ok||!response.headers.get("content-type")?.includes("application/pdf"))throw new Error("PDF_UNAVAILABLE");
      const blob=await response.blob();
      if(blob.size>8_000_000||blob.size<100)throw new Error("PDF_INVALID");
      if(request.signal.aborted)return;
      objectUrl.current=URL.createObjectURL(blob);setUrl(objectUrl.current);
    }catch{
      if(!request.signal.aborted||request.signal.reason==="timeout")setError(true);
    }finally{
      clearTimeout(timer);
      if(controller.current===request)setLoading(false);
    }
  }
  function open(){dialog.current?.showModal();void load();}
  function close(){dialog.current?.close();}
  return <>
    <button ref={trigger} className={triggerClassName??`${styles.trigger} ${quiet?styles.quiet:""}`} type="button" onClick={open}>
      <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><path d="M14 2v6h6M8 13h8M8 17h6"/></svg>
      {label??(cancelled?"Ver nota cancelada":"Ver nota fiscal")}
    </button>
    <dialog ref={dialog} className={styles.dialog} aria-label={`PDF da ${doc.name} ${number??"emitida"}`}
      onClose={()=>{release();setUrl(null);setLoading(false);setError(false);trigger.current?.focus();}}>
      <header className={styles.header}>
        <div><span>Documento fiscal</span><h2>{doc.name} {number}</h2></div>
        <div className={styles.actions}>
          {url&&<a href={url} download={`${doc.file}-${number??"reserva"}.pdf`}>Baixar PDF</a>}
          <button type="button" onClick={close} autoFocus aria-label="Fechar nota fiscal">Fechar <span aria-hidden="true">×</span></button>
        </div>
      </header>
      {test&&<p className={styles.warning}>Nota de teste — sem valor fiscal.</p>}
      {cancelled&&<p className={styles.warning}>Nota cancelada. Documento disponível apenas para consulta do histórico.</p>}
      <div className={styles.body} aria-busy={loading}>
        {loading&&<div className={styles.placeholder} role="status"><span className={styles.spinner} aria-hidden="true"/>Preparando PDF…</div>}
        {error&&<div className={styles.placeholder} role="alert"><p>Não foi possível abrir o PDF agora.</p><button type="button" onClick={()=>void load()}>Tentar novamente</button><small>Isso não altera nem emite outra nota.</small></div>}
        {url&&<iframe title={`Documento auxiliar da ${doc.name} ${number??""}`.trim()} src={`${url}#view=FitH&navpanes=0`}/>}
      </div>
      <footer className={styles.footer}>{url?<><span>PDF gerado a partir do XML autorizado.</span><a href={url} target="_blank" rel="noopener noreferrer">Abrir em outra aba</a></>:<span>A visualização não altera a nota fiscal.</span>}</footer>
    </dialog>
  </>;
}

import Link from "next/link";
import { ReservationInvoicePdf } from "@/gestao/components/reservations/reservation-invoice-pdf";
import type { getInvoiceArchive } from "@/gestao/lib/integrations/fiscal/invoice-archive.server";
import { getIssuedInvoiceParticipants } from "@/gestao/lib/integrations/fiscal/invoice-archive.server";
import { InvoiceParties } from "./invoice-parties";
import styles from "./fiscal-notes.module.css";
import { gestaoPath } from "@/gestao/lib/base-path";

type Archive=Awaited<ReturnType<typeof getInvoiceArchive>>;
export async function IssuedArchive({archive,filter,page:requestedPage=1}:{archive:Archive;filter?:string;page?:number}) {
  if(archive.state!=="ready")return <section className={styles.notice} role="status"><div><h2>Não foi possível consultar as emissões</h2><p>Os registros fiscais estão indisponíveis. Tente novamente; isso não significa ausência de notas.</p></div></section>;
  const rows=archive.entries.filter(e=>filter==="cancelled"?e.status==="cancelled":filter==="issued"?e.status==="issued":true);
  const pageCount=Math.max(1,Math.ceil(rows.length/50));const page=Number.isSafeInteger(requestedPage)?Math.min(pageCount,Math.max(1,requestedPage)):1;
  const visible=rows.slice((page-1)*50,page*50);
  const participants=await getIssuedInvoiceParticipants(visible);
  const href=(p:number)=>gestaoPath(`/fiscal/notas?${new URLSearchParams({situacao:filter??"all",pagina:String(p)})}`);
  return <>
    <nav className={styles.tabs} aria-label="Situação das notas emitidas pelo sistema">
      {[{key:"all",label:"Todas",count:archive.entries.length},{key:"issued",label:"Emitidas",count:archive.counts.issued},{key:"cancelled",label:"Canceladas",count:archive.counts.cancelled}].map(tab=><Link key={tab.key} href={gestaoPath(`/fiscal/notas?situacao=${tab.key}`)} className={(filter??"all")===tab.key?styles.activeTab:""} aria-current={(filter??"all")===tab.key?"page":undefined}><span>{tab.label}</span><strong>{tab.count}</strong></Link>)}
    </nav>
    <section className={styles.ledger} aria-labelledby="issued-archive-title">
      <div className={styles.ledgerHeading}><div><p>Arquivo de emissão · SEFIN</p><h2 id="issued-archive-title">Notas da Vila Corada</h2></div><Link className={styles.textAction} href={gestaoPath("/fiscal/emissao")}>Reservas e novas emissões</Link></div>
      {rows.length?<ul className={styles.entries}>{visible.map(entry=><li key={`${entry.invoice_id}:${entry.dps_number}`}>
        <div className={styles.entryType}><span className={entry.status==="cancelled"?styles.eventMarker:styles.noteMarker} aria-hidden="true"/><div><strong>NFS-e {entry.number}</strong><small>{entry.status==="cancelled"?"Cancelamento confirmado":"Emissão confirmada"}</small></div></div>
        <div className={styles.entryMeta}><span>Valor fiscal</span><strong>{new Intl.NumberFormat("pt-BR",{style:"currency",currency:"BRL"}).format(entry.amount_cents/100)}</strong></div>
        <div className={styles.entryMeta}><span>{entry.status==="cancelled"?"Cancelamento registrado":"Emissão registrada"}</span><strong>{new Intl.DateTimeFormat("pt-BR",{dateStyle:"short",timeStyle:"short",timeZone:"America/Fortaleza"}).format(new Date(entry.created_at))}</strong></div>
        <div className={styles.documentAction}><ReservationInvoicePdf id={entry.invoice_id} number={entry.number} cancelled={entry.status==="cancelled"}/>{!entry.current&&<span>Nota anterior · histórico preservado</span>}</div>
        <InvoiceParties participants={participants.get(entry.id)??null}/>
      </li>)}</ul>:<div className={styles.empty}><strong>Nenhuma nota nesta situação.</strong><p>As emissões confirmadas por este sistema aparecem aqui. Notas de serviço externas ficam na consulta ADN.</p></div>}
      {pageCount>1&&<nav className={styles.pagination} aria-label="Paginação das emissões"><span>Página {page} de {pageCount}</span><div>{page>1&&<Link href={href(page-1)}>Anterior</Link>}{page<pageCount&&<Link href={href(page+1)}>Próxima</Link>}</div></nav>}
    </section>
    <p className={styles.footerNote}>Canceladas permanecem no histórico e não contam como notas ativas. Preparações ou envios pendentes: {archive.counts.pending}. Cancelamentos no portal precisam ser consultados na página da respectiva emissão.</p>
  </>;
}

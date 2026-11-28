import type { Metadata } from "next";
import Link from "next/link";
import { cookies } from "next/headers";
import { SESSION_COOKIE, getSessionIdentity } from "@/gestao/lib/auth/session-auth.server";
import { canStartFiscalSync } from "@/gestao/lib/integrations/fiscal/fiscal-auth.server";
import { getInvoiceEditor, issuanceConfigured, listInvoices } from "@/gestao/lib/integrations/fiscal/invoice.server";
import { invoiceCheckoutPassed, invoiceLabel } from "@/gestao/lib/integrations/fiscal/invoice";
import { getStaysHospitalitySnapshotForPage, getVisiblePrimaryGuestNames } from "@/gestao/lib/integrations/stays/stays-hospitality.server";
import { listReservationCardReadModels } from "@/gestao/lib/finance/manual-reservation-transactions.server";
import { listVisibleStayCharges } from "@/gestao/lib/finance/receipt-distributions.server";
import { listPriceBooks } from "@/gestao/lib/finance/reservation-pricing.server";
import { reservationFinancialSnapshot } from "@/gestao/lib/finance/reservation-financial-snapshot";
import { InvoiceForm } from "./InvoiceForm";
import styles from "./issuance.module.css";
import { gestaoPath } from "@/gestao/lib/base-path";
export const dynamic = "force-dynamic";
export const metadata: Metadata = {title:"Emissão de NFS-e · Vila Corada"};
const money = (value:number) => new Intl.NumberFormat("pt-BR",{style:"currency",currency:"BRL"}).format(value/100);
const date = (value:string) => value.split("-").reverse().join("/");
type Search = {reserva?:string;q?:string;status?:string;page?:string};
async function SelectedInvoice({reference}:{reference:string}) {
  const editor = await getInvoiceEditor(reference).catch(()=>null);
  if (!editor) return <section className={styles.notice}>Não foi possível conferir todos os valores desta reserva. Nenhuma emissão foi iniciada. Atualize a página para tentar novamente.</section>;
  const {current,invoice,recipient,changed}=editor;
  const identity=getSessionIdentity((await cookies()).get(SESSION_COOKIE)?.value,process.env.APP_SESSION_SECRET);
  const canWrite=await canStartFiscalSync(identity);
  return <section className={styles.panel} id="preparacao">
    <div className={styles.panelHeader}><div><span className={styles.kicker}>Preparação e autorização</span><h2>Reserva {reference}</h2><p className={styles.hint}>Estadia de {date(current.reservation.checkInDate)} a {date(current.reservation.checkOutDate)}</p></div><Link className={styles.secondary} href={gestaoPath(`/reservas/${encodeURIComponent(reference)}`)}>Ver reserva</Link></div>
    <dl className={styles.composition}>
      <div><dt>Hospedagem</dt><dd>{money(current.financial.split.lodgingCents)}</dd></div>
      <div><dt>Extras</dt><dd>{money(current.financial.summary.extrasCents)}</dd></div>
      <div><dt>Consumo</dt><dd>{money(current.financial.summary.consumptionCents)}</dd></div>
      <div><dt>Total da estadia</dt><dd>{money(current.financial.summary.totalCents)}</dd></div>
    </dl>
    <p className={styles.hint}>Comissão de OTA não é descontada do valor da nota. A competência será a data do check-out.</p>
    {invoice?.status==="draft"&&<p className={styles.success} role="status">Preparação salva. Confira os dados abaixo e autorize somente quando estiver tudo correto.</p>}
    {invoice?.status === "issued" && <p className={invoice.scope!=="total" || invoice.amount_cents!==current.financial.summary.totalCents ? styles.notice:styles.success}>NFS-e {invoice.number} emitida · valor fiscal {money(invoice.amount_cents)}.{invoice.scope!=="total" || invoice.amount_cents!==current.financial.summary.totalCents ? " A nota existente não cobre o total atual da estadia. Confira a diferença; este fluxo bloqueia a emissão duplicada." : ""}</p>}
    <InvoiceForm key={`${reference}:${invoice?.revision??0}`} invoiceId={invoice?.id} reference={reference} revision={invoice?.revision??0} status={invoice?.status??null} recipient={recipient} changed={changed} eligible={invoiceCheckoutPassed(current.reservation.checkOutDate,current.reservation.checkOutTime)} configured={issuanceConfigured()} canWrite={canWrite}/>
    {editor.history.length>0&&<details><summary>Histórico fiscal da reserva</summary>{editor.history.map((event,index)=><p className={styles.hint} key={index}>NFS-e {event.number} · {event.status==="cancelled"?"Cancelada":"Emitida"} · {new Date(event.created_at).toLocaleDateString("pt-BR",{timeZone:"America/Fortaleza"})}</p>)}</details>}
  </section>;
}
export default async function FiscalIssuancePage({searchParams}:{searchParams:Promise<Search>}) {
  const search=await searchParams;
  if (search.reserva) return <main className={styles.workspace}>
    <header className={styles.heading}><Link className={styles.secondary} href={gestaoPath("/fiscal/emissao")}>Todas as notas e reservas</Link><h1>Gerar nota fiscal</h1><p>Revise a reserva antes de autorizar. Nenhuma emissão é automática.</p></header>
    <SelectedInvoice reference={search.reserva}/>
  </main>;
  const [source,store]=await Promise.all([getStaysHospitalitySnapshotForPage(),listInvoices()]);
  const normalized=(search.q??"").normalize("NFD").replace(/[\u0300-\u036f]/g,"").toLowerCase().trim();
  const reservations=source.state === "connected" ? source.reservations : [];
  const exactReference=normalized && reservations.some(r=>r.reference.toLowerCase()===normalized);
  const namesStore=normalized && !exactReference ? await listReservationCardReadModels(reservations.filter(r=>!r.primaryGuestName).map(r=>r.externalId)) : null;
  const missingSearchNames=normalized && !exactReference ? reservations.filter(r=>!r.primaryGuestName&&!namesStore?.guestNames.get(r.externalId)) : [];
  const fetchedSearchNames=missingSearchNames.length ? await getVisiblePrimaryGuestNames(missingSearchNames) : new Map<string,string>();
  const nameFor=(r:typeof reservations[number])=>r.primaryGuestName??namesStore?.guestNames.get(r.externalId)??fetchedSearchNames.get(r.externalId);
  const filtered=reservations.filter(r=> {
    const issued=store.invoices.get(r.externalId)?.status==="issued";
    return (search.status!=="issued"||issued) && (search.status!=="pending"||!issued)
      && (!normalized||(exactReference ? r.reference.toLowerCase()===normalized : `${r.reference} ${nameFor(r)??""}`.normalize("NFD").replace(/[\u0300-\u036f]/g,"").toLowerCase().includes(normalized)));
  }).sort((a,b)=>b.checkOutDate.localeCompare(a.checkOutDate)||a.reference.localeCompare(b.reference));
  const pageCount=Math.max(1,Math.ceil(filtered.length/50)); const parsedPage=Number(search.page??1);
  const page=Number.isSafeInteger(parsedPage)?Math.max(1,Math.min(parsedPage,pageCount)):1;
  const visible=filtered.slice((page-1)*50,page*50); const ids=visible.map(r=>r.externalId);
  const [charges,prices,names]=await Promise.all([listVisibleStayCharges(ids),listPriceBooks(ids),listReservationCardReadModels(ids)]);
  const missingNames=visible.filter(r=>!nameFor(r)&&!names.guestNames.get(r.externalId));
  const fetched=missingNames.length ? await getVisiblePrimaryGuestNames(missingNames) : new Map<string,string>();
  const href=(target:number)=>gestaoPath(`/fiscal/emissao?${new URLSearchParams({q:search.q??"",status:search.status??"",page:String(target)})}`);
  return <main className={styles.workspace}>
    <header className={styles.heading}><span className={styles.kicker}>Fiscal · Reservas</span><h1>Notas da hospedagem</h1><p>Confira os valores, identifique o tomador e autorize a emissão. Nenhuma nota é gerada automaticamente.</p></header>
    {!store.available || source.state!=="connected" ? <p className={styles.notice}>A consulta fiscal ou de reservas está indisponível. Não é possível afirmar quais reservas já têm nota.</p> : <>
      <form className={styles.filters} method="get"><label>Buscar reserva ou hóspede<input type="search" name="q" defaultValue={search.q} placeholder="Nome ou código da reserva"/></label><label>Situação fiscal<select name="status" defaultValue={search.status??""}><option value="">Todas as reservas</option><option value="pending">Sem emissão confirmada</option><option value="issued">Notas emitidas</option></select></label><button className={styles.button}>Filtrar</button></form>
      <p className={styles.hint}>{filtered.length} reservas · “Sem nota vinculada” considera os registros deste sistema. Antes de emitir, confira notas geradas por fora.</p>
      <div className={styles.tableWrap}><table className={styles.table}><thead><tr><th>Reserva / hóspede</th><th>Estadia</th><th>Total da estadia</th><th>Nota fiscal</th><th>Ação</th></tr></thead><tbody>
        {visible.map(r=>{const invoice=store.invoices.get(r.externalId);const financial=reservationFinancialSnapshot(r,charges.charges.get(r.externalId)??[],[],prices,charges.state==="connected");const available=financial.pricesAvailable&&financial.chargesAvailable&&!financial.stale&&r.currency==="BRL";return <tr key={r.externalId}>
          <td data-label="Reserva / hóspede"><strong>{nameFor(r)??names.guestNames.get(r.externalId)??fetched.get(r.externalId)??"Nome indisponível na origem"}</strong><small>Reserva {r.reference}</small></td>
          <td data-label="Estadia">{date(r.checkInDate)} → {date(r.checkOutDate)}<small>{invoiceCheckoutPassed(r.checkOutDate,r.checkOutTime)?"Após o check-out":"Emissão aguardando check-out"}</small></td>
          <td data-label="Total da estadia"><strong>{available?money(financial.summary.totalCents):"A conferir"}</strong><small>Hospedagem + extras + consumo</small></td>
          <td data-label="Nota fiscal"><span className={`${styles.badge} ${invoice?.status==="issued"?styles.issued:""}`}>{invoiceLabel(invoice,true,available?financial.summary.totalCents:undefined)}</span>{invoice?.status==="issued"&&<small>Valor emitido: {money(invoice.amount_cents)}</small>}</td>
          <td><Link href={gestaoPath(`/fiscal/emissao?reserva=${encodeURIComponent(r.reference)}#preparacao`)}>{invoice?.status==="issued"?"Ver emissão":"Preparar nota"}</Link></td>
        </tr>;})}
        {!visible.length&&<tr><td colSpan={5}>Nenhuma reserva encontrada. Ajuste os filtros.</td></tr>}
      </tbody></table></div>
      <nav className={styles.pagination} aria-label="Paginação fiscal">{page>1?<Link href={href(page-1)}>Anterior</Link>:<span/>}<span>Página {page} de {pageCount}</span>{page<pageCount?<Link href={href(page+1)}>Próxima</Link>:<span/>}</nav>
    </>}
  </main>;
}

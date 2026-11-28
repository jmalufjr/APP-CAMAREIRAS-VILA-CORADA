import type { InvoiceSummary } from "./invoice";

export type InvoiceArchiveEvent = { id:number; invoice_id:string; dps_number:number; revision:number; number:string; status:"issued"|"cancelled"; amount_cents:number; created_at:string };
export type InvoiceArchiveEntry = InvoiceArchiveEvent & { current:boolean };
/** One document per DPS, not one row per audit transition. Cancelled originals survive re-preparation. */
export function summarizeInvoiceArchive(invoices:InvoiceSummary[], events:InvoiceArchiveEvent[]) {
  const current=new Map(invoices.map(row=>[row.id,row]));
  const documents=new Map<string,InvoiceArchiveEvent>();
  for(const event of events){
    const key=`${event.invoice_id}:${event.dps_number}`;
    if(!documents.has(key)||documents.get(key)!.revision<event.revision)documents.set(key,event);
  }
  const entries:InvoiceArchiveEntry[]=[...documents.values()].map(event=>({...event,
    current:current.get(event.invoice_id)?.number===event.number&&current.get(event.invoice_id)?.status===event.status,
  })).sort((a,b)=>b.created_at.localeCompare(a.created_at)||b.revision-a.revision);
  return {entries,counts:{issued:entries.filter(e=>e.status==="issued").length,cancelled:entries.filter(e=>e.status==="cancelled").length,
    pending:invoices.filter(e=>["draft","rejected","unknown","submitting"].includes(e.status)).length},lastUpdatedAt:entries[0]?.created_at??null};
}

export function siegCoverageSummary(rows:readonly {period:string;cutoff_date:string;source_rows:number;imported_rows:number}[]) {
  return {months:new Set(rows.map(r=>r.period)).size,matched:rows.filter(r=>r.source_rows===r.imported_rows).length,
    cutoff:rows.map(r=>r.cutoff_date).sort().at(-1)??null,completeExport:rows.length>0&&rows.every(r=>r.source_rows===r.imported_rows)};
}

import "server-only";
import { createClient } from "@supabase/supabase-js";
import { archivedInvoiceParticipants, issuanceConfigured, listInvoices } from "./invoice.server";
import { summarizeInvoiceArchive, type InvoiceArchiveEntry, type InvoiceArchiveEvent } from "./invoice-archive";
import type { InvoiceParticipants } from "./invoice-participants";
export { adnCollectionConfigured } from "./adn-config.server";

/** Fiscal metadata only; never decrypts a document or calls Stays/SEFIN to build a list. */
export async function getInvoiceArchive() {
  const configured=issuanceConfigured();
  if(!process.env.SUPABASE_URL||!process.env.SUPABASE_SERVICE_ROLE_KEY)return {state:"unavailable" as const,configured};
  try {
    const db=createClient(process.env.SUPABASE_URL,process.env.SUPABASE_SERVICE_ROLE_KEY,{db: { schema: "gestao" }, auth:{persistSession:false,autoRefreshToken:false}});
    const {data:property,error}=await db.from("properties").select("id").eq("name","Vila Corada").single();
    if(error||!property)throw new Error("FISCAL_UNAVAILABLE");
    const store=await listInvoices();if(!store.available)throw new Error("FISCAL_UNAVAILABLE");
    const events:InvoiceArchiveEvent[]=[];
    for(let offset=0;;offset+=500){
      const result=await db.from("reservation_invoice_events").select("id,invoice_id,dps_number,revision,number,status,amount_cents,created_at")
        .eq("property_id",property.id).in("status",["issued","cancelled"]).order("id").range(offset,offset+499);
      if(result.error||!result.data)throw new Error("FISCAL_UNAVAILABLE");
      events.push(...result.data as InvoiceArchiveEvent[]);
      if(result.data.length<500)break;
    }
    return {state:"ready" as const,configured,...summarizeInvoiceArchive([...store.invoices.values()],events)};
  }catch{return {state:"unavailable" as const,configured};}
}

/** Only the visible notes are decrypted, using their own immutable event snapshots. */
export async function getIssuedInvoiceParticipants(entries: readonly InvoiceArchiveEntry[]): Promise<Map<number,InvoiceParticipants>> {
  const participants = new Map<number,InvoiceParticipants>();
  if (!entries.length || entries.length > 50 || !process.env.SUPABASE_URL || !process.env.SUPABASE_SERVICE_ROLE_KEY) return participants;
  try {
    const db = createClient(process.env.SUPABASE_URL,process.env.SUPABASE_SERVICE_ROLE_KEY,
      {db: { schema: "gestao" }, auth:{persistSession:false,autoRefreshToken:false}});
    const {data:property,error:propertyError} = await db.from("properties").select("id").eq("name","Vila Corada").single();
    if(propertyError||!property) return participants;
    const [events,invoices] = await Promise.all([
      db.from("reservation_invoice_events").select("id,invoice_id,sealed_payload")
        .eq("property_id",property.id).in("id",entries.map(entry=>entry.id)),
      db.from("reservation_invoices").select("id,reservation_external_id")
        .eq("property_id",property.id).in("id",[...new Set(entries.map(entry=>entry.invoice_id))]),
    ]);
    if(events.error||invoices.error||!events.data||!invoices.data) return participants;
    const reservationIds = new Map(invoices.data.map(row=>[row.id,row.reservation_external_id]));
    const selected = new Map(entries.map(entry=>[entry.id,entry.invoice_id]));
    for(const event of events.data){
      const externalId = reservationIds.get(event.invoice_id);
      if(selected.get(event.id)!==event.invoice_id||!externalId) continue;
      const names = archivedInvoiceParticipants({property_id:property.id,reservation_external_id:externalId,sealed_payload:event.sealed_payload});
      if(names) participants.set(event.id,names);
    }
  }catch { /* Keep the list and mark names unavailable; never substitute reservation data. */ }
  return participants;
}

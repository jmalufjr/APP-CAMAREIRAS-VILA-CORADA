import "server-only";
import { createCipheriv, createDecipheriv, createHash, randomBytes } from "node:crypto";
import { createClient } from "@supabase/supabase-js";
import { getStaysHospitalitySnapshot, getStaysReservationDetail } from "@/gestao/lib/integrations/stays/stays-hospitality.server";
import { listPriceBooks } from "@/gestao/lib/finance/reservation-pricing.server";
import { listStayCharges } from "@/gestao/lib/finance/receipt-distributions.server";
import { reservationFinancialSnapshot } from "@/gestao/lib/finance/reservation-financial-snapshot";
import type { InvoiceSummary, Recipient } from "./invoice";
import { competenceProblem, defaultInvoiceCompetence, invoiceCheckoutPassed, invoiceIssuedAt, invoiceSentAt, invoiceServiceDescription } from "./invoice";
import {
  EXTERNAL_LODGING_NOTE_NUMBER, consumptionChargeAccountId, consumptionNoteKey, isImportedConsumption, lodgingNoteAmount, lodgingNoteExpectedCents, lodgingNoteMayCarryConsumption,
  lodgingTextMentionsConsumption, nfceProductionActive, nfceStartDate, oldLodgingNoteCoverage, type OldLodgingNoteCoverage, type RoutingBillFacts,
} from "./consumption-note-routing";
import { readConsumptionBillFacts } from "./consumption-bill-facts.server";
import { parseInvoiceParticipants, type InvoiceParticipants } from "./invoice-participants";
import type { DpsInput } from "./invoice-transport.server";
import type { SessionIdentity } from "@/gestao/lib/auth/session-auth.server";
import { effectivePageAccess } from "@/gestao/lib/auth/app-access";

const columns = "id,reservation_external_id,status,revision,amount_cents,number,scope,updated_at";
type Payload = { recipient: Recipient; description: string; competence: string; signedXml?: string;
  response?: unknown; note?: {xml:string;number:string;key:string}; cancellation?: {xml:string;event:number} };
type InvoiceRow = InvoiceSummary & { property_id: string; snapshot_hash: string; sealed_payload: string; dps_number: number };
async function context() {
  if (!process.env.SUPABASE_URL || !process.env.SUPABASE_SERVICE_ROLE_KEY) throw new Error("FISCAL_UNAVAILABLE");
  const db = createClient(process.env.SUPABASE_URL,process.env.SUPABASE_SERVICE_ROLE_KEY,{db: { schema: "gestao" }, auth:{persistSession:false,autoRefreshToken:false}});
  const {data,error} = await db.from("properties").select("id").eq("name","Vila Corada").single();
  if (error || !data) throw new Error("FISCAL_UNAVAILABLE");
  return {db,property:data.id as string};
}
function key() {
  const value = Buffer.from(process.env.FISCAL_ISSUANCE_KEY_BASE64 ?? "","base64");
  if (value.length !== 32) throw new Error("FISCAL_KEY_MISSING"); return value;
}
export function sealFiscalPayload(payload: Payload, scope: string) {
  const iv = randomBytes(12); const cipher = createCipheriv("aes-256-gcm",key(),iv);
  cipher.setAAD(Buffer.from(scope));
  const encrypted = Buffer.concat([cipher.update(JSON.stringify(payload),"utf8"),cipher.final()]);
  return Buffer.concat([iv,cipher.getAuthTag(),encrypted]).toString("base64");
}
function unseal(row: Pick<InvoiceRow,"sealed_payload"|"property_id"|"reservation_external_id">): Payload {
  const value = Buffer.from(row.sealed_payload,"base64");
  const cipher = createDecipheriv("aes-256-gcm",key(),value.subarray(0,12));
  cipher.setAAD(Buffer.from(`${row.property_id}:${row.reservation_external_id}`)); cipher.setAuthTag(value.subarray(12,28));
  return JSON.parse(Buffer.concat([cipher.update(value.subarray(28)),cipher.final()]).toString("utf8"));
}
/** Read only a selected historical note's sealed XML; missing or invalid notes stay unavailable. */
export function archivedInvoiceParticipants(row: Pick<InvoiceRow,"sealed_payload"|"property_id"|"reservation_external_id">): InvoiceParticipants | null {
  try {
    const note = unseal(row).note;
    return note ? parseInvoiceParticipants(note.xml,note.key) : null;
  } catch {
    return null;
  }
}
export function issuanceConfigured() { return !!(process.env.FISCAL_NFSE_PFX_BASE64 && process.env.FISCAL_NFSE_PFX_PASSPHRASE && process.env.FISCAL_ISSUANCE_KEY_BASE64 && process.env.FISCAL_NFSE_ISSUANCE_ENABLED === "true"); }
/**
 * O que a nota guardada diz sobre o consumo, para reconhecer nota antiga (consumption-note-routing.ts): o texto do
 * serviço fala em consumo? e quando ela foi enviada. Só nota já enviada; o conteúdo em si nunca sai daqui.
 */
export function lodgingNoteRecord(row: Pick<InvoiceRow,"sealed_payload"|"property_id"|"reservation_external_id"|"status">): Pick<InvoiceSummary,"textMentionsConsumption"|"sentAt"> {
  if (!["submitting","unknown","issued","cancelled"].includes(row.status)) return {textMentionsConsumption:null,sentAt:null};
  try {
    const payload = unseal(row);
    return {textMentionsConsumption:lodgingTextMentionsConsumption(payload.description),sentAt:invoiceSentAt(payload)};
  } catch { return {textMentionsConsumption:null,sentAt:null}; }
}
/** A linha da lista, sem o conteúdo guardado: só os campos do resumo e o que a nota diz sobre o consumo. */
const summaryOf = (row: InvoiceSummary & Pick<InvoiceRow,"sealed_payload"|"property_id">): InvoiceSummary =>
  ({id:row.id,reservation_external_id:row.reservation_external_id,status:row.status,revision:row.revision,amount_cents:row.amount_cents,
    number:row.number,scope:row.scope,updated_at:row.updated_at,...lodgingNoteRecord(row)});
export async function listInvoices(ids?: readonly string[]) {
  const invoices = new Map<string, InvoiceSummary>();
  const selected = `${columns},sealed_payload,property_id`;
  type Selected = InvoiceSummary & Pick<InvoiceRow,"sealed_payload"|"property_id">;
  try {
    const {db,property} = await context();
    if (ids) {
      for (let start=0; start<ids.length; start+=150) {
        const {data,error} = await db.from("reservation_invoices").select(selected).eq("property_id",property).in("reservation_external_id",ids.slice(start,start+150));
        if (error) throw error;
        for (const row of (data ?? []) as unknown as Selected[]) invoices.set(row.reservation_external_id,summaryOf(row));
      }
    } else {
      for (let start=0; ;start+=500) {
        const {data,error} = await db.from("reservation_invoices").select(selected).eq("property_id",property).order("id").range(start,start+499);
        if (error) throw error;
        for (const row of (data ?? []) as unknown as Selected[]) invoices.set(row.reservation_external_id,summaryOf(row));
        if (!data || data.length<500) break;
      }
    }
    // Nota do sistema cancelada com a nota de fora (do portal nacional) ligada depois: para as listas, a reserva tem
    // nota emitida fora do sistema, igual à marcação EMITIDA-EXTERNA (o número verdadeiro vem do vínculo).
    const cancelled=[...invoices.values()].filter(row=>row.status==="cancelled").map(row=>row.id);
    for (let start=0; start<cancelled.length; start+=150) {
      const {data,error} = await db.from("reservation_invoice_external_links").select("invoice_id").eq("property_id",property)
        .is("removed_at",null).in("invoice_id",cancelled.slice(start,start+150));
      if (error) throw error;
      const linked=new Set(((data ?? []) as {invoice_id:string}[]).map(row=>row.invoice_id));
      for (const [key,row] of invoices) if (linked.has(row.id)) invoices.set(key,{...row,status:"issued",number:EXTERNAL_LODGING_NOTE_NUMBER});
    }
    return {available:true,invoices};
  } catch { return {available:false,invoices:new Map<string,InvoiceSummary>()}; }
}
/**
 * Contas da reserva que já têm nota de consumo de PRODUÇÃO viva (enviando, aguardando ou emitida): o consumo delas
 * nunca volta para a nota de hospedagem. Falha de leitura nunca vira "nenhuma": a preparação é recusada.
 */
async function liveProductionNfceAccounts(accountIds: readonly string[]): Promise<Set<string>> {
  if (!accountIds.length) return new Set();
  const {db,property} = await context();
  // Pela CONTA, e não pela reserva gravada na nota: conta movida de reserva continua com a nota de consumo dela.
  const {data,error} = await db.from("nfce_documents").select("account_id").eq("property_id",property).eq("environment","production")
    .in("account_id",[...accountIds]).in("status",["submitting","unknown","issued"]);
  if (error || !Array.isArray(data)) throw new Error("FISCAL_UNAVAILABLE");
  return new Set((data as {account_id:string}[]).map(row => String(row.account_id).toLowerCase()));
}
export async function invoiceSource(reference: string) {
  const source = await getStaysHospitalitySnapshot();
  if (source.state !== "connected" || !source.complete) throw new Error("SOURCE_UNAVAILABLE");
  const listed = source.reservations.find(r => r.reference === reference);
  if (!listed) throw new Error("RESERVATION_NOT_FOUND");
  const detail = await getStaysReservationDetail(reference,process.env,listed);
  if (detail.state!=="connected" || detail.detail.externalId!==listed.externalId) throw new Error("SOURCE_UNAVAILABLE");
  const reservation=detail.detail;
  // Reserva cancelada (ou bloqueio) não tem nota a emitir: é diferente de "não deu para conferir os valores".
  if (!["reserved","booked","contract"].includes(reservation.status)) throw new Error("INVOICE_NOT_APPLICABLE");
  const [prices,charges] = await Promise.all([listPriceBooks([reservation.externalId]),listStayCharges(reservation.externalId)]);
  const stayCharges = charges.state === "connected" ? charges.charges : [];
  const financial = reservationFinancialSnapshot(reservation,stayCharges,[],prices,charges.state === "connected");
  if (!financial.pricesAvailable || !financial.chargesAvailable || financial.stale || reservation.currency !== "BRL") throw new Error("TOTAL_UNAVAILABLE");
  // Regra única de consumption-note-routing.ts (decisão do dono): a nota de hospedagem NOVA é sempre só de
  // hospedagem, diárias + extras. Nenhum consumo entra no valor nem no texto, seja do aplicativo, lançado à mão ou
  // ajustado à mão, com a nota de consumo ligada, em teste ou desligada. Todo consumo sai em nota de consumo.
  const nfceProduction = nfceProductionActive();
  // As contas com nota de consumo viva só servem para conferir uma nota de hospedagem ANTIGA ("total") já emitida.
  const noteKeys = [...new Set(stayCharges.filter(c => c.status === "active" && c.kind === "consumption")
    .flatMap(c => { const id = consumptionNoteKey(c); return id ? [id] : []; }))];
  // O pagamento das contas (data e forma) NÃO muda mais o valor da nota nova. Ele só ajuda a reconhecer o consumo que
  // uma nota ANTIGA levou dentro (conta antiga, conta sem forma de pagamento); sem conseguir ler, segue sem ele.
  const importedAccounts = [...new Set(stayCharges.filter(c => c.status === "active" && isImportedConsumption(c))
    .flatMap(c => { const id = consumptionChargeAccountId(c); return id ? [id] : []; }))];
  const [liveNfceAccountIds,billFacts] = await Promise.all([liveProductionNfceAccounts(noteKeys),readConsumptionBillFacts(importedAccounts).catch(() => null)]);
  const legacyFacts = {billFacts:billFacts ?? new Map<string,RoutingBillFacts>(),nfceStartDate:nfceStartDate()};
  const {scope,amountCents,importedConsumptionCents} = lodgingNoteAmount(financial.summary.totalCents,stayCharges);
  if (amountCents < 1) throw new InvoiceNoAmountError(amountCents,reservation.externalId);
  // Nota nova nunca leva consumo: o campo continua existindo só para as telas que já o leem.
  const includesConsumption = false;
  // Match the reservation header, including the already-loaded Stays client fallback.
  // The optional fiscal recipient must never replace the guest of the stay.
  const description = invoiceServiceDescription({...reservation, primaryGuestName:
    reservation.client?.name ?? reservation.primaryGuestName ?? reservation.guestsList?.find(guest=>guest.primary)?.name ?? null},scope,includesConsumption);
  // O hash não leva cobrança de consumo nenhuma (charges fica vazio de propósito, para o rascunho só de hospedagem
  // preparado antes continuar valendo): consumo não muda mais esta nota.
  const payload = {reservation:reservation.externalId,description,checkIn:reservation.checkInDate,checkout:reservation.checkOutDate,checkoutTime:reservation.checkOutTime,
    book:financial.book,charges:[] as never[],total:amountCents,scope};
  const hash = createHash("sha256").update(JSON.stringify(payload)).digest("hex");
  return {reservation,financial,hash,description,scope,amountCents,importedConsumptionCents,includesConsumption,nfceProduction,liveNfceAccountIds,legacyFacts,charges:stayCharges};
}
/**
 * A nota de hospedagem não tem valor (nada a cobrar de hospedagem). A mensagem continua "INVOICE_NO_AMOUNT"; o valor
 * calculado vai junto para a cortesia 100% conferir que é exatamente zero (lodging-waiver.server.ts).
 */
export class InvoiceNoAmountError extends Error {
  constructor(readonly amountCents: number, readonly reservationExternalId: string) { super("INVOICE_NO_AMOUNT"); this.name = "InvoiceNoAmountError"; }
}
/**
 * A reserva está marcada como "Cortesia 100% (sem nota)" (gestao.reservation_invoice_waivers): a nota de hospedagem
 * não sai. Sem a tabela (banco ainda sem o 11) ou com falha de leitura, vale o comportamento de antes (sem bloqueio):
 * a regra do valor (INVOICE_NO_AMOUNT) continua barrando a nota de R$ 0,00.
 */
async function lodgingIssuanceWaived(db: Awaited<ReturnType<typeof context>>["db"], property: string, externalId: string): Promise<boolean> {
  try {
    const {data,error} = await db.from("reservation_invoice_waivers").select("id").eq("property_id",property)
      .eq("reservation_external_id",externalId).is("removed_at",null).limit(1);
    return !error && Array.isArray(data) && data.length > 0;
  } catch { return false; }
}
async function getRow(reference: string) {
  const current = await invoiceSource(reference); const {db,property} = await context();
  const {data,error} = await db.from("reservation_invoices").select("*").eq("property_id",property).eq("reservation_external_id",current.reservation.externalId).maybeSingle();
  if (error) throw new Error("FISCAL_UNAVAILABLE");
  return {current,db,property,row:data as InvoiceRow|null};
}
export async function getInvoiceEditor(reference: string) {
  const {current,row,db,property} = await getRow(reference);
  const history = row ? await db.from("reservation_invoice_events").select("number,status,created_at").eq("property_id",property).eq("invoice_id",row.id).in("status",["issued","cancelled"]).order("revision",{ascending:false}).limit(20) : null;
  const payload = row ? unseal(row) : null;
  const record = row ? lodgingNoteRecord(row) : {textMentionsConsumption:null,sentAt:null};
  const lodging = row ? {status:row.status,scope:row.scope,amount_cents:row.amount_cents,...record} : null;
  // Nota só de hospedagem antiga: o que ela levou, conferido com todas as cobranças da reserva e o valor de hoje.
  const oldLodgingNote: OldLodgingNoteCoverage = oldLodgingNoteCoverage(lodging,current.charges,
    {...current.legacyFacts,liveNfceAccountIds:current.liveNfceAccountIds,lodgingOnlyTodayCents:current.amountCents});
  return {current,oldLodgingNote,invoice:row ? {id:row.id,status:row.status,revision:row.revision,amount_cents:row.amount_cents,number:row.number,scope:row.scope,...record} : null,
    recipient:payload ? payload.recipient : {document:"",name:"",email:""}, changed:!!row && ["draft","rejected"].includes(row.status) && (row.snapshot_hash!==current.hash || row.scope!==current.scope),history:history?.data??[],
    // Texto do serviço: o da nota já gravada ou, antes disso, o que seria emitido agora.
    description:payload?.description ?? current.description,
    // Competência (dia do serviço): a salva na preparação ou, antes disso, o check-out (nunca depois de hoje).
    competence:payload?.competence ?? defaultInvoiceCompetence(current.reservation.checkOutDate),checkOutDate:current.reservation.checkOutDate,
    // Data e hora da emissão da nota já emitida (ou cancelada), para o cartão da reserva mostrar "Emitida em".
    issuedAt:row && (row.status==="issued" || row.status==="cancelled") ? invoiceIssuedAt(payload?.note?.xml,history?.data,row.number) : null,
    // Valor que a nota JÁ GRAVADA deveria ter hoje, conforme o scope dela (para o aviso de diferença).
    expectedCents:row ? lodgingNoteExpectedCents(row.scope,current.financial.summary.totalCents,current.charges,current.liveNfceAccountIds,
      {...current.legacyFacts,invoiceCents:["submitting","unknown","issued"].includes(row.status) ? Number(row.amount_cents) : null,
        mayCarryConsumption:lodgingNoteMayCarryConsumption(lodging)}) : current.amountCents};
}
/** O valor que a pessoa confirmou na tela não é mais o valor da nota. amountCents é o valor de agora. */
export class InvoiceAmountChangedError extends Error {
  constructor(readonly amountCents: number) { super("AMOUNT_CHANGED"); this.name = "InvoiceAmountChangedError"; }
}
/**
 * expectedAmountCents é o valor que a pessoa viu na confirmação. Se o valor recalculado agora for outro, nada é
 * gravado e o erro leva o valor novo, para a tela pedir a confirmação de novo.
 */
export async function prepareInvoice(reference: string, recipient: Recipient, expectedRevision: number, actor: string, expectedAmountCents?: number,
  /** requireRecipient (é o que a rota usa): sem CPF/CNPJ a nota não sai, salvo com foreignGuest (switch "Só passaporte"). */
  options: { requireRecipient?: boolean; foreignGuest?: boolean;
    /** Data de competência escolhida na confirmação; sem ela, o check-out (ou hoje, se o check-out ainda não chegou). */ competence?: string } = {}) {
  const {current,db,property,row} = await getRow(reference);
  if (row && (!["draft","rejected","cancelled"].includes(row.status) || row.revision!==expectedRevision)) throw new Error("INVOICE_LOCKED");
  if (!row && expectedRevision!==0) throw new Error("INVOICE_CHANGED");
  // Nota cancelada com a nota emitida fora do sistema já ligada: a reserva tem nota; o banco também recusa.
  if (row?.status==="cancelled") {
    const {getExternalNoteLink}=await import("./external-notes.server");
    if (await getExternalNoteLink(row.id)) throw new Error("INVOICE_EXTERNAL_NOTE_LINKED");
  }
  if (await lodgingIssuanceWaived(db,property,current.reservation.externalId)) throw new Error("INVOICE_WAIVED");
  if (expectedAmountCents !== undefined && expectedAmountCents !== current.amountCents) throw new InvoiceAmountChangedError(current.amountCents);
  // Decisão de 02/12/2026: a nota sai com os dados do beneficiário (o titular) e não sai sem identificação. A exceção,
  // até a contabilidade decidir (03/12/2026): hóspede estrangeiro só com passaporte, marcado no switch da confirmação.
  if (!recipient.document && options.requireRecipient && !options.foreignGuest) throw new Error("RECIPIENT_REQUIRED");
  const description = current.description;
  const competence = options.competence ?? defaultInvoiceCompetence(current.reservation.checkOutDate);
  if (competenceProblem(competence)) throw new Error("COMPETENCE_INVALID");
  // scope vai explícito em toda preparação: o banco não escolhe mais o scope sozinho (nem ao reabrir nota cancelada).
  const changes = {status:"draft",number:null,revision:(row?.revision ?? 0)+1,amount_cents:current.amountCents,scope:current.scope,snapshot_hash:current.hash,actor,
    sealed_payload:sealFiscalPayload({recipient,description,competence},`${property}:${current.reservation.externalId}`)};
  const result = row ? await db.from("reservation_invoices").update(changes).eq("property_id",property).eq("id",row.id).eq("revision",row.revision).select("id").single()
    : await db.from("reservation_invoices").insert({...changes,property_id:property,reservation_external_id:current.reservation.externalId}).select("id").single();
  if (result.error || !result.data) throw new Error("INVOICE_CHANGED");
}
async function transition(row: InvoiceRow, status: InvoiceSummary["status"], payload: Payload, actor: string, number: string|null = null) {
  const {db,property} = await context();
  if (row.property_id!==property) throw new Error("FISCAL_SCOPE_INVALID");
  const {data,error} = await db.from("reservation_invoices").update({status,revision:row.revision+1,actor,number,
    sealed_payload:sealFiscalPayload(payload,`${property}:${row.reservation_external_id}`)})
    .eq("property_id",property).eq("id",row.id).eq("revision",row.revision).eq("status",row.status).select("*").single();
  if (error || !data) throw new Error("INVOICE_CHANGED"); return data as InvoiceRow;
}
function expected(row: InvoiceRow,payload: Payload): DpsInput { return {dpsNumber:row.dps_number,amountCents:row.amount_cents,competence:payload.competence,description:payload.description,recipient:payload.recipient}; }
async function readback(row: InvoiceRow,payload: Payload,actor: string) {
  const {dpsId,fiscalRequest,verifyIssuedXml}=await import("./invoice-transport.server");
  const lookup = await fiscalRequest(`/dps/${dpsId(row.dps_number)}`);
  if (lookup.status===404) return false;
  if (lookup.status!==200 || lookup.data.tipoAmbiente!==1 || typeof lookup.data.chaveAcesso!=="string" || !/^\d{50}$/.test(lookup.data.chaveAcesso)) throw new Error("READBACK_UNAVAILABLE");
  const note = await fiscalRequest(`/nfse/${lookup.data.chaveAcesso}`);
  if (note.status!==200) throw new Error("READBACK_UNAVAILABLE");
  const verified = verifyIssuedXml(note.data.nfseXmlGZipB64,lookup.data.chaveAcesso,expected(row,payload));
  await transition(row,"issued",{...payload,note:verified},actor,verified.number); return true;
}
/**
 * expectedAmountCents é o valor que a pessoa viu e confirmou. Quando informado, a nota só é enviada se o rascunho
 * gravado E o valor recalculado agora forem exatamente esse; senão nada é assinado nem enviado.
 */
export async function authorizeInvoice(reference: string,revision: number,actor: string,expectedAmountCents?: number) {
  if (!issuanceConfigured()) throw new Error("CERTIFICATE_MISSING");
  const {current,row,db,property} = await getRow(reference);
  if (!row || row.status!=="draft" || row.revision!==revision) throw new Error("INVOICE_CHANGED");
  // Cortesia 100% marcada depois da preparação: nada é assinado nem enviado.
  if (await lodgingIssuanceWaived(db,property,current.reservation.externalId)) throw new Error("INVOICE_WAIVED");
  if (expectedAmountCents !== undefined && (expectedAmountCents !== current.amountCents || expectedAmountCents !== Number(row.amount_cents)))
    throw new InvoiceAmountChangedError(current.amountCents);
  // Rascunho antigo (com consumo dentro, de scope "total" ou não) nunca é enviado: o valor de agora é só de
  // hospedagem, então scope, valor ou hash não batem e a pessoa prepara de novo.
  if (row.snapshot_hash!==current.hash || Number(row.amount_cents)!==current.amountCents || row.scope!==current.scope) throw new Error("TOTAL_CHANGED");
  if (!invoiceCheckoutPassed(current.reservation.checkOutDate,current.reservation.checkOutTime)) throw new Error("CHECKOUT_REQUIRED");
  // Nota da mesma estadia já emitida no portal nacional fora do sistema (caso da RN06J, NFS-e 277 x 316): nada sai.
  {
    const {findPortalDuplicate}=await import("./external-notes.server");
    const r=current.reservation as {reference?:string|null;checkInDate:string;checkOutDate:string;primaryGuestName?:string|null;client?:{name?:string|null}|null};
    const duplicate=await findPortalDuplicate({reference:r.reference??null,guestName:r.client?.name??r.primaryGuestName??null,
      checkIn:r.checkInDate,checkOut:r.checkOutDate,amountCents:current.amountCents});
    if (duplicate) throw new PortalNoteExistsError(duplicate.number);
  }
  const {signDps,fiscalRequest}=await import("./invoice-transport.server");
  const payload = unseal(row);
  // Competência depois do dia de hoje: o portal recusaria (E0015). Nada é enviado.
  if (competenceProblem(payload.competence)==="future") throw new Error("COMPETENCE_INVALID");
  payload.signedXml = signDps(expected(row,payload));
  // Atomic compare-and-swap BEFORE any network call. Only the winner can POST.
  const claimed = await transition(row,"submitting",payload,actor);
  try {
    if (await readback(claimed,payload,actor)) return;
    const result = await fiscalRequest("/nfse",payload.signedXml); payload.response = result;
    if (await readback(claimed,payload,actor)) return;
    // Only a definitive business rejection plus DPS 404 permits correction.
    const rejected = result.status===400 && Array.isArray(result.data.erros) && result.data.erros.length>0;
    await transition(claimed,rejected ? "rejected":"unknown",payload,actor);
  } catch {
    // A response may have been lost after issuance. Never retry POST here.
    await transition(claimed,"unknown",payload,actor).catch(() => undefined);
  }
}
/** A nota pelo id (quando a tela mandou) ou pela reserva. */
async function invoiceRow(reference: string, invoiceId?: string): Promise<InvoiceRow|null> {
  if (!invoiceId) return (await getRow(reference)).row;
  if (!/^[0-9a-f-]{36}$/i.test(invoiceId)) throw new Error("INVALID_INPUT");
  const {db,property}=await context();
  const result=await db.from("reservation_invoices").select("*").eq("property_id",property).eq("id",invoiceId).maybeSingle();
  if(result.error)throw new Error("FISCAL_UNAVAILABLE");
  const row=result.data as InvoiceRow|null;
  if(row&&row.property_id!==property)throw new Error("FISCAL_SCOPE_INVALID");
  return row;
}
/**
 * Pergunta ao portal se a nota emitida tem cancelamento (evento 101101). Tendo, grava a nota como cancelada com o
 * XML do evento e devolve true; sem cancelamento (404), false. Nunca envia nada.
 */
async function readCancellation(row: InvoiceRow, payload: Payload, actor: string) {
  const {fiscalRequest,verifyCancellation}=await import("./invoice-transport.server");
  if (!payload.note) throw new Error("INVOICE_CHANGED");
  const response=await fiscalRequest(`/nfse/${payload.note.key}/eventos/101101/1`);
  if (response.status===404) return false;
  if (response.status!==200) throw new Error("READBACK_UNAVAILABLE");
  const cancellation=verifyCancellation(response.data,payload.note.key);
  await transition(row,"cancelled",{...payload,cancellation},actor,row.number);
  return true;
}
export async function checkInvoice(reference: string, actor: string, invoiceId?: string) {
  // Status belongs to the archived note, not to current Stays prices/availability.
  const row=await invoiceRow(reference,invoiceId);
  if(row?.status==="cancelled")return {status:"cancelled" as const,checkedAt:new Date().toISOString()};
  if (row?.status === "issued") {
    const payload=unseal(row);
    if (!payload.note) throw new Error("INVOICE_CHANGED");
    if (!await readCancellation(row,payload,actor)) return {status:"no_cancellation" as const,checkedAt:new Date().toISOString()};
    return {status:"cancelled" as const,checkedAt:new Date().toISOString()};
  }
  if (!row || !["unknown","submitting"].includes(row.status)) throw new Error("INVOICE_CHANGED");
  if (!await readback(row,unseal(row),actor)) throw new Error("READBACK_PENDING");
  return {status:"issued" as const,checkedAt:new Date().toISOString()};
}

/** O portal nacional recusou o pedido de cancelamento; a nota continua emitida. */
export class InvoiceCancellationRejectedError extends Error {
  constructor(readonly errors: {code:string;description:string}[]) { super("CANCELLATION_REJECTED"); this.name = "InvoiceCancellationRejectedError"; }
}
/**
 * Cancela no portal nacional a NFS-e de hospedagem emitida: assina o pedido do evento 101101 (motivo 1, 2 ou 9 e o
 * texto) e envia. Antes, e depois de qualquer resposta que não confirme, consulta o portal: cancelamento que já existe
 * (feito no portal ou num envio cuja resposta se perdeu) só é gravado, nunca pedido de novo.
 * expectedRevision é a versão que a pessoa viu: se a nota mudou desde então, nada é enviado.
 */
export async function cancelInvoice(reference: string, expectedRevision: number, actor: string,
  reason: { code: string; text: string }, invoiceId?: string) {
  if (!issuanceConfigured()) throw new Error("CERTIFICATE_MISSING");
  const {fiscalRequest,signCancellation,verifyRegisteredCancellation,portalErrors,nfseCancelReasonText,NFSE_CANCEL_CODES}=await import("./invoice-transport.server");
  if (!(NFSE_CANCEL_CODES as readonly string[]).includes(reason.code)) throw new Error("CANCEL_REASON_INVALID");
  const text = nfseCancelReasonText(reason.text);
  const row=await invoiceRow(reference,invoiceId);
  if (row?.status==="cancelled") return {status:"cancelled" as const,checkedAt:new Date().toISOString()};
  if (!row || row.status!=="issued" || row.revision!==expectedRevision) throw new Error("INVOICE_CHANGED");
  const payload=unseal(row);
  if (!payload.note) throw new Error("INVOICE_CHANGED");
  const key=payload.note.key;
  const done={status:"cancelled" as const,checkedAt:new Date().toISOString()};
  if (await readCancellation(row,payload,actor)) return done;
  const signed=signCancellation({key,code:reason.code as typeof NFSE_CANCEL_CODES[number],reason:text});
  let result: Awaited<ReturnType<typeof fiscalRequest>>;
  try { result=await fiscalRequest(`/nfse/${key}/eventos`,signed); }
  catch {
    // A resposta pode ter se perdido depois do registro: o portal diz se cancelou. Nunca reenvia aqui.
    if (await readCancellation(row,payload,actor).catch(() => false)) return done;
    throw new Error("CANCELLATION_UNCONFIRMED");
  }
  if (result.status>=200 && result.status<300) {
    let cancellation: ReturnType<typeof verifyRegisteredCancellation>|null=null;
    try { cancellation=verifyRegisteredCancellation(result.data,key); } catch { /* confere pela consulta abaixo */ }
    if (cancellation) { await transition(row,"cancelled",{...payload,cancellation},actor,row.number); return done; }
  }
  if (await readCancellation(row,payload,actor).catch(() => false)) return done;
  const errors=portalErrors(result.data);
  if (result.status>=400 && result.status<500 && errors.length) throw new InvoiceCancellationRejectedError(errors);
  throw new Error("CANCELLATION_UNCONFIRMED");
}

/**
 * Quem recebeu uma nota de hospedagem EMITIDA, lido do conteúdo cifrado da própria nota: é o que liga a nota ao
 * cadastro de clientes (nunca o que a tela mandou). O conteúdo não sai daqui além do destinatário; nada vai para log.
 */
export async function issuedInvoiceRecipient(id: string): Promise<{ state: "issued"; externalId: string; recipient: Recipient } | { state: "not_issued" } | { state: "unavailable" }> {
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id)) return { state: "not_issued" };
  try {
    const { db, property } = await context();
    const { data, error } = await db.from("reservation_invoices").select("id,property_id,reservation_external_id,status,sealed_payload")
      .eq("property_id", property).eq("id", id.toLowerCase()).maybeSingle();
    if (error) return { state: "unavailable" };
    const row = data as Pick<InvoiceRow, "property_id" | "reservation_external_id" | "status" | "sealed_payload"> | null;
    if (!row || row.status !== "issued") return { state: "not_issued" };
    return { state: "issued", externalId: row.reservation_external_id, recipient: unseal(row).recipient };
  } catch {
    return { state: "unavailable" };
  }
}

/** Read-only PDF access is independent of Stays availability and present-day prices. */
export async function getInvoicePdfSource(id:string, identity:SessionIdentity, requestedNumber?:string) {
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(id)) return null;
  if (!identity.pageAccess.some(page=>page==="reservations"||page==="fiscal_documents")) throw new Error("FISCAL_FORBIDDEN");
  const {db,property}=await context();
  // identity.joao: administrador ativo do sistema principal (marca assinada pelo proxy da area); nao existe em app_users.
  const fallback=identity.joao===true || (process.env.APP_ACCESS_ENABLED==="true" && identity.username.toLowerCase()===process.env.APP_ACCESS_USERNAME?.trim().toLowerCase());
  if(!fallback){
    const {data:user,error}=await db.from("app_users").select("role,is_active,page_access").eq("property_id",property).eq("username_normalized",identity.username.toLowerCase()).maybeSingle();
    if(error||!user?.is_active||!["administrator","operator","viewer"].includes(user.role)
      ||!effectivePageAccess(user.role,user.page_access??[]).some(page=>page==="reservations"||page==="fiscal_documents")) throw new Error("FISCAL_FORBIDDEN");
  }
  const archived=await archivedInvoice(db,property,id,requestedNumber);
  return archived ? {xml:archived.xml,key:archived.key,number:archived.number,cancelled:archived.cancelled} : null;
}
type ArchiveDb = Awaited<ReturnType<typeof context>>["db"];
async function externalArchivedInvoice(id: string, requestedNumber?: string) {
  const {getExternalNoteLink}=await import("./external-notes.server");
  const link=await getExternalNoteLink(id);
  if(!link)return null;
  if(requestedNumber&&requestedNumber!==link.number&&requestedNumber!==EXTERNAL_LODGING_NOTE_NUMBER)return null;
  const {getAdnPdfSource}=await import("./adn-pdf-source.server");
  const source=await getAdnPdfSource(link.nsu);
  if(!source||source.key!==link.accessKey)return null;
  return {xml:source.xml,key:source.key,number:link.number,cancelled:source.cancelled,cancellationXml:null as string|null};
}
/** A nota guardada (a atual ou, com número, a original que foi cancelada e depois preparada de novo), já conferida. */
async function archivedInvoice(db: ArchiveDb, property: string, id: string, requestedNumber?: string) {
  const {data,error}=await db.from("reservation_invoices").select("*").eq("property_id",property).eq("id",id).maybeSingle();
  if(error)throw new Error("FISCAL_UNAVAILABLE");
  let row=data as InvoiceRow|null;
  if(!row)return null;
  if(row.property_id!==property)throw new Error("FISCAL_FORBIDDEN");
  // Nota emitida fora do sistema: o arquivo vem da nota do acervo do portal nacional ligada a esta marcação.
  if(row.status==="issued"&&row.number===EXTERNAL_LODGING_NOTE_NUMBER)return externalArchivedInvoice(row.id,requestedNumber);
  // Nota do sistema cancelada por duplicidade e nota de fora ligada depois: sem número (ou com o dela), vale a de fora.
  if(row.status==="cancelled"&&(!requestedNumber||requestedNumber!==row.number)){
    const external=await externalArchivedInvoice(row.id,requestedNumber);
    if(external)return external;
  }
  if(requestedNumber){
    if(!/^\d{1,20}$/.test(requestedNumber))return null;
    // Select the latest event for THIS original, never an earlier 'issued' event
    // when a cancellation exists. Re-preparation must not erase PDF access.
    if(row.number!==requestedNumber){
      const historical=await db.from("reservation_invoice_events").select("*").eq("property_id",property).eq("invoice_id",row.id)
        .eq("number",requestedNumber).in("status",["issued","cancelled"]).order("revision",{ascending:false}).limit(1).maybeSingle();
      if(historical.error)throw new Error("FISCAL_UNAVAILABLE");
      if(!historical.data)return null;
      if(historical.data.property_id!==property||historical.data.invoice_id!==row.id||historical.data.number!==requestedNumber)throw new Error("FISCAL_FORBIDDEN");
      row={...row,...historical.data,id:row.id,reservation_external_id:row.reservation_external_id} as InvoiceRow;
    }
  }
  if(!["issued","cancelled"].includes(row.status))return null;
  const payload=unseal(row);
  if(!payload.note || payload.note.number!==row.number)throw new Error("FISCAL_PDF_INVALID");
  // The archive is authenticated by AES-GCM; recheck its fiscal identity/amount as well.
  const {gzipSync}=await import("node:zlib");
  const {verifyIssuedXml}=await import("./invoice-transport.server");
  const note=verifyIssuedXml(gzipSync(payload.note.xml).toString("base64"),payload.note.key,expected(row,payload));
  if(row.status==="cancelled" && payload.cancellation?.event!==101101)throw new Error("FISCAL_PDF_INVALID");
  return {xml:note.xml,key:note.key,number:note.number,cancelled:row.status==="cancelled",
    cancellationXml:row.status==="cancelled" ? payload.cancellation?.xml ?? null : null};
}

/**
 * XML da nota de hospedagem autorizada, como o portal nacional devolveu (é o documento de guarda, para mandar à
 * contabilidade), ou o do evento de cancelamento. Quem chama já conferiu que é administrador da área fiscal.
 * null = a nota não existe ou ainda não tem emissão confirmada. Nunca registrar o conteúdo em log.
 */
export async function getInvoiceXmlSource(id: string, kind: "note"|"cancellation" = "note", requestedNumber?: string) {
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(id)) return null;
  const {db,property}=await context();
  const archived=await archivedInvoice(db,property,id,requestedNumber);
  if(!archived)return null;
  if(kind==="cancellation"){
    if(!archived.cancelled||!archived.cancellationXml)return null;
    return {xml:archived.cancellationXml,number:archived.number,key:archived.key,filename:`nfse-${archived.key}-cancelamento.xml`};
  }
  return {xml:archived.xml,number:archived.number,key:archived.key,filename:`nfse-${archived.key}.xml`};
}

/** Já existe no portal nacional uma nota desta estadia emitida fora do sistema: emitir de novo seria duplicidade. */
export class PortalNoteExistsError extends Error {
  constructor(readonly number: string) { super("PORTAL_NOTE_EXISTS"); }
}

/**
 * Liga à reserva uma NFS-e emitida fora do sistema (no portal nacional), por escolha de uma pessoa (regra "manual").
 * Sem linha da nota: cria a marcação "emitida fora" e liga. Marcação sem vínculo: liga. Nota do sistema cancelada
 * (por duplicidade com a de fora): liga, e a de fora passa a ser a nota da reserva. Qualquer outro estado: recusa.
 */
export async function attachExternalNote(reference: string, note: { nsu: string; accessKey: string; number: string; issuedAt: string | null; amountCents: number }, actor: string) {
  const {current,db,property,row:found} = await getRow(reference);
  let row = found;
  if (row && !((row.status==="issued"&&row.number===EXTERNAL_LODGING_NOTE_NUMBER) || row.status==="cancelled")) throw new Error("INVOICE_LOCKED");
  if (!row) {
    const payload: Payload = {recipient:{document:"",name:"",email:""},description:current.description,
      competence:defaultInvoiceCompetence(current.reservation.checkOutDate)};
    const {data,error} = await db.from("reservation_invoices").insert({property_id:property,reservation_external_id:current.reservation.externalId,
      status:"issued",number:EXTERNAL_LODGING_NOTE_NUMBER,revision:1,amount_cents:current.amountCents,scope:current.scope,snapshot_hash:current.hash,actor,
      sealed_payload:sealFiscalPayload(payload,`${property}:${current.reservation.externalId}`)}).select("*").single();
    if (error || !data) throw new Error("INVOICE_CHANGED");
    row = data as InvoiceRow;
  }
  const {error} = await db.rpc("external_lodging_note_link",{p_property:property,p_actor:actor,p_links:[{invoice_id:row.id,nsu:note.nsu,
    access_key:note.accessKey,note_number:note.number,issued_at:note.issuedAt??"",amount_cents:String(note.amountCents),rule:"manual"}]});
  if (error) throw new Error(/EXTERNAL_NOTE_LINK_EXISTS/.test(error.message) ? "EXTERNAL_NOTE_LINK_EXISTS" : "EXTERNAL_NOTE_LINK_FAILED");
  return {invoiceId:row.id,reference,number:note.number};
}

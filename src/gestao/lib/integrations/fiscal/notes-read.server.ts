import "server-only";
import { createClient } from "@supabase/supabase-js";
import { listUnpaidConsumptionBills } from "@/gestao/lib/integrations/consumos/consumption-raw-lines.server";
import { readConsumptionBillFacts } from "./consumption-bill-facts.server";
import {
  EXTERNAL_LODGING_NOTE_NUMBER,
  chargeProductLines, consumptionAccountState, consumptionNoteKey, consumptionReasonSentence, isImportedConsumption, lodgingNoteExpectedCents,
  lodgingNoteMayCarryConsumption, nfceMode, nfceProductionActive, nfceStartDate, oldLodgingNoteCoverage, type RoutingBillFacts, type RoutingCharge,
} from "./consumption-note-routing";
import { lodgingInvoiceDiffers, type InvoiceSummary } from "./invoice";
import { listInvoices } from "./invoice.server";
import { applyLodgingWaiver } from "./lodging-waiver";
import { listLodgingWaivers, type LodgingWaiverStore } from "./lodging-waiver.server";
import { listExternalNoteLinks } from "./external-notes.server";
import { decryptAdnOriginal } from "./adn-payload.server";
import { nfceIssuanceEnvironment } from "./nfce-config.server";
import { nfceConsumerView, type NfceConsumerView } from "./nfce-consumer";
import { onlyServiceChargeLines } from "./nfce-items";
import { unsealNfcePayload } from "./nfce/sealed-payload.server";
import type { NfceSealedPayload } from "./nfce/types";
import {
  DFE_DOCUMENT_COLUMNS, DFE_MIN_INTERVAL_MS, DFE_RUN_STALE_MS, FISCAL_COLLECTION_SOURCES, FISCAL_SOURCE_LABELS,
  NFCE_DOCUMENT_COLUMNS, consumptionNoteState, dfeDocumentFromRow, lodgingNoteState, lodgingNoteStateForStay,
  nfceDocumentFromRow, testNoteSignal,
  type ConsumptionCategory, type DfeDocumentKind, type DfeDocumentRow, type DfeDocumentSummary, type DfeRunStatus,
  type DfeSituation, type DfeSource, type DfeSourceStatus, type FiscalCollectionSource, type LodgingStayFacts, type NfceDocumentEvent,
  type NfceDocumentRow, type NfceDocumentRowWithPayload, type NfceDocumentStatus, type NfceDocumentSummary,
  type NfceEnvironment, type NoteState, type ProductMapEntry, type ProductMapRow, type ReservationNotesResult,
  type ReservationNotesSummary, productMapKey,
} from "./notes-contract";

/**
 * LEITURAS das notas fiscais da área. Nada aqui escreve, chama a SEFAZ ou abre conteúdo cifrado, com duas
 * exceções marcadas no nome: getNfceDocumentPayload e getDfeDocumentXml (uso interno de rota, nunca de lista).
 * listNfceConsumers e listAcceptedTestQrVersions abrem o conteúdo só para tirar um dado pequeno (o cliente mascarado,
 * a versão do QR Code); o conteúdo em si nunca sai delas.
 * Falha de leitura nunca vira "não existe": as listas devolvem available=false e os "get" lançam FISCAL_UNAVAILABLE.
 */

const PROPERTY_NAME = "Vila Corada";
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const CHUNK = 100;

async function context() {
  if (!process.env.SUPABASE_URL || !process.env.SUPABASE_SERVICE_ROLE_KEY) throw new Error("FISCAL_UNAVAILABLE");
  const db = createClient(process.env.SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY,
    { db: { schema: "gestao" }, auth: { persistSession: false, autoRefreshToken: false } });
  const { data, error } = await db.from("properties").select("id").eq("name", PROPERTY_NAME).single();
  if (error || !data) throw new Error("FISCAL_UNAVAILABLE");
  return { db, property: data.id as string };
}

/** Ambiente das NFC-e mostradas nas telas: o configurado para emissão; sem configuração, produção. */
export function nfceReadEnvironment(env: Record<string, string | undefined> = process.env): NfceEnvironment {
  return env.FISCAL_NFCE_ENVIRONMENT === "homologation" ? "homologation" : "production";
}

function chunks<T>(items: readonly T[], size: number): T[][] {
  return Array.from({ length: Math.ceil(items.length / size) }, (_, index) => items.slice(index * size, (index + 1) * size));
}
function pageWindow(page: number | undefined, pageSize: number | undefined, fallbackSize: number) {
  const size = Number.isInteger(pageSize) && pageSize! >= 1 && pageSize! <= 200 ? pageSize! : fallbackSize;
  const current = Number.isInteger(page) && page! >= 1 && page! <= 100000 ? page! : 1;
  return { page: current, pageSize: size, from: (current - 1) * size, to: current * size - 1 };
}
/** Só letras, números, espaço e pontuação comum: o texto entra num filtro do PostgREST. */
function searchText(value: string | undefined): string {
  return (value ?? "").normalize("NFC").replace(/[^\p{L}\p{N} _.&/-]/gu, " ").replace(/\s+/g, " ").trim().slice(0, 60);
}
function isoDay(value: string | undefined): string | null {
  if (!value || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
  const parsed = new Date(`${value}T12:00:00Z`);
  return Number.isFinite(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value ? value : null;
}
/** Início do dia seguinte, no fuso da pousada (-03:00). */
function nextDayStart(day: string): string {
  const next = new Date(Date.parse(`${day}T12:00:00Z`) + 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
  return `${next}T00:00:00-03:00`;
}

// ---------------------------------------------------------------------------------------------------------------
// Selos por reserva
// ---------------------------------------------------------------------------------------------------------------

type InvoiceStore = { available: boolean; invoices: Map<string, InvoiceSummary> };
type ConsumptionAccountRead = {
  /** Cobrança ATIVA de consumo importado desta conta na reserva. */
  charge: RoutingCharge | null;
  /** Notas de consumo da conta, de qualquer ambiente. */
  documents: NfceDocumentSummary[];
  /** Situação no aplicativo, só para conta ainda sem pagamento. */
  accountStatus: "open" | "closed_pending_payment" | null;
  hasConsumption: boolean;
};
type ConsumptionRead = {
  /** Cobranças e notas lidas. */
  available: boolean;
  /** Contas sem pagamento lidas no aplicativo. */
  unpaidAvailable: boolean;
  /** reserva -> conta */
  accounts: Map<string, Map<string, ConsumptionAccountRead>>;
  /** Pagamento (data e forma) das contas com cobrança na reserva; null = não foi possível ler agora. */
  billFacts: Map<string, RoutingBillFacts> | null;
};
type ChargeRow = { id: string; reservation_external_id: string; source_key: string; kind: string; source: string; status: string;
  amount_cents: number | string; source_amount_cents: number | string | null; local_items: unknown[] | null; source_items?: unknown[] | null;
  distributed_cents?: number | string | null };

async function readConsumption(ids: readonly string[]): Promise<ConsumptionRead> {
  const accounts: ConsumptionRead["accounts"] = new Map();
  const account = (reservation: string, id: string) => {
    const byAccount = accounts.get(reservation) ?? new Map<string, ConsumptionAccountRead>();
    accounts.set(reservation, byAccount);
    const entry = byAccount.get(id) ?? { charge: null, documents: [], accountStatus: null, hasConsumption: false };
    byAccount.set(id, entry);
    return entry;
  };
  const stored = (async () => {
    const { db, property } = await context();
    return { db, property, pages: await Promise.all(chunks(ids, CHUNK).map(part => Promise.all([
      // Todo consumo ativo da reserva conta: o do aplicativo (pela conta) e o lançado à mão (pela própria cobrança).
      db.from("stay_charges").select("id,reservation_external_id,source_key,kind,source,status,amount_cents,source_amount_cents,distributed_cents,local_items,source_items", { count: "exact" })
        .eq("property_id", property).eq("status", "active").eq("kind", "consumption").in("source", ["consumption_api", "manual"])
        .in("reservation_external_id", part),
      // Todos os ambientes: só produção define o estado; nota de teste só acende hasTestNote.
      db.from("nfce_documents").select(NFCE_DOCUMENT_COLUMNS, { count: "exact" })
        .eq("property_id", property).in("reservation_external_id", part),
    ]))) };
  })().catch(() => null);
  const [read, unpaid] = await Promise.all([stored, listUnpaidConsumptionBills(ids).catch(() => ({ state: "unavailable" as const, issue: "database_error" }))]);
  try {
    if (!read) throw new Error("FISCAL_UNAVAILABLE");
    for (const [charges, documents] of read.pages) {
      // Página cortada pelo limite do servidor não pode virar "sem consumo": a leitura inteira fica indisponível.
      if (charges.error || documents.error || !charges.data || !documents.data
        || charges.count !== charges.data.length || documents.count !== documents.data.length) throw new Error("FISCAL_UNAVAILABLE");
      for (const row of charges.data as unknown as ChargeRow[]) {
        const charge: RoutingCharge = { id: row.id, kind: row.kind, source: row.source, status: row.status,
          amountCents: Number(row.amount_cents), sourceAmountCents: row.source_amount_cents === null || row.source_amount_cents === undefined ? null : Number(row.source_amount_cents),
          localItems: row.local_items ?? null, sourceItems: row.source_items ?? null, sourceKey: row.source_key,
          // R5: o recebido decide se o consumo pode ter nota (consumption-note-routing.ts).
          ...(row.distributed_cents === null || row.distributed_cents === undefined ? {} : { distributedCents: Number(row.distributed_cents) }) };
        // Chave da nota: a conta do aplicativo ou, no consumo lançado à mão, a própria cobrança.
        const key = consumptionNoteKey(charge);
        if (key) account(row.reservation_external_id, key).charge = charge;
      }
      for (const row of documents.data as unknown as NfceDocumentRow[]) {
        account(row.reservation_external_id, row.account_id.toLowerCase()).documents.push(nfceDocumentFromRow(row));
      }
    }
    // Notas de consumo também pela CONTA das cobranças (e não só pela reserva gravada na nota): conta movida de
    // reserva continua com a nota dela. Na mesma passada, o pagamento de cada conta (data e forma), para a regra única.
    const chargeAccounts = new Map<string, string[]>();
    for (const [reservation, byAccount] of accounts)
      for (const [accountId, entry] of byAccount) if (entry.charge) chargeAccounts.set(accountId, [...(chargeAccounts.get(accountId) ?? []), reservation]);
    const chargeAccountIds = [...chargeAccounts.keys()];
    // Pagamento só existe para conta do aplicativo; consumo lançado à mão não tem conta lá.
    const importedAccountIds = chargeAccountIds.filter(id => chargeAccounts.get(id)!.some(reservation => {
      const charge = accounts.get(reservation)?.get(id)?.charge; return !!charge && isImportedConsumption(charge); }));
    const [byAccountPages, billFacts] = await Promise.all([
      Promise.all(chunks(chargeAccountIds, CHUNK).map(part => read.db.from("nfce_documents").select(NFCE_DOCUMENT_COLUMNS, { count: "exact" })
        .eq("property_id", read.property).in("account_id", part))),
      readConsumptionBillFacts(importedAccountIds),
    ]);
    for (const page of byAccountPages) {
      if (page.error || !page.data || page.count !== page.data.length) throw new Error("FISCAL_UNAVAILABLE");
      for (const row of page.data as unknown as NfceDocumentRow[]) {
        // Uma conta só tem cobrança ativa em UMA reserva. Se aparecer em mais de uma, vale só a reserva gravada na nota.
        const owners = chargeAccounts.get(row.account_id.toLowerCase()) ?? [];
        for (const reservation of owners.length === 1 ? owners : []) {
          const entry = account(reservation, row.account_id.toLowerCase());
          if (!entry.documents.some(document => document.id === row.id)) entry.documents.push(nfceDocumentFromRow(row));
        }
      }
    }
    if (unpaid.state === "ready") {
      for (const bill of unpaid.bills) {
        // Conta aberta e vazia (toda suíte tem uma) não é consumo: só entra se tiver item ou se a gestão já a conhece.
        if (!bill.hasConsumption && !accounts.get(bill.staysReservationId)?.has(bill.accountId)) continue;
        const entry = account(bill.staysReservationId, bill.accountId);
        entry.accountStatus = bill.status;
        entry.hasConsumption = bill.hasConsumption;
      }
    }
    return { available: true, unpaidAvailable: unpaid.state === "ready", accounts, billFacts };
  } catch {
    return { available: false, unpaidAvailable: false, accounts: new Map(), billFacts: null };
  }
}

/**
 * Vínculos aprovados, lidos só quando há cobrança com produtos: servem para reconhecer a conta só com taxa de rolha
 * (serviço), que nunca terá nota de consumo. Melhor esforço: sem conseguir ler, nada é pulado (a conta segue pendente).
 */
async function serviceCheckLinks(consumption: ConsumptionRead): Promise<ReadonlyMap<string, ProductMapEntry> | null> {
  const withProducts = [...consumption.accounts.values()].some(byAccount => [...byAccount.values()]
    .some(entry => entry.charge && chargeProductLines(entry.charge)));
  if (!withProducts) return null;
  const links = await listProductMap();
  return links.available ? new Map(links.entries.map(entry => [productMapKey(entry.category, entry.productId), entry])) : null;
}
/** Conta pendente cuja cobrança só tem serviço (taxa de rolha): não há mercadoria, então não conta como nota que falta. */
function serviceOnlyCharge(charge: RoutingCharge | null, links: ReadonlyMap<string, ProductMapEntry> | null): boolean {
  if (!charge || !links) return false;
  const lines = chargeProductLines(charge);
  return !!lines && onlyServiceChargeLines(lines, links);
}

export type ReservationNotesOptions = {
  /** Passe quando a página já tiver chamado listInvoices para os mesmos ids. */
  invoices?: InvoiceStore;
  /**
   * O que a página sabe de cada estadia (check-out, cancelada). Com isto, reserva futura, em andamento ou
   * cancelada sem nota mostra "Não se aplica" em hospedagem, e não "Pendente".
   */
  stays?: ReadonlyMap<string, LodgingStayFacts>;
  /**
   * Total da estadia hoje (hospedagem + extras + todo o consumo ativo), por reserva. Com isto, a nota de
   * hospedagem emitida com valor diferente do que a reserva cobra hoje vem com amountMismatch = true.
   */
  stayTotalCents?: ReadonlyMap<string, number>;
  /** Marcações "Cortesia 100% (sem nota)"; sem isto, são lidas aqui. Falha de leitura = nenhuma (tudo como antes). */
  waivers?: LodgingWaiverStore;
};

/**
 * Os dois selos (hospedagem e consumo) de cada reserva, em lote: a leitura de notas de hospedagem que já existia,
 * as cobranças de consumo importado, as notas de consumo e as contas ainda sem pagamento no aplicativo.
 * O estado do consumo vem de consumptionAccountState (consumption-note-routing.ts), a MESMA regra do painel da
 * reserva: só nota de produção conta; nota de teste só acende hasTestNote, e só enquanto a nota de consumo não está
 * ligada em produção (testNoteSignal).
 */
export async function listReservationNotes(externalIds: readonly string[], options: ReservationNotesOptions = {}): Promise<ReservationNotesResult> {
  const ids = [...new Set(externalIds.filter(id => typeof id === "string" && id.length > 0 && id.length <= 120))];
  const nfceProduction = nfceProductionActive();
  const startDate = nfceStartDate();
  // Regra única: desligada ou em teste, o consumo fica pendente (com a frase própria); nunca vai para a hospedagem.
  const routingMode = { nfceProduction, nfceMode: nfceMode(), nfceStartDate: startDate };
  const mode = { environment: "production" as const, nfceProduction, testMode: nfceIssuanceEnvironment() === "homologation" };
  const notes = new Map<string, ReservationNotesSummary>();
  if (!ids.length) return { available: true, lodgingAvailable: true, consumptionAvailable: true, ...mode, notes };
  const [invoiceStore, consumption, waiverStore] = await Promise.all([
    options.invoices ?? listInvoices(ids),
    readConsumption(ids),
    options.waivers ?? listLodgingWaivers(ids).catch(() => ({ available: false, waivers: new Map() }) as LodgingWaiverStore),
  ]);
  const serviceLinks = consumption.available ? await serviceCheckLinks(consumption) : null;
  // Nota emitida fora do sistema: o número verdadeiro vem da nota do portal nacional ligada a ela (migration 13).
  const externalNoteIds = [...invoiceStore.invoices.values()].filter(invoice => invoice.status === "issued" && invoice.number === EXTERNAL_LODGING_NOTE_NUMBER).map(invoice => invoice.id);
  const externalLinks = externalNoteIds.length ? await listExternalNoteLinks(externalNoteIds) : new Map<string, { number: string }>();
  for (const id of ids) {
    const invoice = invoiceStore.invoices.get(id);
    const accounts = [...(consumption.accounts.get(id)?.entries() ?? [])];
    const liveNfceAccountIds = new Set(accounts.filter(([, entry]) => entry.documents.some(document => document.environment === "production"
      && (document.status === "issued" || document.status === "submitting" || document.status === "unknown"))).map(([accountId]) => accountId));
    let lodging: ReservationNotesSummary["lodging"];
    if (!invoiceStore.available) lodging = { state: "unavailable" };
    else if (!invoice) lodging = lodgingNoteStateForStay("pending", options.stays?.get(id));
    else {
      const shown = lodgingNoteStateForStay(lodgingNoteState(invoice.status), options.stays?.get(id));
      const stayTotal = options.stayTotalCents?.get(id);
      const expected = typeof stayTotal === "number" && consumption.available
        ? lodgingNoteExpectedCents(invoice.scope, stayTotal, accounts.flatMap(([, entry]) => entry.charge ? [entry.charge] : []), liveNfceAccountIds,
          { nfceStartDate: startDate, billFacts: consumption.billFacts ?? undefined, invoiceCents: invoice.status === "issued" ? Number(invoice.amount_cents) : null,
            mayCarryConsumption: lodgingNoteMayCarryConsumption(invoice) }) : undefined;
      lodging = { ...shown, status: invoice.status, amountCents: Number(invoice.amount_cents), invoiceId: invoice.id, scope: invoice.scope,
        // Só a nota só de hospedagem que pode ser antiga (pelo texto e pela data gravados nela) aceita valores da regra antiga.
        ...(invoice.scope === "lodging_only" ? { oldRule: lodgingNoteMayCarryConsumption(invoice) } : {}),
        ...(invoice.number === EXTERNAL_LODGING_NOTE_NUMBER ? (externalLinks.get(invoice.id) ? { number: externalLinks.get(invoice.id)!.number } : {})
          : invoice.number ? { number: invoice.number } : {}),
        ...(expected !== undefined ? { expectedAmountCents: expected, amountMismatch: lodgingInvoiceDiffers(invoice, expected) } : {}) };
    }
    // Cortesia 100% (sem nota): sem nota viva a hospedagem fica "Não se aplica"; nota viva nunca é escondida.
    // Sem ler as marcações (tabela ausente ou falha), tudo fica como antes: pendente continua pendente.
    if (waiverStore.available) lodging = applyLodgingWaiver(lodging, waiverStore.waivers.get(id));
    const empty = { count: 0, issuedCount: 0, pendingCount: 0, hasTestNote: false, includedInLodgingCount: 0, awaitingPaymentCount: 0 };
    let consumptionNote: ReservationNotesSummary["consumption"] = { state: "unavailable", ...empty };
    if (consumption.available) {
      // Nota antiga se reconhece pelo que está gravado nela (texto do serviço e data do envio), nunca pela última
      // gravação da linha. Com o total da estadia em mãos, ainda se confere se a sobra fecha com o consumo dela.
      const stayTotalToday = options.stayTotalCents?.get(id);
      const charges = accounts.flatMap(([, entry]) => entry.charge ? [entry.charge] : []);
      const lodgingOnlyTodayCents = typeof stayTotalToday === "number" ? lodgingNoteExpectedCents("lodging_only", stayTotalToday, charges) : null;
      const billFacts = consumption.billFacts ?? undefined;
      const oldLodgingNote = oldLodgingNoteCoverage(invoice, charges, { billFacts, nfceStartDate: startDate, liveNfceAccountIds, lodgingOnlyTodayCents });
      const evaluated = accounts.map(([, entry]) => {
        const result = consumptionAccountState(
          { charge: entry.charge, documents: entry.documents, accountStatus: entry.accountStatus, hasConsumption: entry.hasConsumption },
          { ...routingMode, lodgingInvoice: invoice, liveNfceAccountIds, billFacts, lodgingOnlyTodayCents, oldLodgingNote });
        // Só taxa de rolha (serviço, nunca item da nota): sem mercadoria não há nota de consumo a emitir; não fica pendente.
        return { entry, result: result.state === "pending" && serviceOnlyCharge(entry.charge, serviceLinks) ? { ...result, state: null } : result };
      });
      const counted = evaluated.filter(item => item.result.state !== null);
      const states = counted.map(item => item.result.state as NoteState);
      const issuedCents = counted.filter(item => item.result.state === "issued")
        .reduce((sum, item) => sum + item.entry.documents.filter(document => document.environment === "production" && document.status === "issued")
          .reduce((total, document) => total + document.amountCents, 0), 0);
      const issuedCount = states.filter(state => state === "issued").length;
      // Sem saber da nota de hospedagem não dá para dizer se uma nota antiga já levou o consumo; sem ler o aplicativo
      // não dá para dizer que não há conta aguardando pagamento. Na dúvida, "indisponível", nunca "pendente" ou
      // "não se aplica". O pagamento das contas (data e forma) não decide mais nada aqui: sem ele o consumo continua
      // pendente, que é o que ele é.
      const undecided = (!invoiceStore.available && counted.some(item => item.result.route !== null))
        || (!consumption.unpaidAvailable && !states.length)
        // Nota só de hospedagem viva pode ser nota antiga com consumo dentro: sem o pagamento das contas não dá para
        // reconhecer o consumo que ela levou (conta antiga, conta sem forma de pagamento).
        || (!consumption.billFacts && lodgingNoteMayCarryConsumption(invoice)
          && counted.some(item => item.result.state === "pending" && !!item.entry.charge && isImportedConsumption(item.entry.charge)));
      const state = undecided ? "unavailable" : consumptionNoteState(states);
      // "Aguardando pagamento" já é o nome do estado: não precisa de frase. Os demais levam o motivo da pendência.
      const explained = undecided || state === "awaiting_payment" ? undefined : counted.find(item => item.result.state === state && item.result.message)?.result;
      const detail = explained ? consumptionReasonSentence(explained.reason) ?? explained.message ?? undefined : undefined;
      consumptionNote = {
        state, count: states.length, issuedCount,
        pendingCount: states.filter(item => item === "pending" || item === "rejected" || item === "cancelled").length,
        ...(issuedCount ? { amountCents: issuedCents } : {}),
        // Em produção a marca de nota de teste não chega às telas de reserva (regra única: testNoteSignal).
        hasTestNote: testNoteSignal(evaluated.some(item => item.result.hasTestNote), nfceProduction),
        includedInLodgingCount: states.filter(item => item === "included_in_lodging").length,
        awaitingPaymentCount: states.filter(item => item === "awaiting_payment").length,
        ...(detail ? { detail } : {}),
      };
    }
    notes.set(id, { lodging, consumption: consumptionNote });
  }
  const consumptionAvailable = consumption.available && consumption.unpaidAvailable;
  return { available: invoiceStore.available && consumptionAvailable, lodgingAvailable: invoiceStore.available, consumptionAvailable, ...mode, notes };
}

// ---------------------------------------------------------------------------------------------------------------
// NFC-e emitidas pelo sistema
// ---------------------------------------------------------------------------------------------------------------

export type NfceDocumentFilters = {
  /** Padrão: o ambiente configurado (nfceReadEnvironment). */
  environment?: NfceEnvironment | "all";
  statuses?: readonly NfceDocumentStatus[];
  reservationExternalId?: string;
  accountId?: string;
  /** Várias contas de uma vez (public.room_bills.id). Id fora do formato é ignorado; lista vazia = nenhuma nota. */
  accountIds?: readonly string[];
  /** Número da nota, trecho da chave ou código da reserva. */
  search?: string;
  /** Dias (AAAA-MM-DD) da gravação da nota, no fuso da pousada. */
  from?: string;
  to?: string;
  page?: number;
  pageSize?: number;
};
export type NfceDocumentList = { available: boolean; documents: NfceDocumentSummary[]; total: number; page: number; pageSize: number };

export async function listNfceDocuments(filters: NfceDocumentFilters = {}): Promise<NfceDocumentList> {
  const window = pageWindow(filters.page, filters.pageSize, 50);
  try {
    const { db, property } = await context();
    let query = db.from("nfce_documents").select(NFCE_DOCUMENT_COLUMNS, { count: "exact" }).eq("property_id", property);
    const environment = filters.environment ?? nfceReadEnvironment();
    if (environment !== "all") query = query.eq("environment", environment);
    if (filters.statuses?.length) query = query.in("status", [...filters.statuses]);
    if (filters.reservationExternalId) query = query.eq("reservation_external_id", filters.reservationExternalId);
    if (filters.accountId) {
      if (!UUID.test(filters.accountId)) return { available: true, documents: [], total: 0, page: window.page, pageSize: window.pageSize };
      query = query.eq("account_id", filters.accountId.toLowerCase());
    }
    if (filters.accountIds) {
      const accountIds = [...new Set(filters.accountIds.filter(id => UUID.test(id)).map(id => id.toLowerCase()))];
      if (!accountIds.length) return { available: true, documents: [], total: 0, page: window.page, pageSize: window.pageSize };
      query = query.in("account_id", accountIds);
    }
    const from = isoDay(filters.from); const to = isoDay(filters.to);
    if (from) query = query.gte("created_at", `${from}T00:00:00-03:00`);
    if (to) query = query.lt("created_at", nextDayStart(to));
    const search = searchText(filters.search).replace(/[ .&/]/g, "");
    if (search) {
      query = /^\d+$/.test(search)
        ? (search.length <= 9 ? query.or(`number.eq.${Number(search)},access_key.ilike.%${search}%`) : query.ilike("access_key", `%${search}%`))
        : query.ilike("reservation_reference", `%${search}%`);
    }
    const { data, error, count } = await query.order("created_at", { ascending: false }).order("id").range(window.from, window.to);
    if (error || !data) throw new Error("FISCAL_UNAVAILABLE");
    return { available: true, documents: (data as unknown as NfceDocumentRow[]).map(nfceDocumentFromRow), total: count ?? data.length,
      page: window.page, pageSize: window.pageSize };
  } catch {
    return { available: false, documents: [], total: 0, page: window.page, pageSize: window.pageSize };
  }
}

/** Uma NFC-e pelo id. null = não existe; erro de leitura lança FISCAL_UNAVAILABLE. */
export async function getNfceDocument(id: string): Promise<NfceDocumentSummary | null> {
  if (!UUID.test(id)) return null;
  const { db, property } = await context();
  const { data, error } = await db.from("nfce_documents").select(NFCE_DOCUMENT_COLUMNS).eq("property_id", property).eq("id", id.toLowerCase()).maybeSingle();
  if (error) throw new Error("FISCAL_UNAVAILABLE");
  return data ? nfceDocumentFromRow(data as unknown as NfceDocumentRow) : null;
}

/**
 * A NFC-e com o conteúdo cifrado aberto (XML assinado, nfeProc, CPF do consumidor). Só para rota de XML/PDF,
 * consulta e cancelamento; nunca devolver o payload inteiro a uma tela nem registrar em log.
 */
export async function getNfceDocumentPayload(id: string): Promise<{ document: NfceDocumentSummary; payload: NfceSealedPayload } | null> {
  if (!UUID.test(id)) return null;
  const { db, property } = await context();
  const { data, error } = await db.from("nfce_documents").select("*").eq("property_id", property).eq("id", id.toLowerCase()).maybeSingle();
  if (error) throw new Error("FISCAL_UNAVAILABLE");
  if (!data) return null;
  const row = data as NfceDocumentRowWithPayload;
  if (row.property_id !== property) throw new Error("FISCAL_SCOPE_INVALID");
  return { document: nfceDocumentFromRow(row), payload: unsealNfcePayload(row) };
}

/** Quantas notas, no máximo, têm o conteúdo aberto de uma vez para ler o cliente. */
const CONSUMER_READ_LIMIT = 50;
/**
 * Cliente das notas de consumo pedidas (CPF ou CNPJ MASCARADO e o nome), lido do conteúdo cifrado, para o cartão da
 * nota. Abre o conteúdo só para ler isso: o documento inteiro nunca sai daqui e nada vai para log. Só as notas
 * marcadas com cliente identificado são abertas. Nota sem cliente, que não abre ou que não pôde ser lida agora fica
 * fora do mapa (o cartão segue sem o cliente; a leitura nunca derruba o painel).
 */
export async function listNfceConsumers(ids: readonly string[]): Promise<Map<string, NfceConsumerView>> {
  const consumers = new Map<string, NfceConsumerView>();
  const wanted = [...new Set(ids.filter(id => typeof id === "string" && UUID.test(id)).map(id => id.toLowerCase()))].slice(0, CONSUMER_READ_LIMIT);
  if (!wanted.length) return consumers;
  try {
    const { db, property } = await context();
    const { data, error } = await db.from("nfce_documents").select("id,property_id,environment,account_id,request_id,sealed_payload")
      .eq("property_id", property).eq("consumer_identified", true).in("id", wanted);
    if (error || !Array.isArray(data)) return consumers;
    for (const row of data as Pick<NfceDocumentRowWithPayload, "id" | "property_id" | "environment" | "account_id" | "request_id" | "sealed_payload">[]) {
      if (row.property_id !== property) continue;
      try {
        const view = nfceConsumerView(unsealNfcePayload(row).consumer);
        if (view) consumers.set(String(row.id).toLowerCase(), view);
      } catch { continue; }
    }
  } catch { /* sem a leitura, o cartão só não mostra o cliente */ }
  return consumers;
}

/**
 * Quem recebeu uma nota de consumo EMITIDA em produção (CPF ou CNPJ inteiro, nome, e-mail e telefone), lido do
 * conteúdo cifrado da própria nota, para o cadastro de clientes. consumer null = nota sem cliente identificado.
 * O documento nunca vai para log nem sai daqui para a tela.
 */
export async function issuedNfceRecipient(id: string): Promise<
  | { state: "issued"; externalId: string; reference: string; consumer: { document: string; name: string | null; email: string | null; phone: string | null } | null }
  | { state: "not_issued" } | { state: "unavailable" }> {
  if (!UUID.test(id)) return { state: "not_issued" };
  try {
    const { db, property } = await context();
    const { data, error } = await db.from("nfce_documents")
      .select("id,property_id,environment,status,account_id,request_id,reservation_external_id,reservation_reference,consumer_identified,sealed_payload")
      .eq("property_id", property).eq("id", id.toLowerCase()).maybeSingle();
    if (error) return { state: "unavailable" };
    const row = data as (Pick<NfceDocumentRowWithPayload, "id" | "property_id" | "environment" | "account_id" | "request_id" | "sealed_payload">
      & { status: string; reservation_external_id: string; reservation_reference: string; consumer_identified: boolean }) | null;
    if (!row || row.property_id !== property || row.status !== "issued" || row.environment !== "production") return { state: "not_issued" };
    if (!row.consumer_identified) return { state: "issued", externalId: row.reservation_external_id, reference: row.reservation_reference, consumer: null };
    const consumer = unsealNfcePayload(row).consumer;
    const cnpj = typeof consumer?.cnpj === "string" && /^\d{14}$/.test(consumer.cnpj) ? consumer.cnpj : null;
    const cpf = typeof consumer?.cpf === "string" && /^\d{11}$/.test(consumer.cpf) ? consumer.cpf : null;
    const document = cnpj ?? cpf;
    const textOf = (value: unknown) => typeof value === "string" && value.trim() ? value.trim() : null;
    return { state: "issued", externalId: row.reservation_external_id, reference: row.reservation_reference,
      consumer: document ? { document, name: textOf(consumer?.name), email: textOf(consumer?.email), phone: textOf(consumer?.phone) } : null };
  } catch {
    return { state: "unavailable" };
  }
}

/** Quantas notas de teste aceitas são abertas para ler a versão do QR Code. */
const TEST_PROOF_CANDIDATES = 10;
/**
 * Versões de QR Code das notas de TESTE que a SEFAZ aceitou (emitidas ou canceladas depois, sempre com protocolo),
 * lidas do XML autorizado guardado cifrado. Serve à emissão: a primeira nota de verdade só sai se já houve nota de
 * teste aceita com a mesma versão. Abre o conteúdo cifrado só para ler esse número; nada do conteúdo sai daqui.
 * available=false = não foi possível ler agora (nunca vira "nenhuma").
 */
export async function listAcceptedTestQrVersions(): Promise<{ available: boolean; versions: string[] }> {
  try {
    const { db, property } = await context();
    const { data, error } = await db.from("nfce_documents").select("*").eq("property_id", property).eq("environment", "homologation")
      .in("status", ["issued", "cancelled"]).order("created_at", { ascending: false }).limit(TEST_PROOF_CANDIDATES);
    if (error || !data) throw new Error("FISCAL_UNAVAILABLE");
    const versions = new Set<string>();
    for (const row of data as NfceDocumentRowWithPayload[]) {
      if (row.property_id !== property || !row.protocol) continue;
      let xml: string | undefined;
      try { xml = unsealNfcePayload(row).nfeProcXml; } catch { continue; }
      // qrCode: ...?p=<chave>|<versão>|<ambiente>[|...]. O que interessa é a versão com que a SEFAZ autorizou.
      const qrCode = /<qrCode>(?:<!\[CDATA\[)?\s*([^<\]]+)/.exec(xml ?? "")?.[1] ?? "";
      const version = /[?&]p=\d{44}\|/.test(qrCode) ? qrCode.split("|")[1] : undefined;
      if (version && /^\d{1,2}$/.test(version)) versions.add(version);
    }
    return { available: true, versions: [...versions].sort() };
  } catch {
    return { available: false, versions: [] };
  }
}

/** Histórico de uma NFC-e (sem conteúdo cifrado), do mais recente para o mais antigo. */
export async function listNfceDocumentEvents(id: string): Promise<NfceDocumentEvent[]> {
  if (!UUID.test(id)) return [];
  const { db, property } = await context();
  const { data, error } = await db.from("nfce_document_events").select("status,revision,actor,rejection_code,rejection_message,protocol,created_at")
    .eq("property_id", property).eq("document_id", id.toLowerCase()).order("revision", { ascending: false }).limit(100);
  if (error || !data) throw new Error("FISCAL_UNAVAILABLE");
  return (data as { status: NfceDocumentStatus; revision: number; actor: string; rejection_code: string | null; rejection_message: string | null; protocol: string | null; created_at: string }[])
    .map(row => ({ status: row.status, revision: Number(row.revision), actor: row.actor, rejectionCode: row.rejection_code,
      rejectionMessage: row.rejection_message, protocol: row.protocol, createdAt: row.created_at }));
}

// ---------------------------------------------------------------------------------------------------------------
// Documentos recebidos (NF-e e CT-e da Distribuição DFe)
// ---------------------------------------------------------------------------------------------------------------

export type DfeDocumentFilters = {
  source: DfeSource;
  /** Mês de emissão, AAAA-MM. */
  month?: string;
  /** Nome do fornecedor, CNPJ/CPF ou trecho da chave. */
  search?: string;
  issuerDocument?: string;
  minAmountCents?: number;
  maxAmountCents?: number;
  situation?: DfeSituation;
  /** Padrão: notas (resumo e completa). "event" lista os eventos. */
  kind?: "notes" | Extract<DfeDocumentKind, "summary" | "full" | "event">;
};
export type DfePagination = { page?: number; pageSize?: number };
export type DfeDocumentList = { available: boolean; documents: DfeDocumentSummary[]; total: number; page: number; pageSize: number };

function monthRange(month: string | undefined): { from: string; to: string } | null {
  if (!month || !/^20\d{2}-(0[1-9]|1[0-2])$/.test(month)) return null;
  const [year, index] = month.split("-").map(Number);
  const next = index === 12 ? `${year + 1}-01` : `${year}-${String(index + 1).padStart(2, "0")}`;
  return { from: `${month}-01T00:00:00-03:00`, to: `${next}-01T00:00:00-03:00` };
}
const cents = (value: number | undefined) => typeof value === "number" && Number.isSafeInteger(value) && value >= 0 ? value : null;

/** Uma linha por nota recebida (a completa vence o resumo), da mais recente para a mais antiga. */
export async function listDfeDocuments(filters: DfeDocumentFilters, pagination: DfePagination = {}): Promise<DfeDocumentList> {
  const window = pageWindow(pagination.page, pagination.pageSize, 50);
  const unavailable = { available: false, documents: [], total: 0, page: window.page, pageSize: window.pageSize };
  if (filters.source !== "nfe" && filters.source !== "cte") return unavailable;
  try {
    const { db, property } = await context();
    let query = db.from("fiscal_dfe_documents").select(DFE_DOCUMENT_COLUMNS, { count: "exact" })
      .eq("property_id", property).eq("source", filters.source);
    const kind = filters.kind ?? "notes";
    if (kind === "event") query = query.eq("kind", "event");
    else {
      query = (kind === "notes" ? query.in("kind", ["summary", "full"]) : query.eq("kind", kind)).eq("is_current", true);
      if (filters.situation) query = query.eq("situation", filters.situation);
    }
    const range = monthRange(filters.month);
    if (range) query = query.gte("issued_at", range.from).lt("issued_at", range.to);
    const issuer = (filters.issuerDocument ?? "").replace(/\D/g, "");
    if (issuer.length === 11 || issuer.length === 14) query = query.eq("issuer_document", issuer);
    const minimum = cents(filters.minAmountCents); const maximum = cents(filters.maxAmountCents);
    if (minimum !== null) query = query.gte("amount_cents", minimum);
    if (maximum !== null) query = query.lte("amount_cents", maximum);
    const search = searchText(filters.search);
    const digits = search.replace(/[ ./-]/g, "");
    if (/^\d{3,44}$/.test(digits)) query = query.or(`access_key.ilike.%${digits}%,issuer_document.ilike.%${digits}%`);
    else if (search) query = query.ilike("issuer_name", `%${search}%`);
    const { data, error, count } = await query.order("issued_at", { ascending: false, nullsFirst: false })
      .order("nsu", { ascending: false }).range(window.from, window.to);
    if (error || !data) throw new Error("FISCAL_UNAVAILABLE");
    return { available: true, documents: (data as unknown as DfeDocumentRow[]).map(dfeDocumentFromRow), total: count ?? data.length,
      page: window.page, pageSize: window.pageSize };
  } catch {
    return unavailable;
  }
}

/** Um documento recebido pelo id. null = não existe; erro de leitura lança FISCAL_UNAVAILABLE. */
export async function getDfeDocument(id: string): Promise<DfeDocumentSummary | null> {
  if (!UUID.test(id)) return null;
  const { db, property } = await context();
  const { data, error } = await db.from("fiscal_dfe_documents").select(DFE_DOCUMENT_COLUMNS).eq("property_id", property).eq("id", id.toLowerCase()).maybeSingle();
  if (error) throw new Error("FISCAL_UNAVAILABLE");
  return data ? dfeDocumentFromRow(data as unknown as DfeDocumentRow) : null;
}

/**
 * O XML original de um documento recebido, aberto com FISCAL_ARCHIVE_KEY_BASE64 e conferido pelo SHA-256.
 * Só para rota de download/PDF; nunca registrar o conteúdo em log.
 */
export async function getDfeDocumentXml(id: string): Promise<{ document: DfeDocumentSummary; xml: Buffer } | null> {
  if (!UUID.test(id)) return null;
  const { db, property } = await context();
  const { data, error } = await db.from("fiscal_dfe_documents")
    .select(`${DFE_DOCUMENT_COLUMNS},payload_sha256,payload_ciphertext,payload_iv,payload_tag`)
    .eq("property_id", property).eq("id", id.toLowerCase()).maybeSingle();
  if (error) throw new Error("FISCAL_UNAVAILABLE");
  if (!data) return null;
  const row = data as unknown as DfeDocumentRow & { payload_sha256: string; payload_ciphertext: string; payload_iv: string; payload_tag: string };
  const archiveKey = Buffer.from(process.env.FISCAL_ARCHIVE_KEY_BASE64 ?? "", "base64");
  if (archiveKey.length !== 32) throw new Error("FISCAL_ARCHIVE_KEY_MISSING");
  try {
    return { document: dfeDocumentFromRow(row), xml: decryptAdnOriginal(row, archiveKey) };
  } catch {
    throw new Error("FISCAL_PAYLOAD_INVALID");
  } finally {
    archiveKey.fill(0);
  }
}

// ---------------------------------------------------------------------------------------------------------------
// Situação da coleta por fonte
// ---------------------------------------------------------------------------------------------------------------

type DfeCursorRow = {
  source: FiscalCollectionSource; ult_nsu: string; max_nsu: string; blocked_until: string | null; last_checked_at: string | null;
  last_status: DfeRunStatus | null; last_status_code: string | null; last_message: string | null; gaps: unknown; running_since: string | null;
};
const latest = (...values: (string | null | undefined)[]) => values.filter((value): value is string => !!value && Number.isFinite(Date.parse(value)))
  .sort((a, b) => Date.parse(a) - Date.parse(b)).at(-1) ?? null;

/**
 * Última coleta, bloqueio e próxima consulta permitida de cada fonte, sempre na ordem NFS-e, NF-e, CT-e.
 * A NFS-e junta o cursor do ADN (produção) com a linha de trava em fiscal_dfe_cursors, quando existir.
 */
export async function getDfeSourceStatuses(now: Date = new Date()): Promise<DfeSourceStatus[]> {
  const empty = (source: FiscalCollectionSource, available: boolean): DfeSourceStatus => ({
    source, label: FISCAL_SOURCE_LABELS[source], available, lastCheckedAt: null, lastStatus: null, lastStatusCode: null, lastMessage: null,
    blockedUntil: null, nextAllowedAt: null, running: false, runningSince: null, ultNsu: null, maxNsu: null, pendingGaps: 0, due: available,
  });
  let cursors: { ok: boolean; rows: DfeCursorRow[] } = { ok: false, rows: [] };
  let adn: { ok: boolean; row: { last_nsu: number | string; last_checked_at: string | null } | null } = { ok: false, row: null };
  try {
    const { db, property } = await context();
    const [cursorResult, adnResult] = await Promise.all([
      db.from("fiscal_dfe_cursors").select("source,ult_nsu,max_nsu,blocked_until,last_checked_at,last_status,last_status_code,last_message,gaps,running_since").eq("property_id", property),
      db.from("fiscal_adn_cursors").select("last_nsu,last_checked_at").eq("property_id", property).eq("environment", "production").maybeSingle(),
    ]);
    if (!cursorResult.error && cursorResult.data) cursors = { ok: true, rows: cursorResult.data as DfeCursorRow[] };
    if (!adnResult.error) adn = { ok: true, row: adnResult.data as { last_nsu: number | string; last_checked_at: string | null } | null };
  } catch {
    return FISCAL_COLLECTION_SOURCES.map(source => empty(source, false));
  }
  const time = now.getTime();
  return FISCAL_COLLECTION_SOURCES.map(source => {
    const available = source === "nfse" ? adn.ok : cursors.ok;
    const row = cursors.rows.find(cursor => cursor.source === source);
    const status = empty(source, available);
    if (!available) return status;
    status.lastCheckedAt = latest(row?.last_checked_at, source === "nfse" ? adn.row?.last_checked_at : null);
    status.lastStatus = row?.last_status ?? null;
    status.lastStatusCode = row?.last_status_code ?? null;
    status.lastMessage = row?.last_message ?? null;
    status.ultNsu = source === "nfse" ? (adn.row ? String(adn.row.last_nsu) : null) : row?.ult_nsu ?? null;
    status.maxNsu = source === "nfse" ? null : row?.max_nsu ?? null;
    status.pendingGaps = source !== "nfse" && Array.isArray(row?.gaps) ? row.gaps.length : 0;
    const runningSince = row?.running_since && time - Date.parse(row.running_since) < DFE_RUN_STALE_MS ? row.running_since : null;
    status.running = runningSince !== null;
    status.runningSince = runningSince;
    status.blockedUntil = row?.blocked_until && Date.parse(row.blocked_until) > time ? row.blocked_until : null;
    const intervalEnd = status.lastCheckedAt ? new Date(Date.parse(status.lastCheckedAt) + DFE_MIN_INTERVAL_MS).toISOString() : null;
    const next = latest(status.blockedUntil, intervalEnd);
    status.nextAllowedAt = next && Date.parse(next) > time ? next : null;
    status.due = !status.running && status.nextAllowedAt === null;
    return status;
  });
}

// ---------------------------------------------------------------------------------------------------------------
// Vínculo de produtos
// ---------------------------------------------------------------------------------------------------------------

/**
 * Vínculos entre produto real e linha do catálogo contábil. Por padrão só os APROVADOS (é o que a emissão pode
 * usar); includeRemoved traz também os removidos, para a tela de Produtos.
 */
export async function listProductMap(options: { includeRemoved?: boolean } = {}): Promise<{ available: boolean; entries: ProductMapEntry[] }> {
  try {
    const { db, property } = await context();
    const entries: ProductMapEntry[] = [];
    for (let start = 0; ; start += 500) {
      let query = db.from("fiscal_product_map")
        .select("category,product_id,catalog_version,catalog_source_row,product_name,status,revision,actor,note,updated_at").eq("property_id", property);
      if (!options.includeRemoved) query = query.eq("status", "approved");
      const { data, error } = await query.order("category").order("product_id").range(start, start + 499);
      if (error || !data) throw new Error("FISCAL_UNAVAILABLE");
      for (const row of data as Omit<ProductMapRow, "property_id" | "created_at">[]) {
        entries.push({ category: row.category as ConsumptionCategory, productId: row.product_id, catalogVersion: row.catalog_version,
          catalogSourceRow: Number(row.catalog_source_row), productName: row.product_name, status: row.status, revision: Number(row.revision),
          actor: row.actor, note: row.note, updatedAt: row.updated_at });
      }
      if (data.length < 500) break;
    }
    return { available: true, entries };
  } catch {
    return { available: false, entries: [] };
  }
}

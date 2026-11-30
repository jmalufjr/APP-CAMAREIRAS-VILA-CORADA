import "server-only";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { DOMParser, type Element } from "@xmldom/xmldom";
import { decryptAdnOriginal } from "@/gestao/lib/integrations/fiscal/adn-payload.server";
import { invoiceCheckoutPassed, type InvoiceSummary } from "@/gestao/lib/integrations/fiscal/invoice";
import { listInvoices } from "@/gestao/lib/integrations/fiscal/invoice.server";
import { listDfeDocuments, listNfceDocuments, listReservationNotes } from "@/gestao/lib/integrations/fiscal/notes-read.server";
import type { DfeDocumentSummary, DfeSource, FiscalCollectionSource, NfceEnvironment, ReservationNotesSummary } from "@/gestao/lib/integrations/fiscal/notes-contract";
import { purchaseCouponTotals } from "@/gestao/lib/integrations/fiscal/purchase-coupons";
import { listPurchaseCoupons, type PurchaseCouponRead } from "@/gestao/lib/integrations/fiscal/purchase-coupons.server";
import type { StaysReservationCore } from "@/gestao/lib/integrations/stays/stays-contract";
import { getStaysHospitalitySnapshotForPage } from "@/gestao/lib/integrations/stays/stays-hospitality.server";
import { emissionNeed, type EmissionNeed } from "./emissao/emission-board";
import { dayKey, isMonthKey, normalizeText } from "./fiscal-format";
import { dfeTotals, issuedConsumptionNotes, issuedConsumptionTotals, type IssuedConsumptionNote } from "./recebidas/received-view";

/**
 * Leituras próprias das telas fiscais, para o que as leituras compartilhadas (notes-read.server.ts e os
 * módulos do acervo) ainda não entregam: quadro de pendências por reserva, notas de serviço recebidas com
 * fornecedor e valor, busca no arquivo histórico e contagens. Só leitura; nada aqui escreve nem chama a SEFAZ.
 * Falha de leitura nunca vira "não existe": cada função devolve um estado "unavailable".
 */

const PROPERTY_NAME = "Vila Corada";
const PAGE_SIZE = 50;
const SCAN_LIMIT = 300;

type Db = SupabaseClient<any, any, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

async function context(): Promise<{ db: Db; property: string } | null> {
  if (!process.env.SUPABASE_URL || !process.env.SUPABASE_SERVICE_ROLE_KEY) return null;
  const db = createClient(process.env.SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY,
    { db: { schema: "gestao" }, auth: { persistSession: false, autoRefreshToken: false } });
  const { data, error } = await db.from("properties").select("id").eq("name", PROPERTY_NAME).maybeSingle();
  if (error || !data?.id) throw new Error("FISCAL_UNAVAILABLE");
  return { db, property: data.id as string };
}

/** Início e fim (exclusivo) de um mês AAAA-MM no fuso da pousada. */
function monthRange(month: string): { from: string; to: string } {
  const [year, index] = month.split("-").map(Number);
  const next = index === 12 ? `${year + 1}-01` : `${year}-${String(index + 1).padStart(2, "0")}`;
  return { from: `${month}-01T00:00:00-03:00`, to: `${next}-01T00:00:00-03:00` };
}

/** Só letras, números, espaço e pontuação comum: o texto entra num filtro do banco. */
function safeSearch(value: string | undefined): string {
  return (value ?? "").normalize("NFC").replace(/[^\p{L}\p{N} .&-]/gu, " ").replace(/\s+/g, " ").trim().slice(0, 60);
}

// ---------------------------------------------------------------------------------------------------------------
// Quadro de pendências: reservas encerradas e o que falta emitir em cada uma
// ---------------------------------------------------------------------------------------------------------------

export type EmissionRow = { reservation: StaysReservationCore; notes: ReservationNotesSummary; need: EmissionNeed };
export type EmissionBoard =
  | { state: "unavailable"; reason: "reservations" | "notes" }
  | { state: "ready"; rows: EmissionRow[];
      /** Ambiente em que uma nota de consumo emitida AGORA sairia: "homologation" = só nota de teste. */
      environment: NfceEnvironment;
      /** A nota de consumo está valendo de verdade (ligada e em produção): é a regra de consumption-note-routing.ts. */
      nfceProduction: boolean;
      lodgingAvailable: boolean; consumptionAvailable: boolean;
      invoices: ReadonlyMap<string, InvoiceSummary> };

/**
 * Reservas de hóspedes com check-out já passado (a partir de sinceDay, quando informado), com os dois selos.
 * Uma leitura das reservas, uma das notas de hospedagem e a leitura em lote das notas de consumo.
 */
export async function loadEmissionBoard(sinceDay: string | null): Promise<EmissionBoard> {
  const [source, invoices] = await Promise.all([getStaysHospitalitySnapshotForPage(), listInvoices()]);
  if (source.state !== "connected") return { state: "unavailable", reason: "reservations" };
  const closed = source.reservations.filter(reservation =>
    (reservation.status === "reserved" || reservation.status === "booked" || reservation.status === "contract")
    && (!sinceDay || reservation.checkOutDate >= sinceDay)
    && invoiceCheckoutPassed(reservation.checkOutDate, reservation.checkOutTime));
  const result = await listReservationNotes(closed.map(reservation => reservation.externalId), { invoices });
  if (!result.lodgingAvailable && !result.consumptionAvailable) return { state: "unavailable", reason: "notes" };
  const rows = closed.flatMap(reservation => {
    const notes = result.notes.get(reservation.externalId);
    return notes ? [{ reservation, notes, need: emissionNeed(notes) }] : [];
  }).sort((a, b) => b.reservation.checkOutDate.localeCompare(a.reservation.checkOutDate)
    || a.reservation.reference.localeCompare(b.reservation.reference));
  // Os selos só contam nota de produção (result.environment é sempre "production"); quem diz se o servidor está
  // no ambiente de teste é testMode.
  return { state: "ready", rows, environment: result.testMode ? "homologation" : "production", nfceProduction: result.nfceProduction,
    lodgingAvailable: result.lodgingAvailable,
    consumptionAvailable: result.consumptionAvailable, invoices: invoices.invoices };
}

// ---------------------------------------------------------------------------------------------------------------
// Notas de serviço recebidas (acervo nacional): fornecedor, número e valor saem do XML arquivado
// ---------------------------------------------------------------------------------------------------------------

export type ReceivedServiceNote = {
  nsu: string;
  /** Quando o documento apareceu na distribuição nacional. */
  receivedAt: string;
  issuedAt: string | null;
  providerName: string | null;
  providerDocument: string | null;
  number: string | null;
  amountCents: number | null;
  cancelled: boolean;
  /** false quando o original não pôde ser aberto (a linha aparece, sem os dados de dentro da nota). */
  readable: boolean;
};
export type ReceivedServiceNoteList =
  | { state: "unavailable"; reason: "configuration" | "database" }
  | { state: "ready"; notes: ReceivedServiceNote[]; total: number; page: number; pageCount: number;
      /** Soma do mês escolhido (sem as canceladas); null quando nenhum mês foi escolhido. */
      totals: { count: number; amountCents: number; cancelled: number } | null;
      /** true quando o filtro alcançou o limite de leitura e pode haver mais notas do que as mostradas. */
      truncated: boolean };

type AdnRow = { nsu: number | string; access_key: string; generated_at: string; payload_sha256: string; payload_ciphertext: string; payload_iv: string; payload_tag: string };

function child(parent: Element | null, name: string): Element | null {
  if (!parent) return null;
  for (const node of Array.from(parent.childNodes)) {
    if (node.nodeType === 1 && (node as Element).localName === name) return node as Element;
  }
  return null;
}
function at(parent: Element | null, path: string): Element | null {
  return path.split("/").reduce<Element | null>((current, name) => child(current, name), parent);
}
function text(parent: Element | null, path: string): string | null {
  const value = at(parent, path)?.textContent?.replace(/\s+/g, " ").trim() ?? "";
  return value || null;
}
function decimalCents(value: string | null): number | null {
  if (!value || !/^\d{1,13}(\.\d{1,2})?$/.test(value)) return null;
  const [whole, fraction = ""] = value.split(".");
  return Number(whole) * 100 + Number(fraction.padEnd(2, "0"));
}

/** Lê do XML arquivado só o que a lista mostra. Qualquer estranheza devolve null (a linha fica sem os dados). */
export function readServiceNote(xml: string): Pick<ReceivedServiceNote, "issuedAt" | "providerName" | "providerDocument" | "number" | "amountCents"> | null {
  if (xml.length > 8_000_000 || /<!DOCTYPE|<!ENTITY/i.test(xml)) return null;
  try {
    const root = new DOMParser({ onError: () => { throw new Error("FISCAL_XML_INVALID"); } }).parseFromString(xml, "text/xml").documentElement;
    if (!root || root.localName !== "NFSe") return null;
    const info = child(root, "infNFSe");
    const dps = at(info, "DPS/infDPS");
    if (!info) return null;
    const issued = text(dps, "dhEmi") ?? text(info, "dhProc");
    return {
      issuedAt: issued && Number.isFinite(Date.parse(issued)) ? issued : null,
      providerName: text(info, "emit/xNome"),
      providerDocument: text(info, "emit/CNPJ") ?? text(info, "emit/CPF"),
      number: text(info, "nNFSe"),
      amountCents: decimalCents(text(info, "valores/vLiq")) ?? decimalCents(text(dps, "valores/vServPrest/vServ")),
    };
  } catch {
    return null;
  }
}

function archiveKey(): Buffer | null {
  const key = Buffer.from(process.env.FISCAL_ARCHIVE_KEY_BASE64 ?? "", "base64");
  return key.length === 32 ? key : null;
}

async function cancelledKeys(db: Db, property: string, keys: readonly string[]): Promise<Set<string>> {
  const cancelled = new Set<string>();
  for (let start = 0; start < keys.length; start += 80) {
    const { data, error } = await db.from("fiscal_adn_entries").select("access_key,event_type")
      .eq("property_id", property).eq("environment", "production").eq("document_type", "EVENTO")
      .in("access_key", keys.slice(start, start + 80)).limit(1000);
    if (error) throw new Error("FISCAL_UNAVAILABLE");
    for (const row of data ?? []) if (/(?:CANCEL|101101)/i.test(String(row.event_type ?? ""))) cancelled.add(String(row.access_key));
  }
  return cancelled;
}

/**
 * Notas de serviço em que a pousada é a tomadora. Com mês ou busca, lê até 300 notas do período, abre cada
 * original para achar fornecedor e valor e filtra em memória; sem filtro, abre só a página pedida.
 */
export async function listReceivedServiceNotes(filters: { month?: string | null; search?: string; page?: number }): Promise<ReceivedServiceNoteList> {
  let scope: Awaited<ReturnType<typeof context>>;
  try { scope = await context(); } catch { return { state: "unavailable", reason: "database" }; }
  if (!scope) return { state: "unavailable", reason: "configuration" };
  const { db, property } = scope;
  const month = isMonthKey(filters.month) ? filters.month : null;
  const search = normalizeText(filters.search);
  const scan = month !== null || search !== "";
  const requested = Number.isSafeInteger(filters.page) && filters.page! >= 1 ? filters.page! : 1;
  const key = archiveKey();
  try {
    let query = db.from("fiscal_adn_entries")
      .select("nsu,access_key,generated_at,payload_sha256,payload_ciphertext,payload_iv,payload_tag", { count: "exact" })
      .eq("property_id", property).eq("environment", "production").eq("document_type", "NFSE")
      .contains("company_roles", ["recipient"]).order("nsu", { ascending: false });
    if (month) { const range = monthRange(month); query = query.gte("generated_at", range.from).lt("generated_at", range.to); }
    const window = scan ? { from: 0, to: SCAN_LIMIT - 1 } : { from: (requested - 1) * PAGE_SIZE, to: requested * PAGE_SIZE - 1 };
    const { data, error, count } = await query.range(window.from, window.to);
    if (error || !data) return { state: "unavailable", reason: "database" };
    const rows = data as AdnRow[];
    const cancelled = await cancelledKeys(db, property, rows.map(row => row.access_key));
    let notes: ReceivedServiceNote[] = rows.map(row => {
      let inner: ReturnType<typeof readServiceNote> = null;
      if (key) {
        try { inner = readServiceNote(decryptAdnOriginal(row, key).toString("utf8")); } catch { inner = null; }
      }
      return { nsu: String(row.nsu), receivedAt: row.generated_at, issuedAt: inner?.issuedAt ?? null, providerName: inner?.providerName ?? null,
        providerDocument: inner?.providerDocument ?? null, number: inner?.number ?? null, amountCents: inner?.amountCents ?? null,
        cancelled: cancelled.has(row.access_key), readable: inner !== null };
    });
    if (!scan) {
      const total = count ?? notes.length;
      return { state: "ready", notes, total, page: requested, pageCount: Math.max(1, Math.ceil(total / PAGE_SIZE)), totals: null, truncated: false };
    }
    if (search) {
      const digits = search.replace(/\D/g, "");
      notes = notes.filter(note => normalizeText(note.providerName).includes(search)
        || (digits.length >= 3 && ((note.providerDocument ?? "").includes(digits) || (note.number ?? "").includes(digits))));
    }
    const valid = notes.filter(note => !note.cancelled);
    const pageCount = Math.max(1, Math.ceil(notes.length / PAGE_SIZE));
    const page = Math.min(pageCount, requested);
    return {
      state: "ready", notes: notes.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE), total: notes.length, page, pageCount,
      totals: month ? { count: valid.length, amountCents: valid.reduce((sum, note) => sum + (note.amountCents ?? 0), 0), cancelled: notes.length - valid.length } : null,
      truncated: (count ?? rows.length) > rows.length,
    };
  } catch {
    return { state: "unavailable", reason: "database" };
  } finally {
    key?.fill(0);
  }
}

// ---------------------------------------------------------------------------------------------------------------
// Arquivo histórico (documentos importados antes da coleta direta na SEFAZ)
// ---------------------------------------------------------------------------------------------------------------

export type ArchiveModel = "all" | "NFE" | "CTE";
export type ArchiveRole = "all" | "issuer" | "recipient" | "other";
export type ArchiveEntry = {
  id: string; model: string; company_role: string; access_key_suffix: string; issued_at: string | null; pdf_available: boolean;
  supplier_name: string | null; note_amount_cents: number | null;
};
export type ArchiveCoverageRow = { period: string; cutoff_date: string; source_rows: number; imported_rows: number };
export type ArchiveList =
  | { state: "unavailable"; reason: "configuration" | "database" }
  | { state: "ready"; entries: ArchiveEntry[]; total: number; page: number; pageCount: number; coverage: ArchiveCoverageRow[];
      totals: { count: number; amountCents: number } | null };

const ARCHIVE_MODELS = ["NFE", "CTE"] as const;

export async function listHistoricalArchive(filters: { model: ArchiveModel; role: ArchiveRole; period: string | null; search?: string; page?: number }): Promise<ArchiveList> {
  let scope: Awaited<ReturnType<typeof context>>;
  try { scope = await context(); } catch { return { state: "unavailable", reason: "database" }; }
  if (!scope) return { state: "unavailable", reason: "configuration" };
  const { db, property } = scope;
  const period = isMonthKey(filters.period) ? filters.period : null;
  const search = safeSearch(filters.search);
  const scoped = (columns: string, options?: { count: "exact"; head?: boolean }) => {
    let query = db.from("fiscal_sieg_documents").select(columns, options).eq("property_id", property);
    query = filters.model === "all" ? query.in("model", [...ARCHIVE_MODELS]) : query.eq("model", filters.model);
    if (filters.role !== "all") query = query.eq("company_role", filters.role);
    if (period) query = query.eq("source_period", period);
    if (search) query = query.ilike("supplier_name", `%${search}%`);
    return query;
  };
  try {
    const [counted, coverage, amounts] = await Promise.all([
      scoped("id", { count: "exact", head: true }),
      db.from("fiscal_sieg_coverage").select("period,cutoff_date,source_rows,imported_rows").eq("property_id", property).order("period", { ascending: true }),
      period ? scoped("note_amount_cents").range(0, 1999) : Promise.resolve(null),
    ]);
    if (counted.error || coverage.error || (amounts && amounts.error)) return { state: "unavailable", reason: "database" };
    const total = counted.count ?? 0;
    const pageCount = Math.max(1, Math.ceil(total / PAGE_SIZE));
    const requested = Number.isSafeInteger(filters.page) && filters.page! >= 1 ? filters.page! : 1;
    const page = Math.min(pageCount, requested);
    const list = await scoped("id,model,company_role,access_key_suffix,issued_at,pdf_available,supplier_name,note_amount_cents")
      .order("issued_at", { ascending: false, nullsFirst: false }).order("imported_at", { ascending: false })
      .range((page - 1) * PAGE_SIZE, page * PAGE_SIZE - 1);
    if (list.error || !list.data) return { state: "unavailable", reason: "database" };
    const amountRows = (amounts?.data ?? []) as unknown as { note_amount_cents: number | string | null }[];
    return {
      state: "ready", entries: (list.data as unknown as ArchiveEntry[]).map(entry => ({ ...entry,
        note_amount_cents: entry.note_amount_cents === null ? null : Number(entry.note_amount_cents) })),
      total, page, pageCount, coverage: (coverage.data ?? []) as ArchiveCoverageRow[],
      totals: period ? { count: total, amountCents: amountRows.reduce((sum, row) => sum + (row.note_amount_cents === null ? 0 : Number(row.note_amount_cents)), 0) } : null,
    };
  } catch {
    return { state: "unavailable", reason: "database" };
  }
}

// ---------------------------------------------------------------------------------------------------------------
// Contagens para a Visão geral e a Situação
// ---------------------------------------------------------------------------------------------------------------

/** Quantos documentos recebidos estão guardados por fonte. null = não foi possível contar. */
export async function storedDocumentCounts(): Promise<Record<FiscalCollectionSource, number | null>> {
  const empty: Record<FiscalCollectionSource, number | null> = { nfse: null, nfe: null, cte: null };
  let scope: Awaited<ReturnType<typeof context>>;
  try { scope = await context(); } catch { return empty; }
  if (!scope) return empty;
  const { db, property } = scope;
  const settled = await Promise.allSettled([
    db.from("fiscal_adn_entries").select("nsu", { count: "exact", head: true }).eq("property_id", property).eq("environment", "production"),
    db.from("fiscal_dfe_documents").select("id", { count: "exact", head: true }).eq("property_id", property).eq("source", "nfe"),
    db.from("fiscal_dfe_documents").select("id", { count: "exact", head: true }).eq("property_id", property).eq("source", "cte"),
  ]);
  const value = (index: number) => {
    const result = settled[index];
    return result.status === "fulfilled" && !result.value.error ? result.value.count ?? 0 : null;
  };
  return { nfse: value(0), nfe: value(1), cte: value(2) };
}

/** Resumo de um tipo de nota recebida no mês. null = não foi possível consultar. */
export type ReceivedTypeSummary = {
  /** Notas que valem (sem as canceladas). */
  count: number;
  amountCents: number;
  cancelled?: number;
  /** Notas de que a SEFAZ só liberou o resumo até agora. */
  summaries?: number;
  /** true quando a leitura não alcançou todas as notas do mês. */
  partial?: boolean;
} | null;

const MONTH_BATCH = 200;
const MONTH_MAX_BATCHES = 10;
export type DfeMonthScan = { documents: DfeDocumentSummary[]; total: number; truncated: boolean };

/** Todas as NF-e ou CT-e de um mês (até 2.000), para somar o mês e filtrar a lista sem voltar ao banco a cada chip. */
export async function loadDfeMonth(source: DfeSource, month: string, search?: string): Promise<DfeMonthScan | null> {
  const documents: DfeDocumentSummary[] = [];
  let total = 0;
  for (let page = 1; page <= MONTH_MAX_BATCHES; page += 1) {
    const result = await listDfeDocuments({ source, month, search }, { page, pageSize: MONTH_BATCH });
    if (!result.available) return null;
    documents.push(...result.documents);
    total = result.total;
    if (documents.length >= total || result.documents.length === 0) break;
  }
  return { documents, total, truncated: documents.length < total };
}
/** Resumo das NF-e ou CT-e do mês: só as que valem; canceladas e negadas à parte. */
export function dfeSummary(scan: DfeMonthScan | null): ReceivedTypeSummary {
  if (!scan) return null;
  const totals = dfeTotals(scan.documents);
  return { count: totals.count, amountCents: totals.amountCents, cancelled: totals.cancelled, summaries: totals.summaries, partial: scan.truncated };
}
export function serviceSummary(result: ReceivedServiceNoteList): ReceivedTypeSummary {
  return result.state === "ready" && result.totals ? { ...result.totals, partial: result.truncated } : null;
}
export function couponSummary(read: PurchaseCouponRead): ReceivedTypeSummary {
  return read.state === "ready" ? { ...purchaseCouponTotals(read.coupons), partial: !read.complete || read.truncated } : null;
}

/** NFC-e emitidas pela pousada para a aba de cupons. "total" conta todas as do período, mesmo além da leitura. */
export type IssuedConsumptionRead =
  | { state: "unavailable" }
  | { state: "ready"; notes: IssuedConsumptionNote[]; total: number; truncated: boolean };

const ISSUED_CONSUMPTION_LIMIT = 200;

/**
 * As NFC-e de produção que a pousada emitiu (e as canceladas depois) num mês, ou em todos os meses (month null).
 * Uma leitura só de nfce_documents, a mesma de Notas emitidas; nota de teste nunca entra. pageSize 1 serve só para contar.
 * O mês segue a regra de Notas emitidas: depois da leitura (que filtra pela criação), fica só a nota cuja data mostrada
 * (a do cancelamento, se houver; senão a da emissão) cai no mês. Assim as duas telas contam a mesma nota no mesmo mês.
 */
export async function listIssuedConsumptionNotes({ month, pageSize = ISSUED_CONSUMPTION_LIMIT }: { month: string | null; pageSize?: number }): Promise<IssuedConsumptionRead> {
  const lastDay = month && isMonthKey(month) ? new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5, 7)), 0)).getUTCDate() : null;
  const range = month && lastDay ? { from: `${month}-01`, to: `${month}-${String(lastDay).padStart(2, "0")}` } : null;
  try {
    const result = await listNfceDocuments({ environment: "production", statuses: ["issued", "cancelled"], from: range?.from, to: range?.to, pageSize });
    if (!result.available) return { state: "unavailable" };
    const read = issuedConsumptionNotes(result.documents);
    const notes = range ? read.filter(note => { const day = dayKey(note.date); return day >= range.from && day <= range.to; }) : read;
    // As que saíram do mês pela data mostrada também saem da contagem total.
    const total = Math.max(result.total - (read.length - notes.length), notes.length);
    return { state: "ready", notes, total, truncated: result.total > result.documents.length };
  } catch {
    return { state: "unavailable" };
  }
}

/** Resumo das NFC-e emitidas no mês, para a linha discreta do cartão de cupons. null = não foi possível consultar. */
export function issuedConsumptionSummary(read: IssuedConsumptionRead): ReceivedTypeSummary {
  return read.state === "ready" ? { ...issuedConsumptionTotals(read.notes), partial: read.truncated } : null;
}

export type ReceivedMonthCounts = {
  /** Notas que valem no mês (sem as canceladas), por tipo; null = não foi possível contar. */
  nfe: number | null; cte: number | null; nfse: number | null;
  /** Cupons de compra (NFC-e) lançados no mês. */
  nfce: number | null;
  total: number; complete: boolean;
};

/**
 * O que a Visão geral mostra das notas recebidas no mês: a MESMA conta do resumo de Notas recebidas (só as notas que
 * valem, sem as canceladas, e os cupons de compra lançados), para os dois lugares mostrarem o mesmo número.
 */
export async function receivedMonthCounts(month: string): Promise<ReceivedMonthCounts> {
  const [nfe, cte, nfse, nfce] = await Promise.all([
    loadDfeMonth("nfe", month).then(dfeSummary), loadDfeMonth("cte", month).then(dfeSummary),
    listReceivedServiceNotes({ month }).then(serviceSummary), listPurchaseCoupons({ month }).then(couponSummary),
  ]);
  const read = (summary: ReceivedTypeSummary) => (summary ? summary.count : null);
  const counts = { nfe: read(nfe), cte: read(cte), nfse: read(nfse), nfce: read(nfce) };
  return { ...counts, total: (counts.nfe ?? 0) + (counts.cte ?? 0) + (counts.nfse ?? 0) + (counts.nfce ?? 0),
    complete: [nfe, cte, nfse, nfce].every(summary => summary !== null && !summary.partial) };
}

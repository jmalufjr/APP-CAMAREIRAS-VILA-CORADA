import "server-only";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { strToU8, zipSync, type Zippable } from "fflate";
import writeXlsxFile from "write-excel-file/node";
import { getInvoiceArchive } from "../invoice-archive.server";
import { getInvoiceXmlSource } from "../invoice.server";
import { unsealNfcePayload } from "../nfce/sealed-payload.server";
import type { NfceEnvironment } from "../notes-contract";
import { nfceReadEnvironment } from "../notes-read.server";
import {
  accountingMonthRange, localDay, nfceNumberGaps, nfceProblemNote, nfceReportNote, nfceWorkbook, nfseCancellationDate, nfseInMonth,
  nfseProblemNote, nfseReportNote, nfseWorkbook, shiftDays, type AccountingKind, type NfceReportNote, type NfceReportRowFacts,
  type NfseBasis, type NfseReportNote, type NumberGap, type PortalCheck, type SheetSpec,
} from "./accounting-report";

/**
 * Relatório mensal e pacote de XML para a contabilidade. Só LEITURA: nada aqui grava no banco nem fala com a SEFAZ
 * ou com o portal nacional. O conteúdo das notas fica cifrado no banco e só é aberto aqui, na hora de montar o
 * arquivo; nunca vai para log.
 */

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Db = SupabaseClient<any, any, any>;
const PROPERTY_NAME = "Vila Corada";
const PAGE = 200;
/** Notas de hospedagem lidas ao mesmo tempo (cada uma abre o XML guardado e confere a assinatura). */
const PARALLEL = 6;
/**
 * Emissão: o registro mais recente de uma nota pode ser bem depois da emissão (confirmação da nota pelo portal
 * dias depois). Margem larga para não perder nenhuma; o mês é decidido pela data dentro do XML.
 */
const ISSUE_GRACE_DAYS = 40;
/** Erros de infraestrutura: o arquivo não sai (503) em vez de sair incompleto com cara de certo. */
const INFRASTRUCTURE_ERRORS = new Set(["FISCAL_UNAVAILABLE", "FISCAL_KEY_MISSING"]);
const isInfrastructureError = (error: unknown) => error instanceof Error && INFRASTRUCTURE_ERRORS.has(error.message);

async function context(): Promise<{ db: Db; property: string }> {
  if (!process.env.SUPABASE_URL || !process.env.SUPABASE_SERVICE_ROLE_KEY) throw new Error("FISCAL_UNAVAILABLE");
  const db = createClient(process.env.SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY,
    { db: { schema: "gestao" }, auth: { persistSession: false, autoRefreshToken: false } });
  const { data, error } = await db.from("properties").select("id").eq("name", PROPERTY_NAME).single();
  if (error || !data) throw new Error("FISCAL_UNAVAILABLE");
  return { db, property: data.id as string };
}

async function mapLimit<T, R>(items: readonly T[], limit: number, work: (item: T) => Promise<R>): Promise<R[]> {
  const results: R[] = new Array(items.length);
  let next = 0;
  const runners = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (next < items.length) {
      const index = next++;
      results[index] = await work(items[index]);
    }
  });
  await Promise.all(runners);
  return results;
}

export type XmlFile = { name: string; xml: string };

// ---------------------------------------------------------------------------------------------------------------
// NFC-e
// ---------------------------------------------------------------------------------------------------------------

type NfceRow = {
  id: string; property_id: string; environment: NfceEnvironment; series: number; number: number; access_key: string | null; account_id: string;
  request_id: string; reservation_reference: string | null; status: "issued" | "cancelled"; amount_cents: number; service_fee_cents: number;
  service_fee_mode: string; protocol: string | null; issued_at: string | null; cancelled_at: string | null; cancellation_protocol: string | null;
  sealed_payload: string;
};
const NFCE_COLUMNS = "id,property_id,environment,series,number,access_key,account_id,request_id,reservation_reference,status,amount_cents,"
  + "service_fee_cents,service_fee_mode,protocol,issued_at,cancelled_at,cancellation_protocol,sealed_payload";

export type NfceMonth = { environment: NfceEnvironment; notes: NfceReportNote[]; gaps: NumberGap[]; files: XmlFile[] };

/** Notas de consumo autorizadas (e as depois canceladas) cuja autorização caiu no mês. */
export async function loadNfceMonth(month: string): Promise<NfceMonth> {
  const range = accountingMonthRange(month);
  const environment = nfceReadEnvironment();
  const { db, property } = await context();
  const rows: NfceRow[] = [];
  for (let offset = 0; ; offset += PAGE) {
    const { data, error } = await db.from("nfce_documents").select(NFCE_COLUMNS).eq("property_id", property).eq("environment", environment)
      .in("status", ["issued", "cancelled"]).gte("issued_at", range.from).lt("issued_at", range.to)
      .order("series").order("number").order("id").range(offset, offset + PAGE - 1);
    if (error || !data) throw new Error("FISCAL_UNAVAILABLE");
    rows.push(...data as unknown as NfceRow[]);
    if (data.length < PAGE) break;
  }

  const notes: NfceReportNote[] = [];
  const files: XmlFile[] = [];
  for (const row of rows) {
    const facts: NfceReportRowFacts = {
      number: row.number, series: row.series, accessKey: row.access_key, status: row.status, issuedAt: row.issued_at, cancelledAt: row.cancelled_at,
      protocol: row.protocol, cancellationProtocol: row.cancellation_protocol, reservation: row.reservation_reference, amountCents: row.amount_cents,
      serviceFeeCents: row.service_fee_mode === "voutro" ? row.service_fee_cents : 0,
    };
    try {
      const payload = unsealNfcePayload(row);
      if (!payload.nfeProcXml) { notes.push(nfceProblemNote(facts, "XML autorizado não encontrado no sistema")); continue; }
      notes.push(nfceReportNote(payload.nfeProcXml, facts, payload.consumer?.name ?? ""));
      const key = notes[notes.length - 1].accessKey;
      files.push({ name: `nfce-${key}.xml`, xml: payload.nfeProcXml });
      if (row.status === "cancelled") {
        const event = payload.cancellation?.procEventoXml;
        if (event) files.push({ name: `nfce-${key}-cancelamento.xml`, xml: event });
        else notes[notes.length - 1].problem = "XML do cancelamento não encontrado no sistema";
      }
    } catch (error) {
      if (isInfrastructureError(error)) throw error;
      notes.push(nfceProblemNote(facts, "Não foi possível abrir o XML guardado desta nota"));
    }
  }
  return { environment, notes, gaps: await nfceGaps(db, property, environment, notes), files };
}

async function nfceGaps(db: Db, property: string, environment: NfceEnvironment, notes: readonly NfceReportNote[]): Promise<NumberGap[]> {
  const gaps: NumberGap[] = [];
  const series = [...new Set(notes.map(note => note.series))].sort((a, b) => a - b);
  const numbering = series.length
    ? await db.from("nfce_numbering").select("series,retired_numbers").eq("property_id", property).eq("environment", environment).in("series", series)
    : { data: [], error: null };
  if (numbering.error) throw new Error("FISCAL_UNAVAILABLE");
  for (const value of series) {
    const numbers = notes.filter(note => note.series === value).map(note => note.number);
    const first = Math.min(...numbers);
    const last = Math.max(...numbers);
    const attempts = new Map<number, string>();
    if (last - first + 1 > numbers.length) {
      const { data, error } = await db.from("nfce_documents").select("number,status").eq("property_id", property).eq("environment", environment)
        .eq("series", value).gte("number", first).lte("number", last).limit(5000);
      if (error || !data) throw new Error("FISCAL_UNAVAILABLE");
      for (const attempt of data as { number: number; status: string }[]) if (!attempts.has(attempt.number) || attempt.status !== "rejected") attempts.set(attempt.number, attempt.status);
    }
    const retired = new Set<number>(((numbering.data ?? []) as { series: number; retired_numbers: number[] | null }[])
      .find(row => row.series === value)?.retired_numbers?.map(Number) ?? []);
    gaps.push(...nfceNumberGaps(numbers, attempts, retired).map(gap => ({ ...gap, reason: series.length > 1 ? `Série ${value}: ${gap.reason}` : gap.reason })));
  }
  return gaps;
}

// ---------------------------------------------------------------------------------------------------------------
// NFS-e
// ---------------------------------------------------------------------------------------------------------------

export type NfseMonth = { notes: NfseReportNote[]; files: XmlFile[]; portal: PortalCheck[] | null };

/**
 * Notas de hospedagem emitidas pelo sistema no mês (pela emissão ou pela competência). A lista vem do histórico
 * gestao.reservation_invoice_events (inclui a nota original de uma reserva que foi cancelada e emitida de novo);
 * cada candidata é aberta e o mês é decidido pela data que está no XML.
 */
export async function loadNfseMonth(month: string, basis: NfseBasis): Promise<NfseMonth> {
  const range = accountingMonthRange(month);
  const archive = await getInvoiceArchive();
  if (archive.state !== "ready") throw new Error("FISCAL_UNAVAILABLE");
  // O registro de uma nota nunca é anterior à emissão, e a competência nunca é posterior a ela (o sistema recusa
  // competência futura). Então só existe limite de início (2 dias de margem para o fuso). Pela emissão, o fim tem
  // margem larga; pela competência não há fim, porque uma nota pode ser emitida meses depois da competência.
  const start = shiftDays(range.from, -2);
  const end = basis === "competencia" ? null : shiftDays(range.to, ISSUE_GRACE_DAYS);
  const candidates = archive.entries.filter(entry => entry.created_at >= start && (entry.status === "cancelled" || end === null || entry.created_at < end));

  const read = await mapLimit(candidates, PARALLEL, async entry => {
    const cancelled = entry.status === "cancelled";
    const fallback = (problem: string) => ({
      note: nfseProblemNote({ number: entry.number, cancelled, amountCents: entry.amount_cents, createdAt: entry.created_at },
        cancelled ? `${problem}; nota cancelada, listada pela data do cancelamento` : problem),
      files: [] as XmlFile[],
    });
    try {
      const source = await getInvoiceXmlSource(entry.invoice_id, "note", entry.number);
      if (!source) return fallback("XML autorizado não encontrado no sistema");
      const files: XmlFile[] = [{ name: source.filename, xml: source.xml }];
      let cancelledAt: string | null = null;
      let problem: string | null = null;
      if (cancelled) {
        const event = await getInvoiceXmlSource(entry.invoice_id, "cancellation", entry.number).catch(error => {
          if (isInfrastructureError(error)) throw error;
          return null;
        });
        if (event) { files.push({ name: event.filename, xml: event.xml }); cancelledAt = nfseCancellationDate(event.xml) ?? entry.created_at; }
        else { cancelledAt = entry.created_at; problem = "XML do cancelamento não encontrado no sistema"; }
      }
      const note = nfseReportNote(source.xml, { key: source.key, number: source.number, cancelled, cancelledAt });
      return { note: { ...note, problem }, files };
    } catch (error) {
      if (isInfrastructureError(error)) throw error;
      return fallback("Não foi possível abrir o XML guardado desta nota");
    }
  });

  const inMonth = read.filter(({ note }) => note.unread ? localDay(note.issuedAt)?.slice(0, 7) === month : nfseInMonth(note, month, basis));
  const notes = inMonth.map(item => item.note).sort((a, b) => (Number(a.number) - Number(b.number)) || a.number.localeCompare(b.number));
  const files = inMonth.flatMap(item => item.files);
  return { notes, files, portal: await portalCheck(month, new Set(notes.map(note => note.accessKey).filter(Boolean))) };
}

/** Notas da pousada (como prestadora) baixadas do portal nacional no mês, para conferir que nenhuma ficou de fora. */
async function portalCheck(month: string, reported: ReadonlySet<string>): Promise<PortalCheck[] | null> {
  try {
    const range = accountingMonthRange(month);
    const { db, property } = await context();
    const entries: PortalCheck[] = [];
    for (let offset = 0; ; offset += 1000) {
      const { data, error } = await db.from("fiscal_adn_entries").select("access_key,generated_at").eq("property_id", property)
        .eq("environment", "production").eq("document_type", "NFSE").contains("company_roles", ["issuer"])
        .gte("generated_at", range.from).lt("generated_at", range.to).order("generated_at").range(offset, offset + 999);
      if (error || !data) return null;
      for (const row of data as { access_key: string; generated_at: string }[]) {
        if (row.access_key) entries.push({ accessKey: row.access_key, generatedAt: row.generated_at, inReport: reported.has(row.access_key) });
      }
      if (data.length < 1000) break;
    }
    return entries;
  } catch {
    return null;
  }
}

// ---------------------------------------------------------------------------------------------------------------
// Arquivos
// ---------------------------------------------------------------------------------------------------------------

async function workbook(sheets: readonly SheetSpec[]): Promise<Uint8Array> {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const buffer = await writeXlsxFile(sheets as any).toBuffer();
  return new Uint8Array(buffer);
}

export type AccountingFile = { filename: string; contentType: string; bytes: Uint8Array };

const XLSX_TYPE = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";

function baseName(kind: AccountingKind, month: string, basis: NfseBasis) {
  return kind === "consumo" ? `notas-consumo-nfce-${month}` : `notas-hospedagem-nfse-${month}${basis === "competencia" ? "-competencia" : ""}`;
}

/**
 * O arquivo pedido: a planilha (xlsx) ou o pacote (zip) com a planilha e todos os XML do mês (nota e, quando
 * cancelada, o evento de cancelamento), prontos para importar no sistema da contabilidade.
 */
export async function buildAccountingFile(kind: AccountingKind, month: string, format: "xlsx" | "zip", basis: NfseBasis, now = new Date()): Promise<AccountingFile> {
  const meta = { month, generatedAt: now.toISOString() };
  let sheets: SheetSpec[];
  let files: XmlFile[];
  if (kind === "consumo") {
    const data = await loadNfceMonth(month);
    sheets = nfceWorkbook(data.notes, data.gaps, {
      ...meta, environmentLabel: data.environment === "homologation" ? "AMBIENTE DE TESTE (homologação): estas notas não têm valor fiscal." : null,
    });
    files = data.files;
  } else {
    const data = await loadNfseMonth(month, basis);
    sheets = nfseWorkbook(data.notes, data.portal, { ...meta, basis, environmentLabel: null });
    files = data.files;
  }
  const name = baseName(kind, month, basis);
  const spreadsheet = await workbook(sheets);
  if (format === "xlsx") return { filename: `${name}.xlsx`, contentType: XLSX_TYPE, bytes: spreadsheet };
  const entries: Zippable = { [`${name}/${name}.xlsx`]: [spreadsheet, { level: 0 }] };
  for (const file of files) entries[`${name}/xml/${file.name}`] = [strToU8(file.xml), { level: 6 }];
  return { filename: `${name}.zip`, contentType: "application/zip", bytes: zipSync(entries, { mtime: now }) };
}

// ---------------------------------------------------------------------------------------------------------------
// Prévia da tela (sem abrir conteúdo cifrado)
// ---------------------------------------------------------------------------------------------------------------

export type AccountingPreview = {
  available: boolean;
  nfce: { environment: NfceEnvironment; authorized: number; cancelled: number; totalCents: number; serviceFeeCents: number } | null;
  nfse: { authorized: number; cancelled: number; totalCents: number } | null;
};

/** Contagem rápida para a tela, só com as colunas abertas. O arquivo confere tudo pelo XML. */
export async function accountingPreview(month: string): Promise<AccountingPreview> {
  const range = accountingMonthRange(month);
  const environment = nfceReadEnvironment();
  let nfce: AccountingPreview["nfce"] = null;
  let nfse: AccountingPreview["nfse"] = null;
  try {
    const { db, property } = await context();
    const totals = { environment, authorized: 0, cancelled: 0, totalCents: 0, serviceFeeCents: 0 };
    for (let offset = 0; ; offset += 1000) {
      const { data, error } = await db.from("nfce_documents").select("status,amount_cents,service_fee_cents,service_fee_mode").eq("property_id", property)
        .eq("environment", environment).in("status", ["issued", "cancelled"]).gte("issued_at", range.from).lt("issued_at", range.to)
        .order("id").range(offset, offset + 999);
      if (error || !data) throw new Error("FISCAL_UNAVAILABLE");
      for (const row of data as { status: string; amount_cents: number; service_fee_cents: number; service_fee_mode: string }[]) {
        if (row.status === "cancelled") { totals.cancelled += 1; continue; }
        totals.authorized += 1;
        totals.totalCents += row.amount_cents;
        if (row.service_fee_mode === "voutro") totals.serviceFeeCents += row.service_fee_cents;
      }
      if (data.length < 1000) break;
    }
    nfce = totals;
  } catch { nfce = null; }
  try {
    const archive = await getInvoiceArchive();
    if (archive.state === "ready") {
      const entries = archive.entries.filter(entry => localDay(entry.created_at)?.slice(0, 7) === month);
      const authorized = entries.filter(entry => entry.status === "issued");
      nfse = { authorized: authorized.length, cancelled: entries.length - authorized.length, totalCents: authorized.reduce((sum, entry) => sum + entry.amount_cents, 0) };
    }
  } catch { nfse = null; }
  return { available: nfce !== null || nfse !== null, nfce, nfse };
}

import "server-only";

import { createClient } from "@supabase/supabase-js";
import { DOMParser, type Element } from "@xmldom/xmldom";
import { decryptAdnOriginal } from "./adn-payload.server";
import { EXTERNAL_LODGING_NOTE_NUMBER } from "./consumption-note-routing";
import { findDuplicateExternalNote, isSafeExternalMatch, matchExternalNotes, type ExternalNoteCandidate, type ExternalPlaceholder, type StayForDuplicate } from "./external-note-matching";

/**
 * Notas de hospedagem emitidas fora do sistema: liga a marcação "EMITIDA-EXTERNA" da reserva à nota verdadeira do
 * acervo do portal nacional (tabela reservation_invoice_external_links, migration 13). Nunca registrar XML em log.
 */
function client() {
  return createClient(process.env.SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!,
    { db: { schema: "gestao" }, auth: { persistSession: false, autoRefreshToken: false } });
}
type Db = ReturnType<typeof client>;
async function context(): Promise<{ db: Db; property: string }> {
  if (!process.env.SUPABASE_URL || !process.env.SUPABASE_SERVICE_ROLE_KEY) throw new Error("FISCAL_UNAVAILABLE");
  const db = client();
  const { data, error } = await db.from("properties").select("id").eq("name", "Vila Corada").single();
  if (error || !data) throw new Error("FISCAL_UNAVAILABLE");
  return { db, property: (data as { id: string }).id };
}
function archiveKey(): Buffer {
  const key = Buffer.from(process.env.FISCAL_ARCHIVE_KEY_BASE64 ?? "", "base64");
  if (key.length !== 32) throw new Error("FISCAL_ARCHIVE_KEY_MISSING");
  return key;
}

export type ExternalNoteLink = { invoiceId: string; externalId: string; nsu: string; accessKey: string; number: string; issuedAt: string | null; rule: string };

/** Vínculos ativos das marcações pedidas. Tabela ausente (migration 13 ainda não aplicada) = nenhum vínculo. */
export async function listExternalNoteLinks(invoiceIds: readonly string[]): Promise<Map<string, ExternalNoteLink>> {
  const links = new Map<string, ExternalNoteLink>();
  const ids = [...new Set(invoiceIds.filter(id => /^[0-9a-f-]{36}$/i.test(id)))];
  if (!ids.length) return links;
  try {
    const { db, property } = await context();
    for (let start = 0; start < ids.length; start += 200) {
      const { data, error } = await db.from("reservation_invoice_external_links")
        .select("invoice_id,reservation_external_id,nsu,access_key,note_number,issued_at,rule")
        .eq("property_id", property).is("removed_at", null).in("invoice_id", ids.slice(start, start + 200));
      if (error || !data) return links;
      for (const row of data as { invoice_id: string; reservation_external_id: string; nsu: number | string; access_key: string; note_number: string; issued_at: string | null; rule: string }[]) {
        links.set(row.invoice_id, { invoiceId: row.invoice_id, externalId: row.reservation_external_id, nsu: String(row.nsu),
          accessKey: row.access_key, number: row.note_number, issuedAt: row.issued_at, rule: row.rule });
      }
    }
  } catch {
    return links;
  }
  return links;
}
export async function getExternalNoteLink(invoiceId: string): Promise<ExternalNoteLink | null> {
  return (await listExternalNoteLinks([invoiceId])).get(invoiceId) ?? null;
}

// ---------------------------------------------------------------------------------------------------------------
// Leitura do acervo
// ---------------------------------------------------------------------------------------------------------------

function child(parent: Element | null, name: string): Element | null {
  if (!parent) return null;
  for (const node of Array.from(parent.childNodes)) if (node.nodeType === 1 && (node as Element).localName === name) return node as Element;
  return null;
}
function at(parent: Element | null, path: string): Element | null {
  return path.split("/").reduce<Element | null>((current, name) => child(current, name), parent);
}
function text(parent: Element | null, path: string): string | null {
  const value = at(parent, path)?.textContent?.replace(/\s+/g, " ").trim() ?? "";
  return value || null;
}
function cents(value: string | null): number | null {
  if (!value || !/^\d{1,13}(\.\d{1,2})?$/.test(value)) return null;
  const [whole, fraction = ""] = value.split(".");
  return Number(whole) * 100 + Number(fraction.padEnd(2, "0"));
}
/** Número, emissão, valores, tomador e texto do serviço de uma NFS-e do acervo. null = XML que não deu para ler. */
export function readIssuedNote(xml: string): Omit<ExternalNoteCandidate, "nsu" | "accessKey" | "cancelled"> | null {
  if (xml.length > 8_000_000 || /<!DOCTYPE|<!ENTITY/i.test(xml)) return null;
  try {
    const root = new DOMParser({ onError: () => { throw new Error("FISCAL_XML_INVALID"); } }).parseFromString(xml, "text/xml").documentElement;
    if (!root || root.localName !== "NFSe") return null;
    const info = child(root, "infNFSe");
    const dps = at(info, "DPS/infDPS");
    const number = text(info, "nNFSe");
    if (!info || !number || !/^\d{1,20}$/.test(number)) return null;
    const description = text(dps, "serv/cServ/xDescServ") ?? "";
    // "Hóspede: Nome; Check-in:" (este sistema) ou "Hóspede: Nome. Check-in:" (notas feitas no portal).
    const guest = /Hóspede: (.+?)[;.] Check-in:/.exec(description)?.[1]?.trim() ?? null;
    const amounts = [cents(text(dps, "valores/vServPrest/vServ")), cents(text(info, "valores/vLiq"))]
      .filter((value): value is number => typeof value === "number" && value > 0);
    return { number, issuedAt: text(dps, "dhEmi") ?? text(info, "dhProc"), amountsCents: [...new Set(amounts)],
      recipientName: text(dps, "toma/xNome"), guestName: guest, description };
  } catch {
    return null;
  }
}

type AdnRow = { nsu: number | string; access_key: string; payload_sha256: string; payload_ciphertext: string; payload_iv: string; payload_tag: string };
async function issuerNotes(db: Db, property: string): Promise<{ notes: ExternalNoteCandidate[]; unreadable: number }> {
  const rows: AdnRow[] = [];
  for (let offset = 0; ; offset += 500) {
    const { data, error } = await db.from("fiscal_adn_entries")
      .select("nsu,access_key,payload_sha256,payload_ciphertext,payload_iv,payload_tag")
      .eq("property_id", property).eq("environment", "production").eq("document_type", "NFSE").contains("company_roles", ["issuer"])
      .order("nsu").range(offset, offset + 499);
    if (error || !data) throw new Error("FISCAL_UNAVAILABLE");
    rows.push(...(data as AdnRow[]));
    if (data.length < 500) break;
  }
  const cancelled = new Set<string>();
  const keys = rows.map(row => row.access_key);
  for (let start = 0; start < keys.length; start += 100) {
    const { data, error } = await db.from("fiscal_adn_entries").select("access_key,event_type")
      .eq("property_id", property).eq("environment", "production").eq("document_type", "EVENTO").in("access_key", keys.slice(start, start + 100));
    if (error) throw new Error("FISCAL_UNAVAILABLE");
    for (const row of (data ?? []) as { access_key: string; event_type: string | null }[])
      if (/^CANCELAMENTO$|101101/i.test(row.event_type ?? "")) cancelled.add(row.access_key);
  }
  const key = archiveKey();
  try {
    let unreadable = 0;
    const notes: ExternalNoteCandidate[] = [];
    for (const row of rows) {
      let read: ReturnType<typeof readIssuedNote> = null;
      try { read = readIssuedNote(decryptAdnOriginal(row, key).toString("utf8")); } catch { read = null; }
      if (!read || !/^\d{50}$/.test(row.access_key)) { unreadable += 1; continue; }
      notes.push({ ...read, nsu: String(row.nsu), accessKey: row.access_key, cancelled: cancelled.has(row.access_key) });
    }
    return { notes, unreadable };
  } finally {
    key.fill(0);
  }
}

async function placeholders(db: Db, property: string) {
  const invoices: { id: string; reservation_external_id: string; amount_cents: number | string }[] = [];
  for (let offset = 0; ; offset += 1000) {
    const { data, error } = await db.from("reservation_invoices").select("id,reservation_external_id,amount_cents")
      .eq("property_id", property).eq("status", "issued").eq("number", EXTERNAL_LODGING_NOTE_NUMBER).order("id").range(offset, offset + 999);
    if (error || !data) throw new Error("FISCAL_UNAVAILABLE");
    invoices.push(...(data as typeof invoices));
    if (data.length < 1000) break;
  }
  const systemNumbers = new Set<string>();
  {
    const { data, error } = await db.from("reservation_invoices").select("number").eq("property_id", property)
      .neq("number", EXTERNAL_LODGING_NOTE_NUMBER).not("number", "is", null).limit(5000);
    if (error) throw new Error("FISCAL_UNAVAILABLE");
    for (const row of (data ?? []) as { number: string }[]) systemNumbers.add(row.number);
  }
  const ids = invoices.map(row => row.reservation_external_id);
  const stay = new Map<string, { reference: string; checkOut: string | null; guest: string | null }>();
  for (let start = 0; start < ids.length; start += 200) {
    const chunk = ids.slice(start, start + 200);
    const [charges, receivables] = await Promise.all([
      db.from("stay_charges").select("reservation_external_id,reservation_reference,competence_date")
        .eq("property_id", property).eq("kind", "lodging").eq("status", "active").in("reservation_external_id", chunk),
      db.from("reservation_receivables").select("reservation_external_id,reservation_reference,guest_name,competence_date")
        .eq("property_id", property).in("reservation_external_id", chunk),
    ]);
    if (charges.error || receivables.error) throw new Error("FISCAL_UNAVAILABLE");
    for (const row of (charges.data ?? []) as { reservation_external_id: string; reservation_reference: string; competence_date: string | null }[])
      stay.set(row.reservation_external_id, { reference: row.reservation_reference, checkOut: row.competence_date, guest: stay.get(row.reservation_external_id)?.guest ?? null });
    for (const row of (receivables.data ?? []) as { reservation_external_id: string; reservation_reference: string; guest_name: string | null; competence_date: string | null }[]) {
      const known = stay.get(row.reservation_external_id);
      stay.set(row.reservation_external_id, { reference: known?.reference ?? row.reservation_reference,
        checkOut: known?.checkOut ?? row.competence_date, guest: known?.guest ?? row.guest_name ?? null });
    }
  }
  const linked = await listExternalNoteLinks(invoices.map(row => row.id));
  const list: ExternalPlaceholder[] = invoices.filter(row => !linked.has(row.id)).map(row => {
    const info = stay.get(row.reservation_external_id);
    return { invoiceId: row.id, externalId: row.reservation_external_id, reference: info?.reference ?? "", guestName: info?.guest ?? null,
      checkOut: info?.checkOut ?? null, amountCents: Number(row.amount_cents) };
  });
  return { list, total: invoices.length, linked, systemNumbers };
}

export type ExternalNotePreview = {
  placeholders: number; alreadyLinked: number; notesRead: number; notesUnreadable: number;
  matches: { invoiceId: string; reference: string; guestName: string | null; checkOut: string | null; amountCents: number;
    number: string; issuedAt: string | null; recipientName: string | null; rule: string; nameScore: number; days: number | null;
    /** false = vínculo provável, mas que uma pessoa deve conferir antes de gravar (o POST grava só os seguros). */ safe: boolean }[];
  ambiguous: { reference: string; guestName: string | null; checkOut: string | null; amountCents: number }[];
  unmatched: { reference: string; guestName: string | null; checkOut: string | null; amountCents: number }[];
  freeNotes: { number: string; issuedAt: string | null; recipientName: string | null; amountsCents: number[]; cancelled: boolean }[];
};
async function compute() {
  const { db, property } = await context();
  const [read, holders] = await Promise.all([issuerNotes(db, property), placeholders(db, property)]);
  const linkedKeys = new Set([...holders.linked.values()].map(link => link.accessKey));
  // Fora: notas emitidas por este sistema (o número já está numa nota de hospedagem da área) e notas já ligadas.
  const free = read.notes.filter(note => !holders.systemNumbers.has(note.number) && !linkedKeys.has(note.accessKey));
  const result = matchExternalNotes(free, holders.list);
  // Valores de reservas que ficaram sem nota: um vínculo só pelo valor que coincide com um deles vai para conferência.
  const matchedIds = new Set(result.matches.map(match => match.invoiceId));
  const openAmounts = new Set(holders.list.filter(item => !matchedIds.has(item.invoiceId)).map(item => item.amountCents));
  const safe = new Set(result.matches.filter(match => isSafeExternalMatch(match, openAmounts)).map(match => match.invoiceId));
  return { db, property, read, holders, free, result, safe };
}
export async function previewExternalNoteLinks(): Promise<ExternalNotePreview> {
  const { read, holders, free, result, safe } = await compute();
  const byId = new Map(holders.list.map(item => [item.invoiceId, item]));
  const matchedKeys = new Set(result.matches.map(match => match.note.accessKey));
  const matchedIds = new Set(result.matches.map(match => match.invoiceId));
  const ambiguousIds = new Set(result.ambiguous);
  const brief = (item: ExternalPlaceholder) => ({ reference: item.reference, guestName: item.guestName, checkOut: item.checkOut, amountCents: item.amountCents });
  return {
    placeholders: holders.total, alreadyLinked: holders.linked.size, notesRead: read.notes.length, notesUnreadable: read.unreadable,
    matches: result.matches.map(match => { const item = byId.get(match.invoiceId)!; return { invoiceId: match.invoiceId, ...brief(item),
      number: match.note.number, issuedAt: match.note.issuedAt, recipientName: match.note.recipientName, rule: match.rule, nameScore: match.nameScore, days: match.days,
      safe: safe.has(match.invoiceId) }; }),
    ambiguous: holders.list.filter(item => ambiguousIds.has(item.invoiceId)).map(brief),
    unmatched: holders.list.filter(item => !matchedIds.has(item.invoiceId) && !ambiguousIds.has(item.invoiceId)).map(brief),
    freeNotes: free.filter(note => !matchedKeys.has(note.accessKey)).map(note => ({ number: note.number, issuedAt: note.issuedAt,
      recipientName: note.recipientName, amountsCents: note.amountsCents, cancelled: note.cancelled })),
  };
}
/** Grava os vínculos seguros achados agora (os outros ficam para conferência). Devolve quantos foram gravados. */
export async function applyExternalNoteLinks(actor: string): Promise<number> {
  const { db, property, result, safe } = await compute();
  const chosen = result.matches.filter(match => safe.has(match.invoiceId));
  let saved = 0;
  for (let start = 0; start < chosen.length; start += 200) {
    const links = chosen.slice(start, start + 200).map(match => ({ invoice_id: match.invoiceId, nsu: match.note.nsu,
      access_key: match.note.accessKey, note_number: match.note.number, issued_at: match.note.issuedAt ?? "",
      amount_cents: String(match.note.amountsCents[0] ?? 0), rule: match.rule }));
    const { data, error } = await db.rpc("external_lodging_note_link", { p_property: property, p_links: links, p_actor: actor });
    if (error) throw new Error("EXTERNAL_NOTE_LINK_FAILED");
    saved += Number(data ?? 0);
  }
  return saved;
}

/** Notas do portal que não contam como "de fora livre": as emitidas por este sistema e as já ligadas a uma reserva. */
async function takenNotes(db: Db, property: string): Promise<{ numbers: Set<string>; keys: Set<string> }> {
  const numbers = new Set<string>();
  const keys = new Set<string>();
  const [rows, events, links] = await Promise.all([
    db.from("reservation_invoices").select("number").eq("property_id", property).not("number", "is", null).limit(5000),
    db.from("reservation_invoice_events").select("number").eq("property_id", property).in("status", ["issued", "cancelled"]).not("number", "is", null).limit(20000),
    db.from("reservation_invoice_external_links").select("access_key").eq("property_id", property).is("removed_at", null).limit(5000),
  ]);
  if (rows.error || events.error || links.error) throw new Error("FISCAL_UNAVAILABLE");
  for (const row of [...(rows.data ?? []), ...(events.data ?? [])] as { number: string }[]) if (/^\d{1,20}$/.test(row.number)) numbers.add(row.number);
  for (const row of (links.data ?? []) as { access_key: string }[]) keys.add(row.access_key);
  return { numbers, keys };
}

/** Nota da mesma estadia já emitida fora do sistema (no portal nacional), ainda sem reserva; null = nenhuma. */
export async function findPortalDuplicate(stay: StayForDuplicate): Promise<{ number: string } | null> {
  const { db, property } = await context();
  const [read, taken] = await Promise.all([issuerNotes(db, property), takenNotes(db, property)]);
  const free = read.notes.filter(note => !taken.numbers.has(note.number) && !taken.keys.has(note.accessKey));
  const found = findDuplicateExternalNote(free, stay);
  return found ? { number: found.number } : null;
}

/** Liga à reserva, por escolha de uma pessoa, a NFS-e de número informado que está no portal sem reserva. */
export async function attachExternalNoteByNumber(reference: string, number: string, actor: string) {
  if (!/^\d{1,20}$/.test(number)) throw new Error("EXTERNAL_NOTE_NOT_FOUND");
  const { db, property } = await context();
  const [read, taken] = await Promise.all([issuerNotes(db, property), takenNotes(db, property)]);
  const candidates = read.notes.filter(note => note.number === number && !note.cancelled);
  if (candidates.length !== 1) throw new Error("EXTERNAL_NOTE_NOT_FOUND");
  const note = candidates[0];
  if (taken.numbers.has(note.number) || taken.keys.has(note.accessKey)) throw new Error("EXTERNAL_NOTE_LINK_EXISTS");
  const { attachExternalNote } = await import("./invoice.server");
  return attachExternalNote(reference, { nsu: note.nsu, accessKey: note.accessKey, number: note.number, issuedAt: note.issuedAt,
    amountCents: note.amountsCents[0] ?? 0 }, actor);
}

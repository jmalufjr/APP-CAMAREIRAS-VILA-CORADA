import "server-only";
import { randomUUID } from "node:crypto";
import { createClient } from "@supabase/supabase-js";
import {
  clientDigitsFilter, clientListItem, clientsFromStaysReservation, isClientsSchemaMissing, parseClientSearch, PLACEHOLDER_NAME_SQL, reservationGuestSlots, sortClients,
  staysReservationPayload,
  type ClientContact, type ClientFields, type ClientListItem, type ClientNoteKind, type ClientRecord, type ClientRole, type ClientSource,
} from "./clients";

/**
 * Leitura e escrita do cadastro de clientes (supabase/gestao/07-gestao-clientes.sql). Escrita só pelas 3 funções do
 * banco (save_client, sync_stays_clients, link_client_note); leitura direta nas tabelas, com o service_role.
 * Banco ainda sem o 07: tudo responde { state: "missing" } e nada lança; a tela mostra "aguardando atualização do banco".
 * Nenhum dado pessoal vai para log: só o código do erro.
 */

async function context() {
  if (!process.env.SUPABASE_URL || !process.env.SUPABASE_SERVICE_ROLE_KEY) throw new Error("SUPABASE_NOT_CONFIGURED");
  const client = createClient(process.env.SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY, { db: { schema: "gestao" }, auth: { autoRefreshToken: false, persistSession: false } });
  const { data, error } = await client.from("properties").select("id").eq("name", "Vila Corada").single();
  if (error || !data) throw new Error("SUPABASE_PROPERTY_UNAVAILABLE");
  return { client, property: (data as { id: string }).id };
}

type DbError = { code?: string | null; message?: string | null } | null;
type Unavailable = { state: "missing" } | { state: "unavailable" };
const unavailable = (error: DbError): Unavailable => isClientsSchemaMissing(error) ? { state: "missing" } : { state: "unavailable" };
/** Só o código do erro vai para o log (nunca a mensagem, que pode repetir o valor recusado). */
const logCode = (where: string, error: DbError) => console.warn(`[gestao/clientes] ${where}: ${error?.code ?? "erro"}`);

type ClientRow = { id: string; name: string; cpf: string | null; cnpj: string | null; passport: string | null; phone: string | null; email: string | null;
  source: ClientSource; revision: number; created_at: string; updated_at: string };
const CLIENT_COLUMNS = "id,name,cpf,cnpj,passport,phone,email,source,revision,created_at,updated_at";
const mapClient = (row: ClientRow): ClientRecord => ({ id: row.id, name: row.name, cpf: row.cpf, cnpj: row.cnpj, passport: row.passport,
  phone: row.phone, email: row.email, source: row.source, revision: Number(row.revision), createdAt: row.created_at, updatedAt: row.updated_at });
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// ---------------------------------------------------------------------------------------------------------------
// Leitura
// ---------------------------------------------------------------------------------------------------------------

export type ClientListResult = { state: "ready"; clients: ClientListItem[]; truncated: boolean; incomplete?: true } | Unavailable;

/**
 * Clientes da propriedade: sem busca, os mais recentes; com busca, pelo nome (parte dele) ou pelos números do CPF,
 * CNPJ ou telefone. reference = só os clientes daquela reserva (titular, acompanhantes e quem já recebeu nota).
 */
const ROLE_ORDER: Record<ClientRole, number> = { titular: 0, acompanhante: 1, tomador: 2 };
type Db = Awaited<ReturnType<typeof context>>["client"];

/** Última estadia, quantas reservas e quantas notas de cada cliente da página (melhor esforço: sem a leitura, fica sem). */
async function withActivity(client: Db, property: string, items: ClientListItem[]): Promise<ClientListItem[]> {
  const ids = items.map(item => item.id);
  const [stays, notes] = await Promise.all([
    client.from("client_reservations").select("client_id,check_in_date").eq("property_id", property).in("client_id", ids).limit(5000),
    client.from("client_notes").select("client_id").eq("property_id", property).in("client_id", ids).limit(5000),
  ]);
  const activity = new Map<string, { lastStay: string | null; reservations: number; notes: number }>(ids.map(id => [id, { lastStay: null, reservations: 0, notes: 0 }]));
  for (const row of (stays.error ? [] : stays.data ?? []) as { client_id: string; check_in_date: string | null }[]) {
    const entry = activity.get(row.client_id);
    if (!entry) continue;
    entry.reservations += 1;
    if (row.check_in_date && (!entry.lastStay || row.check_in_date > entry.lastStay)) entry.lastStay = row.check_in_date;
  }
  for (const row of (notes.error ? [] : notes.data ?? []) as { client_id: string }[]) {
    const entry = activity.get(row.client_id);
    if (entry) entry.notes += 1;
  }
  return items.map(item => ({ ...item, ...(stays.error || notes.error ? {} : activity.get(item.id)) }));
}

export type ClientsOverview = { state: "ready"; clients: number; withDocument: number; withReservations: number; notes: number } | Unavailable;

/** Os números do topo da tela de clientes. */
export async function clientsOverview(): Promise<ClientsOverview> {
  try {
    const { client, property } = await context();
    const head = { count: "exact" as const, head: true };
    const [all, documented, notes, stays] = await Promise.all([
      client.from("clients").select("id", head).eq("property_id", property).not("name", "imatch", PLACEHOLDER_NAME_SQL),
      client.from("clients").select("id", head).eq("property_id", property).not("name", "imatch", PLACEHOLDER_NAME_SQL).or("cpf.not.is.null,cnpj.not.is.null,passport.not.is.null"),
      client.from("client_notes").select("document_id", head).eq("property_id", property),
      client.from("client_reservations").select("reservation_external_id", head).eq("property_id", property).eq("role", "titular"),
    ]);
    const error = all.error ?? documented.error ?? notes.error ?? stays.error;
    if (error) return unavailable(error);
    return { state: "ready", clients: all.count ?? 0, withDocument: documented.count ?? 0, withReservations: stays.count ?? 0, notes: notes.count ?? 0 };
  } catch {
    return { state: "unavailable" };
  }
}

export type PendingNote = { kind: ClientNoteKind; id: string; externalId: string; reference: string | null };
export type PendingNotesCursor = { kind: ClientNoteKind; after: string | null };
export type PendingNotesResult = { state: "ready"; notes: PendingNote[]; scanned: number; next: PendingNotesCursor | null } | Unavailable;

/**
 * Notas JÁ EMITIDAS que ainda não estão no cadastro de ninguém (para a importação), em ordem de id: primeiro as de
 * hospedagem, depois as de consumo (só as de produção). reference da nota de hospedagem = a reserva dela, achada nas
 * contas, nas notas de consumo ou no cadastro vindo da Stays (null = ainda não se sabe).
 */
export async function pendingIssuedNotes(cursor: PendingNotesCursor, limit = 20): Promise<PendingNotesResult> {
  try {
    const { client, property } = await context();
    const lodging = cursor.kind === "lodging";
    let query = lodging
      ? client.from("reservation_invoices").select("id,reservation_external_id").eq("property_id", property).eq("status", "issued")
      : client.from("nfce_documents").select("id,reservation_external_id,reservation_reference").eq("property_id", property).eq("status", "issued").eq("environment", "production");
    if (cursor.after) query = query.gt("id", cursor.after);
    const { data, error } = await query.order("id", { ascending: true }).limit(limit);
    if (error) return unavailable(error);
    const rows = data as unknown as { id: string; reservation_external_id: string; reservation_reference?: string }[];
    const next: PendingNotesCursor | null = rows.length === limit ? { kind: cursor.kind, after: rows[rows.length - 1].id }
      : lodging ? { kind: "consumption", after: null } : null;
    if (!rows.length) return { state: "ready", notes: [], scanned: 0, next };
    const linked = await client.from("client_notes").select("document_id").eq("property_id", property).eq("note_kind", cursor.kind).in("document_id", rows.map(row => row.id));
    if (linked.error) return unavailable(linked.error);
    const done = new Set((linked.data as { document_id: string }[]).map(row => row.document_id));
    const pending = rows.filter(row => !done.has(row.id));
    const references = new Map<string, string>();
    if (lodging && pending.length) {
      const externals = [...new Set(pending.map(row => row.reservation_external_id))];
      const [charges, nfce, people] = await Promise.all([
        client.from("stay_charges").select("reservation_external_id,reservation_reference").eq("property_id", property).in("reservation_external_id", externals).limit(1000),
        client.from("nfce_documents").select("reservation_external_id,reservation_reference").eq("property_id", property).in("reservation_external_id", externals).limit(1000),
        client.from("client_reservations").select("reservation_external_id,reservation_reference").eq("property_id", property).in("reservation_external_id", externals).limit(1000),
      ]);
      for (const answer of [charges, nfce, people]) {
        for (const row of (answer.error ? [] : answer.data ?? []) as { reservation_external_id: string; reservation_reference: string }[])
          if (!references.has(row.reservation_external_id)) references.set(row.reservation_external_id, row.reservation_reference);
      }
    }
    return {
      state: "ready", scanned: rows.length, next,
      notes: pending.map(row => ({ kind: cursor.kind, id: row.id, externalId: row.reservation_external_id,
        reference: lodging ? references.get(row.reservation_external_id) ?? null : row.reservation_reference ?? null })),
    };
  } catch {
    return { state: "unavailable" };
  }
}

export async function listClients(options: { search?: unknown; reference?: string | null; limit?: number; withActivity?: boolean } = {}): Promise<ClientListResult> {
  const limit = Math.min(Math.max(options.limit ?? 50, 1), 200);
  try {
    const { client, property } = await context();
    let ids: string[] | null = null;
    const roles = new Map<string, ClientRole>();
    if (options.reference) {
      if (!/^[A-Za-z0-9_-]{1,80}$/.test(options.reference)) return { state: "ready", clients: [], truncated: false };
      const linked = await client.from("client_reservations").select("client_id,role").eq("property_id", property).eq("reservation_reference", options.reference).limit(100);
      if (linked.error) return unavailable(linked.error);
      for (const row of linked.data as { client_id: string; role: ClientRole }[]) {
        const before = roles.get(row.client_id);
        if (!before || ROLE_ORDER[row.role] < ROLE_ORDER[before]) roles.set(row.client_id, row.role);
      }
      ids = [...roles.keys()];
      if (!ids.length) return { state: "ready", clients: [], truncated: false };
    }
    const search = parseClientSearch(options.search);
    if (search.incomplete) return { state: "ready", clients: [], truncated: false, incomplete: true };
    // "adult1", "Child 2"... que entraram antes do filtro (clientsFromStaysReservation) não aparecem em lista nenhuma.
    let query = client.from("clients").select(CLIENT_COLUMNS).eq("property_id", property).not("name", "imatch", PLACEHOLDER_NAME_SQL);
    if (ids) query = query.in("id", ids);
    // Os dois filtros só recebem letras, números e poucos sinais (parseClientSearch): nada muda a consulta.
    if (search.digits) query = query.or(clientDigitsFilter(search.digits));
    else if (search.name) query = query.ilike("name", `%${search.name.replace(/[%_\\]/g, "")}%`);
    const { data, error } = await query.order(search.name || search.digits || ids ? "name" : "updated_at", { ascending: !!(search.name || search.digits || ids) }).limit(limit + 1);
    if (error) return unavailable(error);
    const rows = (data as unknown as ClientRow[]).map(mapClient);
    const page = rows.slice(0, limit);
    // Para o navegador só sai a linha da lista (documento e telefone em parte).
    let items = (search.name || search.digits || ids ? sortClients(page) : page).map(clientListItem);
    if (ids) {
      // Na reserva: titular primeiro, depois acompanhantes, depois quem só recebeu nota.
      items = items.map(item => ({ ...item, role: roles.get(item.id) ?? "tomador" }))
        .sort((a, b) => ROLE_ORDER[a.role!] - ROLE_ORDER[b.role!]);
    } else if (options.withActivity && items.length) {
      items = await withActivity(client, property, items);
    }
    return { state: "ready", clients: items, truncated: rows.length > limit };
  } catch {
    return { state: "unavailable" };
  }
}

/** O cliente escolhido na confirmação da nota: nome, CPF/CNPJ, telefone e e-mail inteiros (preenchem a nota). */
export type ReservationClient = ClientRecord & { role: ClientRole };
export type ReservationClientsResult = { state: "ready"; clients: ReservationClient[] } | Unavailable;

/**
 * Os clientes de uma reserva com o cadastro inteiro (para corrigir na própria reserva): titular, acompanhantes e quem
 * recebeu nota dela, nessa ordem. Nomes de marcador ("adult1") ficam de fora.
 */
export async function reservationClients(reference: string): Promise<ReservationClientsResult> {
  if (!/^[A-Za-z0-9_-]{1,80}$/.test(reference)) return { state: "ready", clients: [] };
  try {
    const { client, property } = await context();
    const linked = await client.from("client_reservations").select("client_id,role").eq("property_id", property).eq("reservation_reference", reference).limit(100);
    if (linked.error) return unavailable(linked.error);
    const roles = new Map<string, ClientRole>();
    for (const row of linked.data as { client_id: string; role: ClientRole }[]) {
      const before = roles.get(row.client_id);
      if (!before || ROLE_ORDER[row.role] < ROLE_ORDER[before]) roles.set(row.client_id, row.role);
    }
    if (!roles.size) return { state: "ready", clients: [] };
    const { data, error } = await client.from("clients").select(CLIENT_COLUMNS).eq("property_id", property)
      .in("id", [...roles.keys()]).not("name", "imatch", PLACEHOLDER_NAME_SQL).limit(100);
    if (error) return unavailable(error);
    const clients = sortClients((data as unknown as ClientRow[]).map(mapClient))
      .map(record => ({ ...record, role: roles.get(record.id) ?? "tomador" as ClientRole }))
      .sort((a, b) => ROLE_ORDER[a.role] - ROLE_ORDER[b.role]);
    return { state: "ready", clients };
  } catch {
    return { state: "unavailable" };
  }
}

export type AddReservationGuestResult =
  | { state: "added"; id: string | null } | { state: "full"; slots: number } | { state: "already" } | { state: "company" } | Unavailable;

/**
 * Preenche um lugar vazio da reserva (pessoa que a Stays não informou, ou mandou como "adult2"): cria o cliente e o
 * liga à reserva, como titular se ela ainda não tem um, senão como acompanhante. CPF ou passaporte que já é de outro
 * cadastro: liga esse cadastro (sem trocar o nome dele). Nunca passa do número de pessoas da reserva.
 */
export async function addReservationGuest(input: {
  detail: Parameters<typeof staysReservationPayload>[0] & Parameters<typeof reservationGuestSlots>[0]; fields: ClientFields; actor: string;
}): Promise<AddReservationGuestResult> {
  const { detail, fields } = input;
  if (fields.cnpj) return { state: "company" };
  const current = await reservationClients(detail.reference);
  if (current.state !== "ready") return current;
  const people = current.clients.filter(client => client.role !== "tomador");
  const slots = reservationGuestSlots(detail);
  if (people.length >= slots) return { state: "full", slots };
  if (people.some(client => (fields.cpf && client.cpf === fields.cpf) || (fields.passport && client.passport === fields.passport))) return { state: "already" };
  const person = { role: people.some(client => client.role === "titular") ? "acompanhante" : "titular", name: fields.name,
    cpf: fields.cpf, passport: fields.cpf ? null : fields.passport, phone: fields.phone, email: fields.email,
    // Sem documento, uma chave nova: cada lugar preenchido é uma pessoa (dois "João" sem CPF não viram um só).
    stays_key: fields.cpf || fields.passport ? null : `added:${randomUUID()}` };
  try {
    const { client, property } = await context();
    const { error } = await client.rpc("sync_stays_clients", {
      p_property: property, p_reservation: staysReservationPayload(detail), p_people: [person], p_actor: input.actor.slice(0, 120),
    } as never);
    if (error) {
      if (!isClientsSchemaMissing(error)) logCode("sync_stays_clients (lugar da reserva)", error);
      return unavailable(error);
    }
    const after = await reservationClients(detail.reference);
    const added = after.state === "ready" ? after.clients.find(client => !people.some(before => before.id === client.id)) : undefined;
    return { state: "added", id: added?.id ?? null };
  } catch {
    return { state: "unavailable" };
  }
}

export async function getClientContact(id: string): Promise<{ state: "ready"; client: ClientContact } | { state: "not_found" } | Unavailable> {
  if (!UUID.test(id)) return { state: "not_found" };
  try {
    const { client, property } = await context();
    const { data, error } = await client.from("clients").select("id,name,cpf,cnpj,phone,email").eq("property_id", property).eq("id", id.toLowerCase()).maybeSingle();
    if (error) return unavailable(error);
    if (!data) return { state: "not_found" };
    const row = data as ClientContact;
    return { state: "ready", client: { id: row.id, name: row.name, cpf: row.cpf, cnpj: row.cnpj, phone: row.phone, email: row.email } };
  } catch {
    return { state: "unavailable" };
  }
}

export type ClientReservation = { reservationExternalId: string; reference: string; role: ClientRole; checkInDate: string | null; checkOutDate: string | null };
export type ClientNote = {
  kind: ClientNoteKind; documentId: string; reference: string; linkedAt: string;
  /** Da nota fiscal, quando deu para ler: número, valor, situação e data. */
  number: string | null; amountCents: number | null; status: string | null; issuedAt: string | null;
};
export type ClientDetailResult = { state: "ready"; client: ClientRecord; reservations: ClientReservation[]; notes: ClientNote[] } | { state: "not_found" } | Unavailable;

/** Um cliente com as reservas dele e as notas emitidas para ele (as mais recentes primeiro). */
export async function getClientDetail(id: string): Promise<ClientDetailResult> {
  if (!UUID.test(id)) return { state: "not_found" };
  try {
    const { client, property } = await context();
    const found = await client.from("clients").select(CLIENT_COLUMNS).eq("property_id", property).eq("id", id).maybeSingle();
    if (found.error) return unavailable(found.error);
    if (!found.data) return { state: "not_found" };
    const [reservations, links] = await Promise.all([
      client.from("client_reservations").select("reservation_external_id,reservation_reference,role,check_in_date,check_out_date")
        .eq("property_id", property).eq("client_id", id).order("check_in_date", { ascending: false, nullsFirst: false }).limit(200),
      client.from("client_notes").select("note_kind,document_id,reservation_reference,created_at")
        .eq("property_id", property).eq("client_id", id).order("created_at", { ascending: false }).limit(200),
    ]);
    if (reservations.error) return unavailable(reservations.error);
    if (links.error) return unavailable(links.error);
    const linkRows = links.data as { note_kind: ClientNoteKind; document_id: string; reservation_reference: string; created_at: string }[];
    const lodgingIds = linkRows.filter(row => row.note_kind === "lodging").map(row => row.document_id);
    const consumptionIds = linkRows.filter(row => row.note_kind === "consumption").map(row => row.document_id);
    // Número, valor e situação da nota: melhor esforço (sem a leitura, a lista mostra só o tipo e a reserva).
    const [lodging, consumption] = await Promise.all([
      lodgingIds.length ? client.from("reservation_invoices").select("id,number,amount_cents,status,updated_at").eq("property_id", property).in("id", lodgingIds)
        : Promise.resolve({ data: [], error: null }),
      consumptionIds.length ? client.from("nfce_documents").select("id,series,number,amount_cents,status,issued_at").eq("property_id", property).in("id", consumptionIds)
        : Promise.resolve({ data: [], error: null }),
    ]);
    const facts = new Map<string, Pick<ClientNote, "number" | "amountCents" | "status" | "issuedAt">>();
    for (const row of (lodging.error ? [] : lodging.data ?? []) as { id: string; number: string | null; amount_cents: number | string; status: string; updated_at: string }[])
      facts.set(`lodging:${row.id}`, { number: row.number, amountCents: Number(row.amount_cents), status: row.status, issuedAt: row.updated_at });
    for (const row of (consumption.error ? [] : consumption.data ?? []) as { id: string; series: number; number: number | string; amount_cents: number | string; status: string; issued_at: string | null }[])
      facts.set(`consumption:${row.id}`, { number: `${row.number} (série ${row.series})`, amountCents: Number(row.amount_cents), status: row.status, issuedAt: row.issued_at });
    return {
      state: "ready",
      client: mapClient(found.data as unknown as ClientRow),
      reservations: (reservations.data as { reservation_external_id: string; reservation_reference: string; role: ClientRole; check_in_date: string | null; check_out_date: string | null }[])
        .map(row => ({ reservationExternalId: row.reservation_external_id, reference: row.reservation_reference, role: row.role, checkInDate: row.check_in_date, checkOutDate: row.check_out_date })),
      notes: linkRows.map(row => ({ kind: row.note_kind, documentId: row.document_id, reference: row.reservation_reference, linkedAt: row.created_at,
        number: null, amountCents: null, status: null, issuedAt: null, ...facts.get(`${row.note_kind}:${row.document_id}`) })),
    };
  } catch {
    return { state: "unavailable" };
  }
}

// ---------------------------------------------------------------------------------------------------------------
// Escrita
// ---------------------------------------------------------------------------------------------------------------

export type SaveClientResult =
  | { state: "saved"; id: string; revision: number; created: boolean }
  /** Cliente novo com documento que já existe: nada gravado; existing é o cadastro de antes. */
  | { state: "exists"; id: string; revision: number }
  | { state: "changed" | "duplicate" | "not_found" | "invalid" }
  | Unavailable;

/** Cria (id ausente) ou corrige um cliente. revision = a que a tela leu (obrigatória para corrigir). */
export async function saveClient(input: { id?: string | null; revision?: number | null; fields: ClientFields; actor: string }): Promise<SaveClientResult> {
  if (input.id && (!UUID.test(input.id) || !Number.isSafeInteger(input.revision) || (input.revision ?? 0) < 1)) return { state: "invalid" };
  try {
    const { client, property } = await context();
    const { fields } = input;
    const { data, error } = await client.rpc("save_client", {
      p_property: property, p_client: input.id ?? null, p_revision: input.id ? input.revision : null, p_name: fields.name,
      p_cpf: fields.cpf, p_cnpj: fields.cnpj, p_passport: fields.passport, p_phone: fields.phone, p_email: fields.email, p_actor: input.actor.slice(0, 120),
    } as never);
    if (error) {
      const message = error.message ?? "";
      if (message.includes("CLIENT_CHANGED")) return { state: "changed" };
      if (message.includes("CLIENT_DUPLICATE") || error.code === "23505") return { state: "duplicate" };
      if (message.includes("CLIENT_NOT_FOUND")) return { state: "not_found" };
      if (message.includes("CLIENT_INVALID") || error.code === "23514") return { state: "invalid" };
      logCode("save_client", error);
      return unavailable(error);
    }
    const saved = data as { id: string; revision: number; created: boolean } | null;
    if (!saved?.id) return { state: "unavailable" };
    if (!input.id && !saved.created) return { state: "exists", id: saved.id, revision: Number(saved.revision) };
    return { state: "saved", id: saved.id, revision: Number(saved.revision), created: saved.created === true };
  } catch {
    return { state: "unavailable" };
  }
}

/**
 * Cria ou completa o cadastro do titular e dos acompanhantes de uma reserva lida da Stays. Melhor esforço: nunca
 * lança e nunca atrapalha a tela que chamou (o banco sem o 07, a Stays sem os hóspedes ou qualquer falha só não gravam).
 */
export async function syncReservationClients(detail: Parameters<typeof clientsFromStaysReservation>[0], actor = "stays"): Promise<{ state: "saved"; count: number } | { state: "skipped" } | Unavailable> {
  const payload = clientsFromStaysReservation(detail);
  if (!payload) return { state: "skipped" };
  try {
    const { client, property } = await context();
    const { data, error } = await client.rpc("sync_stays_clients", {
      p_property: property, p_reservation: payload.reservation, p_people: payload.people, p_actor: actor.slice(0, 120),
    } as never);
    if (error) {
      if (!isClientsSchemaMissing(error)) logCode("sync_stays_clients", error);
      return unavailable(error);
    }
    return { state: "saved", count: Number(data ?? 0) };
  } catch {
    return { state: "unavailable" };
  }
}

export type LinkNoteResult = { state: "linked"; clientId: string }
  | { state: "not_issued" | "not_found" | "invalid" | "document_mismatch" | "reference_unknown" } | Unavailable;

/**
 * Vincula uma nota JÁ EMITIDA ao cliente. taxId = o CPF/CNPJ de quem recebeu a nota, lido da PRÓPRIA nota pelo
 * servidor: o banco só vincula se o cliente tiver esse documento (document_mismatch), e só se a referência for mesmo
 * da reserva da nota (reference_unknown, na nota de hospedagem). Nota já vinculada fica com o cliente de antes.
 */
export async function linkClientNote(input: { clientId: string; kind: ClientNoteKind; documentId: string; reference: string; taxId: string; actor: string }): Promise<LinkNoteResult> {
  if (!UUID.test(input.clientId) || !UUID.test(input.documentId) || !/^[A-Za-z0-9_-]{1,120}$/.test(input.reference)
    || !/^(\d{11}|\d{14})$/.test(input.taxId) || (input.kind !== "lodging" && input.kind !== "consumption")) return { state: "invalid" };
  try {
    const { client, property } = await context();
    const { data, error } = await client.rpc("link_client_note", {
      p_property: property, p_client: input.clientId, p_kind: input.kind, p_document: input.documentId, p_reference: input.reference,
      p_tax_id: input.taxId, p_actor: input.actor.slice(0, 120),
    } as never);
    if (error) {
      const message = error.message ?? "";
      if (message.includes("NOTE_NOT_ISSUED")) return { state: "not_issued" };
      if (message.includes("CLIENT_DOCUMENT_MISMATCH")) return { state: "document_mismatch" };
      if (message.includes("NOTE_REFERENCE_UNKNOWN")) return { state: "reference_unknown" };
      if (message.includes("CLIENT_NOT_FOUND")) return { state: "not_found" };
      if (message.includes("CLIENT_INVALID")) return { state: "invalid" };
      if (!isClientsSchemaMissing(error)) logCode("link_client_note", error);
      return unavailable(error);
    }
    return typeof data === "string" ? { state: "linked", clientId: data } : { state: "unavailable" };
  } catch {
    return { state: "unavailable" };
  }
}

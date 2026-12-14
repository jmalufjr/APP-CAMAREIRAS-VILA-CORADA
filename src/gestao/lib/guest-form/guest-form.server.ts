import "server-only";
import { createClient } from "@supabase/supabase-js";
import { clientsFromStaysReservation, isClientsSchemaMissing, staysReservationPayload } from "@/gestao/lib/clients/clients";
import type { StaysReservationDetail } from "@/gestao/lib/integrations/stays/stays-contract";
import {
  dataContext, documentContext, guestFormTokenHash, newGuestFormToken, sealGuestForm, sha256Hex, tokenContext, unsealGuestForm,
} from "./guest-form-crypto.server";
import {
  guestFormLinkStatus, guestFormSummary, isGuestFormToken, parseStoredGuestForm,
  type GuestFormData, type GuestFormSummary, type GuestFormDays, type GuestFormFileType, type GuestFormLinkStatus,
} from "./guest-form";

/**
 * Ficha do hóspede no banco (supabase/gestao/09-gestao-ficha-hospede.sql). Escrita só pelas funções do banco; leitura
 * direta, com o service_role. Banco sem o 09: tudo responde { state: "missing" } e nada lança.
 * Nenhum dado pessoal vai para log: só o código do erro.
 */

async function context() {
  if (!process.env.SUPABASE_URL || !process.env.SUPABASE_SERVICE_ROLE_KEY) throw new Error("SUPABASE_NOT_CONFIGURED");
  const client = createClient(process.env.SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY, { db: { schema: "gestao" }, auth: { autoRefreshToken: false, persistSession: false } });
  const { data, error } = await client.from("properties").select("id").eq("name", "Vila Corada").single();
  if (error || !data) throw new Error("SUPABASE_PROPERTY_UNAVAILABLE");
  return { client, property: (data as { id: string }).id };
}
type Db = Awaited<ReturnType<typeof context>>["client"];
type DbError = { code?: string | null; message?: string | null } | null;
export type GuestFormUnavailable = { state: "missing" } | { state: "unavailable" };
const unavailable = (error: DbError): GuestFormUnavailable => isClientsSchemaMissing(error) ? { state: "missing" } : { state: "unavailable" };
const logCode = (where: string, error: DbError) => console.warn(`[gestao/ficha] ${where}: ${error?.code ?? "erro"}`);
const raised = (error: DbError, code: string) => !!error?.message && error.message.includes(code);
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const DAY_MS = 86_400_000;

type LinkRow = { id: string; property_id: string; reservation_external_id: string; reservation_reference: string; token_sealed: string; status: string;
  expires_at: string; submissions: number; last_submitted_at: string | null; last_opened_at: string | null; revision: number };
const LINK_COLUMNS = "id,property_id,reservation_external_id,reservation_reference,token_sealed,status,expires_at,submissions,last_submitted_at,last_opened_at,revision";

export type GuestFormLinkView = {
  status: GuestFormLinkStatus; expiresAt: string; revision: number; submissions: number;
  lastSubmittedAt: string | null; lastOpenedAt: string | null;
  /** O código do link (só para a equipe montar o endereço); null quando não deu para decifrar. */
  token: string | null;
};
function linkView(row: LinkRow): GuestFormLinkView {
  let token: string | null = null;
  try {
    const value = unsealGuestForm(row.token_sealed, tokenContext(row.property_id, row.reservation_external_id)).toString("utf8");
    token = isGuestFormToken(value) ? value : null;
  } catch {
    token = null;
  }
  return { status: guestFormLinkStatus(row.status, row.expires_at), expiresAt: row.expires_at, revision: Number(row.revision), submissions: Number(row.submissions),
    lastSubmittedAt: row.last_submitted_at, lastOpenedAt: row.last_opened_at, token };
}

/** O link como a tela da reserva usa: o endereço completo só enquanto ele aceita a ficha. */
export type GuestFormLinkScreen = { status: GuestFormLinkStatus; expiresAt: string; revision: number; submissions: number;
  lastOpenedAt: string | null; lastSubmittedAt: string | null; url: string | null };
export function guestFormLinkForScreen(link: GuestFormLinkView, origin: string): GuestFormLinkScreen {
  return { status: link.status, expiresAt: link.expiresAt, revision: link.revision, submissions: link.submissions,
    lastOpenedAt: link.lastOpenedAt, lastSubmittedAt: link.lastSubmittedAt,
    url: link.token && link.status === "active" ? guestFormPublicUrl(link.token, origin) : null };
}

/**
 * Endereço que vai para o hóspede. Em produção, o link curto do domínio próprio (ficha.vilacorada.com.br/<código>,
 * GUEST_FORM_PUBLIC_ORIGIN troca o domínio); fora dela, o endereço do próprio ambiente.
 */
export function guestFormPublicUrl(token: string, origin: string): string {
  const publicOrigin = process.env.GUEST_FORM_PUBLIC_ORIGIN?.trim()
    || (process.env.VERCEL_ENV === "production" ? "https://ficha.vilacorada.com.br" : "");
  return publicOrigin ? `${publicOrigin.replace(/\/+$/, "")}/${token}` : `${origin}/ficha/${token}`;
}

// ---------------------------------------------------------------------------------------------------------------
// Equipe: o link da reserva
// ---------------------------------------------------------------------------------------------------------------

export type GuestFormLinkResult = { state: "ready"; link: GuestFormLinkView | null } | GuestFormUnavailable;

export async function guestFormLink(externalId: string): Promise<GuestFormLinkResult> {
  try {
    const { client, property } = await context();
    const { data, error } = await client.from("guest_form_links").select(LINK_COLUMNS).eq("property_id", property).eq("reservation_external_id", externalId).maybeSingle();
    if (error) {
      if (!isClientsSchemaMissing(error)) logCode("guestFormLink", error);
      return unavailable(error);
    }
    return { state: "ready", link: data ? linkView(data as LinkRow) : null };
  } catch {
    return { state: "unavailable" };
  }
}

export type GuestFormLinkAction = "issue" | "reactivate" | "deactivate";
export type SetGuestFormLinkResult = { state: "saved"; link: GuestFormLinkView } | { state: "changed" } | { state: "invalid" } | GuestFormUnavailable;

/**
 * Gera, reativa ou desativa o link da reserva. revision: a que a tela viu (null = a reserva ainda não tinha link).
 * "issue" troca o código (o endereço anterior para de valer); "reactivate" mantém o endereço que o hóspede já recebeu.
 */
export async function setGuestFormLink(input: { externalId: string; reference: string; action: GuestFormLinkAction; days: GuestFormDays;
  revision: number | null; actor: string }): Promise<SetGuestFormLinkResult> {
  try {
    const { client, property } = await context();
    const token = input.action === "issue" ? newGuestFormToken() : null;
    const { error } = await client.rpc("guest_form_link_set", {
      p_property: property, p_external: input.externalId, p_reference: input.reference, p_action: input.action,
      p_token_hash: token ? guestFormTokenHash(token) : null,
      p_token_sealed: token ? sealGuestForm(token, tokenContext(property, input.externalId)) : null,
      p_expires_at: input.action === "deactivate" ? null : new Date(Date.now() + input.days * DAY_MS).toISOString(),
      p_revision: input.revision, p_actor: input.actor.slice(0, 120),
    } as never);
    if (error) {
      if (raised(error, "GUEST_FORM_LINK_CHANGED")) return { state: "changed" };
      if (raised(error, "GUEST_FORM_INVALID")) return { state: "invalid" };
      if (!isClientsSchemaMissing(error)) logCode("guest_form_link_set", error);
      return unavailable(error);
    }
    const read = await guestFormLink(input.externalId);
    if (read.state !== "ready" || !read.link) return read.state === "ready" ? { state: "unavailable" } : read;
    return { state: "saved", link: read.link };
  } catch {
    return { state: "unavailable" };
  }
}

// ---------------------------------------------------------------------------------------------------------------
// Hóspede: abrir e enviar
// ---------------------------------------------------------------------------------------------------------------

export type OpenGuestFormResult =
  | { state: "open"; reference: string; externalId: string; expiresAt: string }
  | { state: "closed"; reason: "expired" | "inactive" | "submitted" }
  | { state: "unknown" }
  | GuestFormUnavailable;

/** Confere o código do endereço. touch = registra que o hóspede abriu (só na página, não a cada pedido). */
export async function openGuestForm(token: string, options: { touch?: boolean } = {}): Promise<OpenGuestFormResult> {
  if (!isGuestFormToken(token)) return { state: "unknown" };
  try {
    const { client } = await context();
    const hash = guestFormTokenHash(token);
    const { data, error } = await client.from("guest_form_links").select("reservation_external_id,reservation_reference,status,expires_at").eq("token_hash", hash).maybeSingle();
    if (error) return unavailable(error);
    if (!data) return { state: "unknown" };
    const row = data as Pick<LinkRow, "reservation_external_id" | "reservation_reference" | "status" | "expires_at">;
    const status = guestFormLinkStatus(row.status, row.expires_at);
    if (status !== "active") return { state: "closed", reason: status };
    if (options.touch) {
      const touched = await client.rpc("guest_form_touch", { p_token_hash: hash } as never);
      if (touched.error) logCode("guest_form_touch", touched.error);
    }
    return { state: "open", reference: row.reservation_reference, externalId: row.reservation_external_id, expiresAt: row.expires_at };
  } catch {
    return { state: "unavailable" };
  }
}

export type GuestFormFile = { mime: GuestFormFileType; bytes: Uint8Array };
export type SubmitGuestFormResult =
  | { state: "saved"; submissionId: string; reference: string; externalId: string }
  | { state: "closed" } | { state: "unknown" } | GuestFormUnavailable;

/** Grava a ficha (cifrada) e o arquivo (cifrado). O banco confere de novo se o link ainda aceita ficha. */
export async function submitGuestForm(token: string, data: GuestFormData, file: GuestFormFile | null): Promise<SubmitGuestFormResult> {
  if (!isGuestFormToken(token)) return { state: "unknown" };
  try {
    const { client, property } = await context();
    const hash = guestFormTokenHash(token);
    const found = await client.from("guest_form_links").select("property_id,reservation_external_id").eq("token_hash", hash).maybeSingle();
    if (found.error) return unavailable(found.error);
    if (!found.data) return { state: "unknown" };
    const link = found.data as Pick<LinkRow, "property_id" | "reservation_external_id">;
    if (link.property_id !== property) return { state: "unknown" };
    const { data: saved, error } = await client.rpc("guest_form_submit", {
      p_token_hash: hash,
      p_data_sealed: sealGuestForm(JSON.stringify(data), dataContext(property, link.reservation_external_id)),
      p_document_mime: file?.mime ?? null, p_document_size: file?.bytes.byteLength ?? null,
      p_document_sha256: file ? sha256Hex(file.bytes) : null,
      p_document_sealed: file ? sealGuestForm(Buffer.from(file.bytes), documentContext(property, link.reservation_external_id)) : null,
    } as never);
    if (error) {
      if (raised(error, "GUEST_FORM_LINK_CLOSED")) return { state: "closed" };
      if (!isClientsSchemaMissing(error)) logCode("guest_form_submit", error);
      return unavailable(error);
    }
    const row = saved as { id?: unknown; reference?: unknown; external_id?: unknown } | null;
    if (!row || typeof row.id !== "string" || typeof row.reference !== "string" || typeof row.external_id !== "string") return { state: "unavailable" };
    return { state: "saved", submissionId: row.id, reference: row.reference, externalId: row.external_id };
  } catch {
    return { state: "unavailable" };
  }
}

/**
 * Depois do envio: completa o cadastro do titular com o que o hóspede mandou (a função do banco só PREENCHE campo
 * vazio, nunca troca nome nem documento) e liga a ficha a esse cliente. Melhor esforço: falhou, a ficha continua
 * na reserva e a equipe vê do mesmo jeito.
 */
export async function linkGuestFormToClient(submissionId: string, detail: StaysReservationDetail, data: GuestFormData): Promise<void> {
  try {
    const { client, property } = await context();
    const titular = clientsFromStaysReservation(detail)?.people.find(person => person.role === "titular") ?? null;
    const person = { role: "titular", name: data.name, cpf: data.cpf, passport: data.cpf ? null : data.passport, phone: data.phone, email: data.email,
      stays_key: titular?.stays_key ?? null };
    const synced = await client.rpc("sync_stays_clients", { p_property: property, p_reservation: staysReservationPayload(detail), p_people: [person],
      p_actor: "ficha do hóspede" } as never);
    if (synced.error) { logCode("sync_stays_clients (ficha)", synced.error); return; }
    const owner = await findTitularClient(client, property, detail.externalId, data);
    if (!owner) return;
    const linked = await client.rpc("guest_form_set_client", { p_property: property, p_submission: submissionId, p_client: owner } as never);
    if (linked.error) logCode("guest_form_set_client", linked.error);
  } catch {
    // melhor esforço
  }
}

async function findTitularClient(client: Db, property: string, externalId: string, data: GuestFormData): Promise<string | null> {
  const { data: rows, error } = await client.from("client_reservations").select("client_id,role,clients!inner(cpf,passport)")
    .eq("property_id", property).eq("reservation_external_id", externalId).in("role", ["titular", "acompanhante"]).limit(80);
  if (error || !rows) return null;
  const list = rows as unknown as { client_id: string; role: string; clients: { cpf: string | null; passport: string | null } | { cpf: string | null; passport: string | null }[] }[];
  const doc = (entry: typeof list[number]) => Array.isArray(entry.clients) ? entry.clients[0] : entry.clients;
  const byDocument = list.find(entry => (data.cpf && doc(entry)?.cpf === data.cpf) || (data.passport && doc(entry)?.passport === data.passport));
  return byDocument?.client_id ?? list.find(entry => entry.role === "titular")?.client_id ?? null;
}

// ---------------------------------------------------------------------------------------------------------------
// Equipe: fichas recebidas
// ---------------------------------------------------------------------------------------------------------------

export type GuestFormSubmissionView = {
  id: string; reference: string; createdAt: string; clientId: string | null;
  /** null = não deu para decifrar (chave trocada ou conteúdo alterado). */
  data: GuestFormData | null;
  document: { mime: GuestFormFileType; size: number } | null;
  reviewedBy: string | null; reviewedAt: string | null;
};
type SubmissionRow = { id: string; property_id: string; reservation_external_id: string; reservation_reference: string; client_id: string | null; data_sealed: string;
  has_document: boolean; reviewed_by: string | null; reviewed_at: string | null; created_at: string };
const SUBMISSION_COLUMNS = "id,property_id,reservation_external_id,reservation_reference,client_id,data_sealed,has_document,reviewed_by,reviewed_at,created_at";

async function submissionViews(client: Db, property: string, rows: SubmissionRow[]): Promise<GuestFormSubmissionView[]> {
  const withDocument = rows.filter(row => row.has_document).map(row => row.id);
  const documents = new Map<string, { mime: GuestFormFileType; size: number }>();
  if (withDocument.length) {
    const { data } = await client.from("guest_form_documents").select("submission_id,mime_type,size_bytes").eq("property_id", property).in("submission_id", withDocument);
    for (const entry of (data ?? []) as { submission_id: string; mime_type: GuestFormFileType; size_bytes: number }[])
      documents.set(entry.submission_id, { mime: entry.mime_type, size: Number(entry.size_bytes) });
  }
  return rows.map(row => {
    let data: GuestFormData | null = null;
    try {
      data = parseStoredGuestForm(JSON.parse(unsealGuestForm(row.data_sealed, dataContext(row.property_id, row.reservation_external_id)).toString("utf8")));
    } catch {
      data = null;
    }
    return { id: row.id, reference: row.reservation_reference, createdAt: row.created_at, clientId: row.client_id, data,
      document: documents.get(row.id) ?? null, reviewedBy: row.reviewed_by, reviewedAt: row.reviewed_at };
  });
}

export type GuestFormSubmissionsResult = { state: "ready"; submissions: GuestFormSubmissionView[] } | GuestFormUnavailable;

/** Fichas de uma reserva (por id da reserva) ou de um cliente, as mais recentes primeiro. */
export async function guestFormSubmissions(filter: { externalId: string } | { clientId: string }): Promise<GuestFormSubmissionsResult> {
  if ("clientId" in filter && !UUID.test(filter.clientId)) return { state: "ready", submissions: [] };
  try {
    const { client, property } = await context();
    let query = client.from("guest_form_submissions").select(SUBMISSION_COLUMNS).eq("property_id", property);
    query = "externalId" in filter ? query.eq("reservation_external_id", filter.externalId) : query.eq("client_id", filter.clientId.toLowerCase());
    const { data, error } = await query.order("created_at", { ascending: false }).limit(20);
    if (error) {
      if (!isClientsSchemaMissing(error)) logCode("guestFormSubmissions", error);
      return unavailable(error);
    }
    return { state: "ready", submissions: await submissionViews(client, property, (data ?? []) as SubmissionRow[]) };
  } catch {
    return { state: "unavailable" };
  }
}

/** As fichas para o navegador: só o resumo (documentos em parte), nunca o conteúdo inteiro. */
export function guestFormSubmissionItems(submissions: GuestFormSubmissionView[]): { id: string; reference: string; createdAt: string; clientId: string | null;
  summary: GuestFormSummary | null; document: { mime: GuestFormFileType; size: number } | null; reviewedBy: string | null; reviewedAt: string | null }[] {
  return submissions.map(({ data, ...rest }) => ({ ...rest, summary: data ? guestFormSummary(data) : null }));
}

/** A ficha mais recente da reserva que dá para ler (para a confirmação da nota já abrir com quem o hóspede indicou). */
export async function latestGuestForm(externalId: string): Promise<GuestFormData | null> {
  const result = await guestFormSubmissions({ externalId });
  return result.state === "ready" ? result.submissions.find(entry => entry.data)?.data ?? null : null;
}

export type GuestFormDocumentResult = { state: "ready"; mime: GuestFormFileType; bytes: Buffer; reference: string } | { state: "not_found" } | GuestFormUnavailable;

export async function guestFormDocument(submissionId: string): Promise<GuestFormDocumentResult> {
  if (!UUID.test(submissionId)) return { state: "not_found" };
  try {
    const { client, property } = await context();
    const id = submissionId.toLowerCase();
    const [submission, document] = await Promise.all([
      client.from("guest_form_submissions").select("reservation_external_id,reservation_reference").eq("property_id", property).eq("id", id).maybeSingle(),
      client.from("guest_form_documents").select("mime_type,sha256,content_sealed").eq("property_id", property).eq("submission_id", id).maybeSingle(),
    ]);
    if (submission.error || document.error) return unavailable(submission.error ?? document.error);
    if (!submission.data || !document.data) return { state: "not_found" };
    const owner = submission.data as { reservation_external_id: string; reservation_reference: string };
    const row = document.data as { mime_type: GuestFormFileType; sha256: string; content_sealed: string };
    const bytes = unsealGuestForm(row.content_sealed, documentContext(property, owner.reservation_external_id));
    if (sha256Hex(bytes) !== row.sha256) return { state: "unavailable" };
    return { state: "ready", mime: row.mime_type, bytes, reference: owner.reservation_reference };
  } catch {
    return { state: "unavailable" };
  }
}

export async function reviewGuestForm(submissionId: string, reviewed: boolean, actor: string): Promise<{ state: "saved" } | { state: "not_found" } | GuestFormUnavailable> {
  if (!UUID.test(submissionId)) return { state: "not_found" };
  try {
    const { client, property } = await context();
    const { error } = await client.rpc("guest_form_review", { p_property: property, p_submission: submissionId.toLowerCase(), p_reviewed: reviewed,
      p_actor: actor.slice(0, 120) } as never);
    if (error) {
      if (raised(error, "GUEST_FORM_NOT_FOUND")) return { state: "not_found" };
      if (!isClientsSchemaMissing(error)) logCode("guest_form_review", error);
      return unavailable(error);
    }
    return { state: "saved" };
  } catch {
    return { state: "unavailable" };
  }
}

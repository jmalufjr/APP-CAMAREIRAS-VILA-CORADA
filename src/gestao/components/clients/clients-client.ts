/**
 * Chamadas de rede do cadastro de clientes, do lado do navegador (fetch na própria área). Toda falha vira frase pronta
 * para a tela, nunca texto técnico, e nunca lança. Os dados (inclusive o CPF da busca) vão sempre no corpo do pedido.
 */
import { gestaoPath } from "@/gestao/lib/base-path";
import { CLIENTS_PENDING_MESSAGE, CLIENTS_UNAVAILABLE_MESSAGE, type ClientContact, type ClientListItem, type ClientNoteKind } from "@/gestao/lib/clients/clients";

type Raw = Record<string, unknown>;
const isRecord = (value: unknown): value is Raw => !!value && typeof value === "object" && !Array.isArray(value);
const text = (value: unknown, max: number): string | null => typeof value === "string" && value.trim() ? value.trim().slice(0, max) : null;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Uma linha da lista como a rota devolve (documento e telefone só em parte); null quando não tem id ou nome. */
export function normalizeClientItem(raw: unknown): ClientListItem | null {
  if (!isRecord(raw) || typeof raw.id !== "string" || !UUID.test(raw.id)) return null;
  const name = text(raw.name, 150);
  if (!name) return null;
  const count = (value: unknown) => typeof value === "number" && Number.isInteger(value) && value >= 0 ? value : undefined;
  const item: ClientListItem = { id: raw.id.toLowerCase(), name, documentLabel: text(raw.documentLabel, 60) ?? "Sem documento", phoneLabel: text(raw.phoneLabel, 30),
    source: raw.source === "manual" ? "manual" : "stays", updatedAt: text(raw.updatedAt, 40) ?? "" };
  if (raw.role === "titular" || raw.role === "acompanhante" || raw.role === "tomador") item.role = raw.role;
  if (typeof raw.lastStay === "string" && /^\d{4}-\d{2}-\d{2}$/.test(raw.lastStay)) item.lastStay = raw.lastStay;
  if (count(raw.reservations) !== undefined) item.reservations = count(raw.reservations);
  if (count(raw.notes) !== undefined) item.notes = count(raw.notes);
  return item;
}
/** O cliente escolhido, com os dados inteiros (só pela rota de escolher um cliente). */
export function normalizeClientContact(raw: unknown): ClientContact | null {
  if (!isRecord(raw) || typeof raw.id !== "string" || !UUID.test(raw.id)) return null;
  const name = text(raw.name, 150);
  if (!name) return null;
  const digits = (value: unknown, pattern: RegExp) => typeof value === "string" && pattern.test(value) ? value : null;
  return { id: raw.id.toLowerCase(), name, cpf: digits(raw.cpf, /^\d{11}$/), cnpj: digits(raw.cnpj, /^\d{14}$/),
    phone: digits(raw.phone, /^\d{10,15}$/), email: text(raw.email, 80) };
}

/** Resultado de uma chamada: pending = o banco ainda não tem o cadastro (a tela esconde o recurso e avisa). */
export type ClientsCall<T> = { ok: true; value: T } | { ok: false; pending: boolean; message: string; field?: string };

async function post(path: string, payload: unknown, signal?: AbortSignal): Promise<{ status: number; body: Raw | null } | null> {
  try {
    const response = await fetch(gestaoPath(path), { method: "POST", cache: "no-store", signal,
      headers: { Accept: "application/json", "Content-Type": "application/json" }, body: JSON.stringify(payload) });
    const body: unknown = await response.json().catch(() => null);
    return { status: response.status, body: isRecord(body) ? body : null };
  } catch {
    return null;
  }
}
function failure<T>(answer: { status: number; body: Raw | null } | null, fallback: string): ClientsCall<T> {
  if (!answer) return { ok: false, pending: false, message: fallback };
  const pending = answer.body?.code === "CLIENTS_PENDING";
  const message = pending ? CLIENTS_PENDING_MESSAGE : text(answer.body?.message, 240) ?? fallback;
  const field = text(answer.body?.field, 20);
  return { ok: false, pending, message, ...(field ? { field } : {}) };
}

export type ClientSearchValue = { clients: ClientListItem[]; truncated: boolean; /** Número digitado incompleto: não buscou. */ incomplete?: boolean };
/** Busca pelo nome ou pelos números; reference = só os clientes daquela reserva. */
export async function searchClients(input: { search?: string; reference?: string | null }, signal?: AbortSignal): Promise<ClientsCall<ClientSearchValue>> {
  const answer = await post("/api/clientes/buscar", { ...(input.search ? { busca: input.search } : {}), ...(input.reference ? { reserva: input.reference } : {}) }, signal);
  if (answer?.status === 200 && answer.body?.ok === true && Array.isArray(answer.body.clients)) {
    return { ok: true, value: { clients: answer.body.clients.flatMap(entry => { const client = normalizeClientItem(entry); return client ? [client] : []; }),
      truncated: answer.body.truncated === true, ...(answer.body.incomplete === true ? { incomplete: true } : {}) } };
  }
  return failure(answer, CLIENTS_UNAVAILABLE_MESSAGE);
}

/** Os dados inteiros de UM cliente, para preencher a nota com ele. */
export async function pickClientRequest(id: string): Promise<ClientsCall<ClientContact>> {
  const answer = await post("/api/clientes/escolher", { id });
  const client = answer?.status === 200 && answer.body?.ok === true ? normalizeClientContact(answer.body.client) : null;
  return client ? { ok: true, value: client } : failure(answer, "Não foi possível abrir este cliente agora. Tente de novo.");
}

export type SavedClient = { id: string; revision: number; created: boolean; existing: boolean };
/** Cria (sem id) ou corrige um cliente. existing = o documento já era de outro cadastro: use o id devolvido. */
export async function saveClientRequest(input: { id?: string | null; revision?: number | null; name: string; document: string; passport?: string; phone?: string; email?: string }): Promise<ClientsCall<SavedClient>> {
  const answer = await post("/api/clientes", input);
  const body = answer?.body;
  if (answer?.status === 200 && body?.ok === true && typeof body.id === "string" && UUID.test(body.id))
    return { ok: true, value: { id: body.id.toLowerCase(), revision: typeof body.revision === "number" ? body.revision : 1, created: body.created === true, existing: body.existing === true } };
  return failure(answer, "Não foi possível salvar o cliente agora. Tente de novo.");
}

/** Preenche um lugar vazio da reserva com esta pessoa (a reserva é conferida no servidor, na Stays). */
export async function addReservationGuestRequest(input: { reference: string; name: string; document: string; passport?: string; phone?: string; email?: string }): Promise<ClientsCall<{ id: string | null }>> {
  const answer = await post("/api/clientes/reserva", input);
  const body = answer?.body;
  if (answer?.status === 200 && body?.ok === true) return { ok: true, value: { id: typeof body.id === "string" && UUID.test(body.id) ? body.id.toLowerCase() : null } };
  return failure(answer, "Não foi possível cadastrar a pessoa nesta reserva agora. Tente de novo.");
}

/**
 * Depois da nota emitida: guarda no cadastro de quem é a nota. Melhor esforço (a nota já saiu de qualquer jeito). Quem
 * recebeu a nota o servidor lê da própria nota; clientId = o cliente escolhido (só vale se tiver o documento da nota).
 */
export async function linkNoteRequest(input: { reference: string; kind: ClientNoteKind; documentId: string; clientId: string | null }): Promise<ClientsCall<{ linked: boolean }>> {
  const answer = await post("/api/clientes/notas", input);
  if (answer?.status === 200 && answer.body?.ok === true) return { ok: true, value: { linked: answer.body.linked === true } };
  return failure(answer, CLIENTS_UNAVAILABLE_MESSAGE);
}

export type ImportStep = "stays" | "notas";
export type ImportBatch = {
  done: boolean; cursor: unknown;
  /** Etapa "stays": reservas lidas, pessoas gravadas, reservas que não deu para ler e em que mês está. */
  reservations?: number; people?: number; failed?: number; progress?: { step: number; total: number; label: string };
  /** Etapa "notas": notas ligadas a um cliente, notas que ficaram de fora (sem CPF/CNPJ, sem reserva) e notas olhadas. */
  linked?: number; skipped?: number; scanned?: number;
};
/** Um lote da importação do cadastro; cursor null = começar a etapa. */
export async function importClientsRequest(input: { step: ImportStep; period?: "full" | "recent"; cursor: unknown }, signal?: AbortSignal): Promise<ClientsCall<ImportBatch>> {
  const answer = await post("/api/clientes/importar", { etapa: input.step, ...(input.period ? { periodo: input.period } : {}), cursor: input.cursor ?? null }, signal);
  const body = answer?.body;
  if (answer?.status === 200 && body?.ok === true) {
    const number = (value: unknown) => typeof value === "number" && Number.isFinite(value) ? value : 0;
    const progress = isRecord(body.progress) ? { step: number(body.progress.step), total: number(body.progress.total), label: text(body.progress.label, 20) ?? "" } : undefined;
    return { ok: true, value: { done: body.state === "done", cursor: body.next ?? null, reservations: number(body.reservations), people: number(body.people),
      failed: number(body.failed), linked: number(body.linked), skipped: number(body.skipped), scanned: number(body.scanned), ...(progress ? { progress } : {}) } };
  }
  return failure(answer, "A importação parou. Tente continuar em instantes.");
}

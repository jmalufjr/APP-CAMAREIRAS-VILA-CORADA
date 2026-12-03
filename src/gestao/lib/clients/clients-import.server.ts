import "server-only";
import { StaysApiError, StaysReadOnlyClient } from "@/gestao/lib/integrations/stays/stays-client.server";
import { resolveStaysConnection } from "@/gestao/lib/integrations/stays/stays-connection.server";
import { StaysContractError } from "@/gestao/lib/integrations/stays/stays-contract";
import { attachIssuedNote } from "./client-notes.server";
import { pendingIssuedNotes, syncReservationClients, type PendingNotesCursor } from "./clients.server";

/**
 * Importação do cadastro de clientes com o que já existe, em lotes pequenos que a tela pede um depois do outro (cada
 * pedido cabe no tempo de uma rota e não disputa o limite de chamadas da Stays com o sistema principal):
 *  1. "stays": as reservas da Stays, mês a mês pela data de chegada, 20 por lote. De cada reserva entram o titular e
 *     os acompanhantes (mesma regra de quando a reserva é aberta: a Stays só preenche campo vazio).
 *  2. "notas": as notas já emitidas que ainda não estão no cadastro de ninguém, 20 por lote (quem recebeu a nota é
 *     lido da própria nota).
 * Tudo pode ser repetido sem duplicar nada. Nenhum dado pessoal vai para log nem para a resposta.
 */

export type ImportPeriod = "full" | "recent";
/** Quantos meses para trás cada período cobre (as próximas chegadas, até 12 meses, entram sempre). */
const MONTHS_BACK: Record<ImportPeriod, number> = { full: 36, recent: 2 };
const MONTHS_AHEAD = 12;
const CONCURRENCY = 3;

const pad = (value: number) => String(value).padStart(2, "0");
const monthKey = (year: number, month: number) => `${year}-${pad(month)}`;
function shiftMonth(key: string, delta: number) {
  const [year, month] = key.split("-").map(Number);
  const index = year * 12 + (month - 1) + delta;
  return monthKey(Math.floor(index / 12), (index % 12) + 1);
}
const monthIndex = (key: string) => { const [year, month] = key.split("-").map(Number); return year * 12 + month - 1; };
const lastDay = (key: string) => { const [year, month] = key.split("-").map(Number); return new Date(Date.UTC(year, month, 0)).getUTCDate(); };
function currentMonth(now: Date) {
  const parts = new Intl.DateTimeFormat("en-CA", { timeZone: "America/Sao_Paulo", year: "numeric", month: "2-digit" }).formatToParts(now);
  return `${parts.find(part => part.type === "year")!.value}-${parts.find(part => part.type === "month")!.value}`;
}
const MONTH_NAMES = ["jan", "fev", "mar", "abr", "mai", "jun", "jul", "ago", "set", "out", "nov", "dez"];
const monthLabel = (key: string) => { const [year, month] = key.split("-").map(Number); return `${MONTH_NAMES[month - 1]}/${year}`; };

/** Primeiro e último mês do período, contados a partir de hoje. */
export function importRange(period: ImportPeriod, now = new Date()) {
  const current = currentMonth(now);
  return { first: shiftMonth(current, -MONTHS_BACK[period]), last: shiftMonth(current, MONTHS_AHEAD) };
}

export type StaysCursor = { month: string; skip: number };
export type StaysBatchResult =
  | { state: "done" | "next"; next: StaysCursor | null; reservations: number; people: number; failed: number;
    progress: { step: number; total: number; label: string } }
  | { state: "invalid" } | { state: "stays_unavailable"; reason: string } | { state: "missing" | "unavailable" };

/** Um lote de reservas da Stays. cursor null = começar do primeiro mês do período. */
export async function importStaysBatch(period: ImportPeriod, cursor: StaysCursor | null, now = new Date()): Promise<StaysBatchResult> {
  const range = importRange(period, now);
  const at = cursor ?? { month: range.first, skip: 0 };
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(at.month) || !Number.isInteger(at.skip) || at.skip < 0 || at.skip > 5000
    || monthIndex(at.month) < monthIndex(range.first) || monthIndex(at.month) > monthIndex(range.last)) return { state: "invalid" };
  const connection = resolveStaysConnection();
  if (connection.state !== "ready") return { state: "stays_unavailable", reason: connection.reason };
  const stays = new StaysReadOnlyClient({ baseUrl: connection.baseUrl, login: connection.login, password: connection.password, maxAttempts: 4 });

  let page: Awaited<ReturnType<StaysReadOnlyClient["listReservationsByArrival"]>>;
  try {
    page = await stays.listReservationsByArrival({ from: `${at.month}-01`, to: `${at.month}-${pad(lastDay(at.month))}` }, at.skip);
  } catch (error) {
    return { state: "stays_unavailable", reason: error instanceof StaysApiError ? error.code : error instanceof StaysContractError ? "STAYS_INVALID_RESPONSE" : "STAYS_UNAVAILABLE" };
  }

  let people = 0;
  let failed = 0;
  let reservations = 0;
  let database: "missing" | "unavailable" | null = null;
  const clients: Parameters<StaysReadOnlyClient["getReservationPeople"]>[1] = new Map();
  const queue = [...page.records];
  await Promise.all(Array.from({ length: CONCURRENCY }, async () => {
    for (let reservation = queue.shift(); reservation; reservation = queue.shift()) {
      if (database) return;
      try {
        const detail = await stays.getReservationPeople(reservation, clients);
        const saved = await syncReservationClients(detail, "importacao");
        if (saved.state === "saved") { reservations += 1; people += saved.count; }
        else if (saved.state === "missing" || saved.state === "unavailable") database = saved.state;
      } catch {
        failed += 1;
      }
    }
  }));
  if (database) return { state: database };

  const next: StaysCursor | null = page.more ? { month: at.month, skip: at.skip + 20 }
    : monthIndex(at.month) < monthIndex(range.last) ? { month: shiftMonth(at.month, 1), skip: 0 } : null;
  const total = monthIndex(range.last) - monthIndex(range.first) + 1;
  return { state: next ? "next" : "done", next, reservations, people, failed,
    progress: { step: monthIndex(at.month) - monthIndex(range.first) + 1, total, label: monthLabel(at.month) } };
}

export type NotesBatchResult =
  | { state: "done" | "next"; next: PendingNotesCursor | null; linked: number; skipped: number; scanned: number }
  | { state: "invalid" } | { state: "missing" | "unavailable" };

/** Um lote das notas já emitidas que ainda não estão no cadastro. cursor null = começar pelas de hospedagem. */
export async function importNotesBatch(cursor: PendingNotesCursor | null, actor: string): Promise<NotesBatchResult> {
  const at = cursor ?? { kind: "lodging" as const, after: null };
  if ((at.kind !== "lodging" && at.kind !== "consumption")
    || (at.after !== null && !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(at.after))) return { state: "invalid" };
  const pending = await pendingIssuedNotes({ kind: at.kind, after: at.after?.toLowerCase() ?? null });
  if (pending.state !== "ready") return pending;
  let linked = 0;
  let skipped = 0;
  for (const note of pending.notes) {
    // Sem perguntar à Stays: a importação das reservas (etapa anterior) já ligou cada reserva ao código dela.
    const result = await attachIssuedNote({ kind: note.kind, documentId: note.id, reference: note.reference, actor, askStays: false });
    if (result.state === "linked") linked += 1;
    else if (result.state === "missing" || result.state === "unavailable") return { state: result.state };
    else skipped += 1;
  }
  return { state: pending.next ? "next" : "done", next: pending.next, linked, skipped, scanned: pending.scanned };
}

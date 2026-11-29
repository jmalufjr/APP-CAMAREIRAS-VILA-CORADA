import type { InvoiceSummary } from "@/gestao/lib/integrations/fiscal/invoice";
import type { InvoiceArchiveEntry } from "@/gestao/lib/integrations/fiscal/invoice-archive";
import { lodgingNoteState, type NfceDocumentSummary, type NoteState } from "@/gestao/lib/integrations/fiscal/notes-contract";
import { dayKey, daysAgoKey, isMonthKey, normalizeText } from "../fiscal-format";

/**
 * Tabela única de "Notas emitidas": junta as notas de hospedagem (NFS-e) e as de consumo (NFC-e) numa lista só,
 * com os mesmos campos. Só funções puras; quem busca os dados é a página.
 */
export type IssuedNoteKind = "nfse" | "nfce";
export const ISSUED_KIND_LABELS: Record<IssuedNoteKind, string> = { nfse: "Hospedagem", nfce: "Consumo" };
export const ISSUED_KIND_CODES: Record<IssuedNoteKind, string> = { nfse: "NFS-e", nfce: "NFC-e" };

export type IssuedNoteRow = {
  key: string;
  kind: IssuedNoteKind;
  /** id de reservation_invoices (NFS-e) ou de nfce_documents (NFC-e). */
  id: string;
  number: string | null;
  series: number | null;
  /** Data e hora do registro mostrado (emissão, cancelamento ou última tentativa). */
  date: string;
  reservationReference: string | null;
  amountCents: number;
  state: NoteState;
  /** Motivo curto da recusa ou do cancelamento, quando houver. */
  detail: string | null;
  /** false para nota antiga da mesma reserva, já substituída por outra. */
  current: boolean;
  accessKey: string | null;
};

/** Notas de hospedagem: uma linha por nota emitida ou cancelada, mais as que estão recusadas ou sem resposta. */
export function lodgingRows(
  entries: readonly InvoiceArchiveEntry[],
  invoices: readonly InvoiceSummary[],
  references: ReadonlyMap<string, string>,
): IssuedNoteRow[] {
  const byId = new Map(invoices.map(invoice => [invoice.id, invoice]));
  const reference = (invoiceId: string) => {
    const externalId = byId.get(invoiceId)?.reservation_external_id;
    return externalId ? references.get(externalId) ?? null : null;
  };
  const archived: IssuedNoteRow[] = entries.map(entry => ({
    key: `nfse:${entry.invoice_id}:${entry.dps_number}`, kind: "nfse", id: entry.invoice_id, number: entry.number, series: null,
    date: entry.created_at, reservationReference: reference(entry.invoice_id), amountCents: Number(entry.amount_cents),
    state: entry.status, detail: null, current: entry.current, accessKey: null,
  }));
  const open: IssuedNoteRow[] = invoices
    .filter(invoice => invoice.status === "rejected" || invoice.status === "submitting" || invoice.status === "unknown")
    .map(invoice => ({
      key: `nfse:${invoice.id}:aberta`, kind: "nfse", id: invoice.id, number: null, series: null, date: invoice.updated_at,
      reservationReference: references.get(invoice.reservation_external_id) ?? null, amountCents: Number(invoice.amount_cents),
      state: lodgingNoteState(invoice.status), detail: null, current: true, accessKey: null,
    }));
  return [...archived, ...open];
}

/** Notas de consumo: uma linha por tentativa de emissão guardada. */
export function consumptionRows(documents: readonly NfceDocumentSummary[]): IssuedNoteRow[] {
  return documents.map(document => ({
    key: `nfce:${document.id}`, kind: "nfce", id: document.id, number: String(document.number), series: document.series,
    date: document.cancelledAt ?? document.issuedAt ?? document.createdAt, reservationReference: document.reservationReference || null,
    amountCents: document.amountCents, state: document.state,
    detail: document.status === "rejected" ? document.rejectionMessage : document.status === "cancelled" ? document.cancellationReason : null,
    current: true, accessKey: document.accessKey,
  }));
}

export type IssuedStateFilter = "" | "emitida" | "cancelada" | "rejeitada" | "processando";
export const ISSUED_STATE_FILTERS: ReadonlyArray<{ key: IssuedStateFilter; label: string; state: NoteState | null }> = [
  { key: "", label: "Todas as situações", state: null },
  { key: "emitida", label: "Emitidas", state: "issued" },
  { key: "cancelada", label: "Canceladas", state: "cancelled" },
  { key: "rejeitada", label: "Recusadas", state: "rejected" },
  { key: "processando", label: "Aguardando resposta", state: "processing" },
];
export type IssuedFilters = { kind: IssuedNoteKind | ""; state: IssuedStateFilter; search: string; from: string | null; to: string | null };

/**
 * Período pedido na URL: "" = últimos 90 dias, "AAAA-MM" = um mês, "tudo" = sem limite.
 * Devolve dias de calendário no horário da pousada (to inclusivo).
 */
export function issuedPeriod(value: string | undefined, now: Date = new Date()): { key: string; from: string | null; to: string | null } {
  if (value === "tudo") return { key: "tudo", from: null, to: null };
  if (isMonthKey(value)) {
    const [year, month] = value.split("-").map(Number);
    const last = new Date(Date.UTC(year, month, 0)).getUTCDate();
    return { key: value, from: `${value}-01`, to: `${value}-${String(last).padStart(2, "0")}` };
  }
  return { key: "", from: daysAgoKey(90, now), to: null };
}

export function parseIssuedFilters(params: { tipo?: string; estado?: string; q?: string }, period: { from: string | null; to: string | null }): IssuedFilters {
  return {
    kind: params.tipo === "nfse" || params.tipo === "nfce" ? params.tipo : "",
    state: ISSUED_STATE_FILTERS.some(item => item.key === params.estado) ? params.estado as IssuedStateFilter : "",
    search: normalizeText(params.q),
    from: period.from,
    to: period.to,
  };
}

export function filterIssuedNotes(rows: readonly IssuedNoteRow[], filters: IssuedFilters): IssuedNoteRow[] {
  const state = ISSUED_STATE_FILTERS.find(item => item.key === filters.state)?.state ?? null;
  const digits = filters.search.replace(/\D/g, "");
  return rows.filter(row => {
    if (filters.kind && row.kind !== filters.kind) return false;
    if (state && row.state !== state) return false;
    const day = dayKey(row.date);
    if (filters.from && day < filters.from) return false;
    if (filters.to && day > filters.to) return false;
    if (!filters.search) return true;
    return normalizeText(row.reservationReference).includes(filters.search)
      || (digits.length > 0 && ((row.number ?? "").includes(digits) || (digits.length >= 4 && (row.accessKey ?? "").includes(digits))));
  }).sort((a, b) => b.date.localeCompare(a.date) || a.key.localeCompare(b.key));
}

export type IssuedTotals = Record<IssuedNoteKind, { issued: number; issuedCents: number; cancelled: number; attention: number }>;

/** Totais por tipo: emitidas válidas (quantidade e valor), canceladas e as que pedem atenção. */
export function issuedTotals(rows: readonly IssuedNoteRow[]): IssuedTotals {
  const totals: IssuedTotals = {
    nfse: { issued: 0, issuedCents: 0, cancelled: 0, attention: 0 },
    nfce: { issued: 0, issuedCents: 0, cancelled: 0, attention: 0 },
  };
  for (const row of rows) {
    const bucket = totals[row.kind];
    if (row.state === "issued") { bucket.issued += 1; bucket.issuedCents += row.amountCents; }
    else if (row.state === "cancelled") bucket.cancelled += 1;
    else if (row.state === "rejected" || row.state === "processing") bucket.attention += 1;
  }
  return totals;
}

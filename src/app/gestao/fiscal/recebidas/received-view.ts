import { gestaoPath } from "@/gestao/lib/base-path";
import type { PeriodCoverage } from "@/gestao/lib/integrations/fiscal/coverage-periods";
import type { DfeDocumentSummary, NfceDocumentSummary } from "@/gestao/lib/integrations/fiscal/notes-contract";
import { consumptionRows, type IssuedNoteRow } from "../emitidas/issued-notes";
import { isMonthKey, monthKey, monthLabel } from "../fiscal-format";

/** Regras puras da seção "Notas recebidas": abas, mês escolhido, filtros, endereços, totais e rótulos. */

export type ReceivedTab = "nfe" | "cte" | "nfse" | "nfce" | "arquivo";
export const RECEIVED_TABS: ReadonlyArray<{ key: ReceivedTab; label: string; hint: string }> = [
  { key: "nfe", label: "Compras (NF-e)", hint: "Notas de produtos comprados pela pousada." },
  { key: "cte", label: "Fretes (CT-e)", hint: "Notas de transporte de mercadorias." },
  { key: "nfse", label: "Serviços (NFS-e)", hint: "Notas de serviços contratados pela pousada." },
  { key: "nfce", label: "Cupons (NFC-e)", hint: "Cupons de compras feitas em lojas e mercados, lançados em Compras." },
  { key: "arquivo", label: "Arquivo histórico", hint: "Documentos importados antes de o sistema buscar as notas direto na SEFAZ." },
];

export function parseReceivedTab(value: string | undefined): ReceivedTab {
  return RECEIVED_TABS.some(tab => tab.key === value) ? value as ReceivedTab : "nfe";
}

/** Mês do filtro: AAAA-MM válido ou null ("todos os meses"). */
export function parseMonth(value: string | undefined): string | null {
  return isMonthKey(value) ? value : null;
}

// ---------------------------------------------------------------------------------------------------------------
// Período da lista: um mês ou todos os meses
// ---------------------------------------------------------------------------------------------------------------

/** Valor de "mes" na URL que pede todos os meses nas abas do dia a dia. */
export const ALL_MONTHS = "todos";

export type ReceivedPeriod = { mode: "month"; month: string } | { mode: "all" };

/**
 * Período pedido na URL. Nas abas do dia a dia (compras, fretes, serviços e cupons) a página abre no mês atual e
 * "mes=todos" mostra tudo; no arquivo histórico, que só tem passado, sem mês escolhido vale todos os meses
 * (é assim que os endereços antigos chegam aqui). Mês depois do atual não existe: vira o atual.
 */
export function parseReceivedPeriod(tab: ReceivedTab, value: string | undefined, now: Date = new Date()): ReceivedPeriod {
  const month = parseMonth(value);
  const current = monthKey(now);
  if (tab === "arquivo") return month ? { mode: "month", month } : { mode: "all" };
  if (value === ALL_MONTHS) return { mode: "all" };
  return { mode: "month", month: month && month <= current ? month : current };
}

/** Mês vizinho: shiftMonth("2026-01", -1) → "2025-12". */
export function shiftMonth(month: string, delta: number): string {
  const [year, index] = month.split("-").map(Number);
  const date = new Date(Date.UTC(year, index - 1 + delta, 1));
  return `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, "0")}`;
}

export type MonthStepperView = {
  /** O que o seletor mostra no meio: o mês por extenso ou "Todos os meses". */
  label: string;
  /** Mês da seta para trás; null quando não há mês anterior possível. */
  previous: string | null;
  /** Mês da seta para frente; null no mês atual (não há notas do futuro). */
  next: string | null;
  /** true quando a lista mostra todos os meses. */
  all: boolean;
  /** Mês atual, para o atalho de volta. */
  current: string;
};

/** O seletor de mês com setas. Em "todos os meses", a seta para trás leva ao mês atual. */
export function monthStepper(period: ReceivedPeriod, now: Date = new Date()): MonthStepperView {
  const current = monthKey(now);
  if (period.mode === "all") return { label: "Todos os meses", previous: current, next: null, all: true, current };
  const previous = shiftMonth(period.month, -1);
  return {
    label: monthLabel(period.month), previous: isMonthKey(previous) ? previous : null,
    next: period.month < current ? shiftMonth(period.month, 1) : null, all: false, current,
  };
}

// ---------------------------------------------------------------------------------------------------------------
// Filtro de situação (os chips "Completa", "Só resumo" e "Cancelada")
// ---------------------------------------------------------------------------------------------------------------

export type ReceivedFilter = "todas" | "completa" | "resumo" | "cancelada";
export const RECEIVED_FILTERS: ReadonlyArray<{ key: ReceivedFilter; label: string }> = [
  { key: "todas", label: "Todas" },
  { key: "completa", label: "Completa" },
  { key: "resumo", label: "Só resumo" },
  { key: "cancelada", label: "Cancelada" },
];

export function parseReceivedFilter(value: string | undefined): ReceivedFilter {
  return RECEIVED_FILTERS.some(filter => filter.key === value) ? value as ReceivedFilter : "todas";
}

type DfeState = Pick<DfeDocumentSummary, "situation" | "kind">;

/**
 * Uma nota válida é "completa" ou "só resumo"; a cancelada fica só em "Cancelada", tenha ou não o arquivo completo.
 * É a mesma regra que a busca em todos os meses pede ao banco (dfeFilterQuery).
 */
export function dfeMatchesFilter(document: DfeState, filter: ReceivedFilter): boolean {
  if (filter === "todas") return true;
  if (filter === "cancelada") return document.situation === "cancelled";
  return document.situation === "authorized" && document.kind === (filter === "completa" ? "full" : "summary");
}

export function dfeFilterCounts(documents: readonly DfeState[]): Record<ReceivedFilter, number> {
  const amount = (filter: ReceivedFilter) => documents.filter(document => dfeMatchesFilter(document, filter)).length;
  return { todas: documents.length, completa: amount("completa"), resumo: amount("resumo"), cancelada: amount("cancelada") };
}

/** O mesmo filtro, na forma que a leitura das notas (listDfeDocuments) entende. */
export function dfeFilterQuery(filter: ReceivedFilter): { kind?: "full" | "summary"; situation?: "authorized" | "cancelled" } {
  if (filter === "completa") return { kind: "full", situation: "authorized" };
  if (filter === "resumo") return { kind: "summary", situation: "authorized" };
  if (filter === "cancelada") return { situation: "cancelled" };
  return {};
}

export type StatusView = { label: string; tone: "ok" | "warn" | "bad" | "neutral"; description?: string };

export const SUMMARY_EXPLANATION = "A SEFAZ só liberou os dados principais desta nota até agora. A nota completa chega depois, sozinha.";

/** Selo único da linha: Cancelada (ou Negada), Completa ou Só resumo. */
export function dfeStatus(document: DfeState): StatusView {
  if (document.situation === "cancelled") return { label: "Cancelada", tone: "bad", description: "Nota cancelada por quem emitiu. Não entra no valor do mês." };
  if (document.situation === "denied") return { label: "Negada", tone: "bad", description: "Nota negada pela SEFAZ. Não entra no valor do mês." };
  if (document.kind === "full") return { label: "Completa", tone: "ok" };
  if (document.kind === "summary") return { label: "Só resumo", tone: "warn", description: SUMMARY_EXPLANATION };
  return { label: "Não foi possível ler", tone: "neutral" };
}

// ---------------------------------------------------------------------------------------------------------------
// Endereços
// ---------------------------------------------------------------------------------------------------------------

export type ReceivedLink = {
  tab: ReceivedTab;
  /** AAAA-MM, "todos" ou vazio (o padrão da aba). */
  mes?: string | null;
  q?: string | null;
  situacao?: ReceivedFilter | null;
  pagina?: number | null;
  /** Só do arquivo histórico. */
  modelo?: string | null;
  papel?: string | null;
  meses?: string | null;
};

/** Endereço da lista com os filtros dados. O que é padrão não vai para a URL. */
export function receivedHref(link: ReceivedLink): string {
  const entries: Array<[string, string | null | undefined]> = [
    ["aba", link.tab], ["mes", link.mes], ["q", link.q?.trim()],
    ["situacao", link.situacao && link.situacao !== "todas" ? link.situacao : null],
    ["modelo", link.modelo], ["papel", link.papel], ["meses", link.meses],
    ["pagina", link.pagina && link.pagina > 1 ? String(link.pagina) : null],
  ];
  const query = new URLSearchParams(entries.filter((entry): entry is [string, string] => !!entry[1]));
  return gestaoPath(`/fiscal/recebidas?${query}`);
}

/**
 * Valor de "mes" que mantém o período ao trocar de aba ou de filtro: vazio no padrão da aba (mês atual, ou todos
 * os meses no arquivo), para a URL ficar curta.
 */
export function periodParam(tab: ReceivedTab, period: ReceivedPeriod, now: Date = new Date()): string | null {
  if (period.mode === "all") return tab === "arquivo" ? null : ALL_MONTHS;
  return tab !== "arquivo" && period.month === monthKey(now) ? null : period.month;
}

/** "em novembro de 2026" ou "em todos os meses", para as frases da lista. */
export function periodPhrase(period: ReceivedPeriod): string {
  return period.mode === "all" ? "em todos os meses" : `em ${monthLabel(period.month)}`;
}

// ---------------------------------------------------------------------------------------------------------------
// Totais e rótulos
// ---------------------------------------------------------------------------------------------------------------

export type ReceivedTotals = {
  /** Notas válidas (não canceladas nem negadas). */
  count: number;
  amountCents: number;
  cancelled: number;
  /** Notas de que a SEFAZ só liberou o resumo até agora. */
  summaries: number;
};

/** Totais de um conjunto de NF-e ou CT-e: valor só das válidas; canceladas e negadas ficam à parte. */
export function dfeTotals(documents: readonly Pick<DfeDocumentSummary, "situation" | "amountCents" | "kind">[]): ReceivedTotals {
  return documents.reduce<ReceivedTotals>((totals, document) => {
    const invalid = document.situation === "cancelled" || document.situation === "denied";
    return {
      count: totals.count + Number(!invalid),
      amountCents: totals.amountCents + (invalid ? 0 : document.amountCents ?? 0),
      cancelled: totals.cancelled + Number(invalid),
      summaries: totals.summaries + Number(document.kind === "summary"),
    };
  }, { count: 0, amountCents: 0, cancelled: 0, summaries: 0 });
}

// ---------------------------------------------------------------------------------------------------------------
// Notas de consumo (NFC-e) emitidas pela pousada, mostradas também na aba "Cupons (NFC-e)"
// ---------------------------------------------------------------------------------------------------------------

/** Uma NFC-e emitida pela pousada, no que a aba de cupons mostra. "state" é a situação real na SEFAZ. */
export type IssuedConsumptionNote = Pick<IssuedNoteRow,
  "id" | "number" | "series" | "date" | "reservationReference" | "amountCents" | "state" | "detail" | "consumerIdentified">;

/**
 * As notas de consumo que entram na aba de cupons: só as de produção (nota de teste nunca entra) e só as que
 * chegaram a ser emitidas, inclusive as canceladas depois. Recusadas e sem resposta ficam em Notas emitidas.
 */
export function issuedConsumptionNotes(documents: readonly NfceDocumentSummary[]): IssuedConsumptionNote[] {
  return consumptionRows(documents)
    .filter(row => !row.test && (row.state === "issued" || row.state === "cancelled"))
    .sort((a, b) => b.date.localeCompare(a.date) || a.id.localeCompare(b.id))
    .map(row => ({
      id: row.id, number: row.number, series: row.series, date: row.date, reservationReference: row.reservationReference,
      amountCents: row.amountCents, state: row.state, detail: row.detail, consumerIdentified: row.consumerIdentified,
    }));
}

/** Quantas notas valem (emitidas) e quanto somam; as canceladas ficam fora do valor. */
export function issuedConsumptionTotals(notes: readonly Pick<IssuedConsumptionNote, "state" | "amountCents">[]): { count: number; amountCents: number; cancelled: number } {
  const issued = notes.filter(note => note.state === "issued");
  return { count: issued.length, amountCents: issued.reduce((sum, note) => sum + note.amountCents, 0), cancelled: notes.length - issued.length };
}

export const ARCHIVE_MODEL_LABELS: Record<string, string> = { NFE: "Compra (NF-e)", CTE: "Frete (CT-e)" };
export const ARCHIVE_ROLE_LABELS: Record<string, string> = { issuer: "Emitida pela pousada", recipient: "Recebida", other: "Outro vínculo" };
export const COVERAGE_LABELS: Record<PeriodCoverage["status"], { label: string; tone: "ok" | "warn" | "bad" | "neutral" }> = {
  month_end: { label: "Mês completo", tone: "ok" },
  partial: { label: "Importado em parte", tone: "warn" },
  mismatch: { label: "Importação incompleta", tone: "bad" },
  not_collected: { label: "Sem importação", tone: "neutral" },
};

import { batchTotals, otaChannels, type OtaBatch, type OtaChannel } from "./ota-batches";
import { batchDisplayTitle, batchDueState } from "./ota-batch-policy";

/**
 * Lotes: abas por OTA e filtros da tela. Tudo sobre a lista já carregada da situação escolhida (a receber,
 * recebidos, excluídos), sem nova consulta ao banco.
 */

export type BatchTab = "all" | OtaChannel;
export type DueFilter = "all" | "overdue" | "next30" | "noDate" | "commission";
export type BatchSort = "due-asc" | "due-desc" | "net-desc" | "updated";
export type BatchFilters = { tab: BatchTab; query: string; due: DueFilter; from: string; to: string; sort: BatchSort };
export const DEFAULT_FILTERS: BatchFilters = { tab: "all", query: "", due: "all", from: "", to: "", sort: "due-asc" };

export const BATCH_TABS: { key: BatchTab; label: string }[] = [
  { key: "all", label: "Todas" }, ...(Object.keys(otaChannels) as OtaChannel[]).map(key => ({ key, label: otaChannels[key] })),
];
export const DUE_FILTERS: { key: DueFilter; label: string }[] = [
  { key: "all", label: "Qualquer vencimento" }, { key: "overdue", label: "Atrasados" }, { key: "next30", label: "Vencem em 30 dias" },
  { key: "noDate", label: "Sem vencimento" }, { key: "commission", label: "Comissão a conferir" },
];
export const BATCH_SORTS: { key: BatchSort; label: string }[] = [
  { key: "due-asc", label: "Vencimento mais próximo" }, { key: "due-desc", label: "Vencimento mais distante" },
  { key: "net-desc", label: "Maior valor líquido" }, { key: "updated", label: "Atualizados por último" },
];

const fold = (value: string) => value.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().trim();
const addDays = (day: string, days: number) => new Date(Date.parse(`${day}T12:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10);

export const commissionPending = (batch: OtaBatch) => batch.items.some(item => item.commission_confirmed === false);

/** Valor da conta: o líquido. Na Expedia ele vem pronto da Stays, então vale mesmo com a comissão a conferir. */
export function batchNetKnown(batch: OtaBatch): boolean {
  return !commissionPending(batch) || batch.channel === "expedia";
}

export function batchMatches(batch: OtaBatch, filters: BatchFilters, today: string): boolean {
  if (filters.tab !== "all" && batch.channel !== filters.tab) return false;
  const query = fold(filters.query);
  if (query) {
    const haystack = fold([batchDisplayTitle(batch.title, batch.automation_key), otaChannels[batch.channel],
      batch.receipt?.receipt_code ?? "", ...batch.items.flatMap(item => [item.reference, item.listing])].join(" "));
    if (!query.split(/\s+/).every(word => haystack.includes(word))) return false;
  }
  const due = batch.expected_date;
  if (filters.due === "overdue" && batchDueState(batch.status, due, today) !== "overdue") return false;
  if (filters.due === "next30" && (!due || due < today || due > addDays(today, 30))) return false;
  if (filters.due === "noDate" && due) return false;
  if (filters.due === "commission" && !commissionPending(batch)) return false;
  if (filters.from && (!due || due < filters.from)) return false;
  if (filters.to && (!due || due > filters.to)) return false;
  return true;
}

export function sortBatches(batches: readonly OtaBatch[], sort: BatchSort): OtaBatch[] {
  const net = (batch: OtaBatch) => batchTotals(batch.items).transfer;
  const dueKey = (batch: OtaBatch, missing: string) => batch.expected_date ?? missing;
  const copy = [...batches];
  if (sort === "due-asc") copy.sort((a, b) => dueKey(a, "9999-12-31").localeCompare(dueKey(b, "9999-12-31")) || a.id.localeCompare(b.id));
  else if (sort === "due-desc") copy.sort((a, b) => dueKey(b, "0000-01-01").localeCompare(dueKey(a, "0000-01-01")) || a.id.localeCompare(b.id));
  else if (sort === "net-desc") copy.sort((a, b) => net(b) - net(a) || a.id.localeCompare(b.id));
  return copy;
}

/** netCents: o repasse que cai na conta (líquido + ISS da Expedia). */
export type BatchSummary = { count: number; netCents: number; overdue: number; overdueCents: number; commissionPending: number };
export function summarizeBatches(batches: readonly OtaBatch[], today: string): BatchSummary {
  const summary: BatchSummary = { count: 0, netCents: 0, overdue: 0, overdueCents: 0, commissionPending: 0 };
  for (const batch of batches) {
    const net = batchNetKnown(batch) ? batchTotals(batch.items).transfer : 0;
    summary.count += 1;
    summary.netCents += net;
    if (batchDueState(batch.status, batch.expected_date, today) === "overdue") { summary.overdue += 1; summary.overdueCents += net; }
    if (commissionPending(batch)) summary.commissionPending += 1;
  }
  return summary;
}

/** Quantos lotes cada aba teria com os demais filtros aplicados. */
export function tabCounts(batches: readonly OtaBatch[], filters: BatchFilters, today: string): Record<BatchTab, number> {
  const counts = Object.fromEntries(BATCH_TABS.map(tab => [tab.key, 0])) as Record<BatchTab, number>;
  for (const batch of batches) {
    if (!batchMatches(batch, { ...filters, tab: "all" }, today)) continue;
    counts.all += 1;
    counts[batch.channel] += 1;
  }
  return counts;
}

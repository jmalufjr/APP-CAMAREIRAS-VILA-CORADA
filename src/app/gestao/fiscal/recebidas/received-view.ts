import type { PeriodCoverage } from "@/gestao/lib/integrations/fiscal/coverage-periods";
import type { DfeDocumentSummary } from "@/gestao/lib/integrations/fiscal/notes-contract";
import { isMonthKey } from "../fiscal-format";

/** Regras puras da seção "Notas recebidas": abas, mês escolhido, totais e rótulos. */

export type ReceivedTab = "nfe" | "cte" | "nfse" | "arquivo";
export const RECEIVED_TABS: ReadonlyArray<{ key: ReceivedTab; label: string; hint: string }> = [
  { key: "nfe", label: "Compras (NF-e)", hint: "Notas de produtos comprados pela pousada" },
  { key: "cte", label: "Fretes (CT-e)", hint: "Notas de transporte de mercadorias" },
  { key: "nfse", label: "Serviços (NFS-e)", hint: "Notas de serviços contratados pela pousada" },
  { key: "arquivo", label: "Arquivo histórico", hint: "Documentos importados antes da busca direta na SEFAZ" },
];

export function parseReceivedTab(value: string | undefined): ReceivedTab {
  return RECEIVED_TABS.some(tab => tab.key === value) ? value as ReceivedTab : "nfe";
}

/** Mês do filtro: AAAA-MM válido ou null ("todos os meses"). */
export function parseMonth(value: string | undefined): string | null {
  return isMonthKey(value) ? value : null;
}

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

export const ARCHIVE_MODEL_LABELS: Record<string, string> = { NFE: "Compra (NF-e)", CTE: "Frete (CT-e)" };
export const ARCHIVE_ROLE_LABELS: Record<string, string> = { issuer: "Emitida pela pousada", recipient: "Recebida", other: "Outro vínculo" };
export const COVERAGE_LABELS: Record<PeriodCoverage["status"], { label: string; tone: "ok" | "warn" | "bad" | "neutral" }> = {
  month_end: { label: "Mês completo", tone: "ok" },
  partial: { label: "Importado em parte", tone: "warn" },
  mismatch: { label: "Importação incompleta", tone: "bad" },
  not_collected: { label: "Sem importação", tone: "neutral" },
};

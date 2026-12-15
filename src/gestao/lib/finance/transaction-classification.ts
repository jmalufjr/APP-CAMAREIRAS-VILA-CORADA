/**
 * Regras puras da tela de Transações: de que tipo é cada entrada do sistema, quebra por categoria e percentual resolvido.
 * Sem banco de dados e sem tela.
 */
import { otaChannels, type OtaChannel } from "./ota-batches";

export type ReceiptKind = `ota_${OtaChannel}` | "lodging_direct" | "consumption" | "unassigned";
export const RECEIPT_KIND_LABELS: Record<ReceiptKind, string> = {
  lodging_direct: "Hospedagem direta",
  ota_booking: "Repasse Booking", ota_airbnb: "Repasse Airbnb", ota_decolar: "Repasse Decolar", ota_expedia: "Repasse Expedia",
  consumption: "Consumo",
  unassigned: "Ainda sem reserva",
};
/** Ordem em que os tipos aparecem na quebra quando os valores empatam. */
export const RECEIPT_KIND_ORDER: readonly ReceiptKind[] = ["lodging_direct", "ota_booking", "ota_airbnb", "ota_decolar", "ota_expedia", "consumption", "unassigned"];

export type ReceiptPart = { kind: string; cents: number };
/**
 * Tipo da entrada: repasse de OTA quando ela é o recebimento de um lote; senão, pela maior parte do que foi distribuído
 * (consumo × hospedagem e extras; empate conta como hospedagem); sem nada distribuído, "Ainda sem reserva".
 */
export function receiptKind(input: { batchChannel?: string | null; parts: readonly ReceiptPart[] }): ReceiptKind {
  if (input.batchChannel && Object.hasOwn(otaChannels, input.batchChannel)) return `ota_${input.batchChannel as OtaChannel}`;
  let consumption = 0, lodging = 0;
  for (const part of input.parts) {
    if (part.cents <= 0) continue;
    if (part.kind === "consumption") consumption += part.cents; else lodging += part.cents;
  }
  if (consumption === 0 && lodging === 0) return "unassigned";
  return consumption > lodging ? "consumption" : "lodging_direct";
}

export type MoneyLine = { count: number; cents: number };
export type BreakdownLine = MoneyLine & {
  key: string; label: string;
  /** "system" = entradas do sistema; "statement" = movimentos do extrato com categoria. */
  source: "system" | "statement";
  /** Parte do total, de 0 a 100, com uma casa decimal. */
  percent: number;
};
/** Junta por chave, calcula a parte de cada linha no total (em valor absoluto) e ordena da maior para a menor. */
export function buildBreakdown(items: readonly { key: string; label: string; source: "system" | "statement"; cents: number }[]): BreakdownLine[] {
  const lines = new Map<string, BreakdownLine>();
  for (const item of items) {
    const id = `${item.source}:${item.key}`;
    const line = lines.get(id) ?? { key: item.key, label: item.label, source: item.source, count: 0, cents: 0, percent: 0 };
    line.count += 1; line.cents += item.cents;
    lines.set(id, line);
  }
  const total = [...lines.values()].reduce((sum, line) => sum + Math.abs(line.cents), 0);
  return [...lines.values()]
    .map(line => ({ ...line, percent: total > 0 ? Math.round((Math.abs(line.cents) * 1000) / total) / 10 : 0 }))
    .sort((a, b) => Math.abs(b.cents) - Math.abs(a.cents) || a.label.localeCompare(b.label, "pt-BR"));
}

export type ResolvedShare = {
  resolvedCount: number; totalCount: number; resolvedCents: number; totalCents: number;
  /** 0 a 100, inteiro arredondado para baixo (só mostra 100 quando está tudo resolvido). null = nada no período. */
  percentByCount: number | null; percentByCents: number | null;
};
export function resolvedShare(resolved: MoneyLine, total: MoneyLine): ResolvedShare {
  const percent = (part: number, whole: number) => whole > 0 ? Math.min(100, Math.floor((part * 100) / whole)) : null;
  return { resolvedCount: resolved.count, totalCount: total.count, resolvedCents: resolved.cents, totalCents: total.cents,
    percentByCount: percent(resolved.count, total.count), percentByCents: percent(resolved.cents, total.cents) };
}

/** "AAAA-MM" -> primeiro e último dia do mês. null se o mês for inválido. */
export function monthDateRange(month: string): { from: string; to: string } | null {
  const match = /^(\d{4})-(0[1-9]|1[0-2])$/.exec(month);
  if (!match) return null;
  const last = new Date(Date.UTC(Number(match[1]), Number(match[2]), 0)).getUTCDate();
  return { from: `${month}-01`, to: `${month}-${String(last).padStart(2, "0")}` };
}
/** Data AAAA-MM-DD que existe no calendário. */
export function isCalendarDate(value: unknown): value is string {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const time = Date.parse(`${value}T12:00:00Z`);
  return Number.isFinite(time) && new Date(time).toISOString().slice(0, 10) === value;
}
/** Os últimos `count` meses, do mais recente para o mais antigo, a partir de uma data AAAA-MM-DD. */
export function recentMonths(today: string, count: number): string[] {
  const match = /^(\d{4})-(\d{2})/.exec(today);
  if (!match) return [];
  const months: string[] = [];
  for (let index = 0; index < count; index += 1) {
    const date = new Date(Date.UTC(Number(match[1]), Number(match[2]) - 1 - index, 1));
    months.push(`${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, "0")}`);
  }
  return months;
}

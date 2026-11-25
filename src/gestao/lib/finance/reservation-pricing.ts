import type { StaysReservationCore } from "@/gestao/lib/integrations/stays/stays-contract";

export type PriceItem = { id: string; kind: "lodging" | "extra"; description: string; amountCents: number; competenceDate: string; source: "stays" | "manual" };
export type PriceBook = { items: PriceItem[]; totalCents: number; revision: number; sourceKey: string; sourceTotalCents: number };
export type PricingInput = { items: PriceItem[]; expectedRevision: number; sourceKey: string; requestId: string; reason: string };
type Source = Pick<StaysReservationCore, "grossCents" | "hostingCents" | "extrasCents" | "extrasBreakdown" | "currency" | "checkOutDate">;
export const pricingSourceKey = (r: Source) => JSON.stringify([r.grossCents, r.hostingCents, r.extrasCents, r.currency]);
export const pricingTotal = (items: readonly PriceItem[]) => items.reduce((sum, item) => sum + item.amountCents, 0);

/** A Stays total is partitioned, never duplicated between OTA and direct cash. */
export function priceBookSplit(book: PriceBook) {
  const lodgingCents = pricingTotal(book.items.filter(item => item.kind === "lodging"));
  const extrasCents = pricingTotal(book.items.filter(item => item.kind === "extra"));
  const undifferentiated = book.items.some(item => item.id === "stays-total" && item.source === "stays");
  return { lodgingCents, extrasCents, undifferentiated,
    otaEligible: !undifferentiated && lodgingCents > 0 && extrasCents >= 0
      && Number.isSafeInteger(lodgingCents) && Number.isSafeInteger(extrasCents) && lodgingCents + extrasCents === book.totalCents };
}

/** Itemization is a partition of the source total, never added to that total. */
export function sourcePriceBook(r: Source): PriceBook {
  const items: PriceItem[] = [];
  const add = (id: string, kind: PriceItem["kind"], description: string, amountCents: number) => items.push({ id, kind, description, amountCents, competenceDate: r.checkOutDate, source: "stays" });
  if (r.hostingCents !== null && r.extrasCents !== null && r.hostingCents + r.extrasCents === r.grossCents) {
    add("stays-lodging", "lodging", "Hospedagem", r.hostingCents);
    const breakdown = r.extrasBreakdown;
    if (breakdown?.state === "available" && breakdown.items.every(i => i.amountCents !== null) && breakdown.items.reduce((sum, i) => sum + i.amountCents!, 0) === r.extrasCents) {
      breakdown.items.forEach((item, index) => add(`stays-extra-${index}`, "extra", item.name.slice(0, 200), item.amountCents!));
    } else if (r.extrasCents !== 0) add("stays-extras", "extra", "Extras e descontos · subtotal Stays (sem detalhamento completo)", r.extrasCents);
  } else add("stays-total", "lodging", "Hospedagem e extras · total Stays (composição indisponível)", r.grossCents);
  return { items, totalCents: r.grossCents, revision: 0, sourceKey: pricingSourceKey(r), sourceTotalCents: r.grossCents };
}
export function parsePricingInput(value: unknown): PricingInput | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const r = value as Record<string, unknown>;
  if (!Number.isSafeInteger(r.expectedRevision) || Number(r.expectedRevision) < 0 || typeof r.sourceKey !== "string" || r.sourceKey.length > 300
    || typeof r.requestId !== "string" || !/^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(r.requestId)
    || typeof r.reason !== "string" || r.reason.trim().length < 3 || r.reason.trim().length > 300 || !Array.isArray(r.items) || r.items.length > 100) return null;
  const items: PriceItem[] = [], ids = new Set<string>();
  for (const raw of r.items) {
    if (!raw || typeof raw !== "object" || typeof raw.id !== "string" || !/^[a-zA-Z0-9_-]{1,80}$/.test(raw.id) || ids.has(raw.id)
      || !["lodging", "extra"].includes(raw.kind) || !["stays", "manual"].includes(raw.source)
      || typeof raw.description !== "string" || !raw.description.trim() || raw.description.trim().length > 200
      || !Number.isSafeInteger(raw.amountCents) || (raw.kind === "lodging" && raw.amountCents < 0)
      || typeof raw.competenceDate !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(raw.competenceDate)) return null;
    const date = new Date(`${raw.competenceDate}T12:00:00Z`);
    if (!Number.isFinite(date.getTime()) || date.toISOString().slice(0, 10) !== raw.competenceDate) return null;
    ids.add(raw.id); items.push({ id: raw.id, kind: raw.kind, source: raw.source, description: raw.description.trim(), amountCents: raw.amountCents, competenceDate: raw.competenceDate });
  }
  const total = pricingTotal(items);
  if (!Number.isSafeInteger(total) || total < 0 || !Number.isSafeInteger(items.reduce((s, i) => s + Math.abs(i.amountCents), 0))) return null;
  return { items, expectedRevision: Number(r.expectedRevision), sourceKey: r.sourceKey, requestId: r.requestId, reason: r.reason.trim() };
}
export function pricingError(code: string) {
  if (/BATCH_LOCKED/.test(code)) return "Esta reserva está em um lote. Retire-a do lote antes de alterar os valores; se já recebido, desfaça a baixa primeiro.";
  if (/CHARGE_BELOW_DISTRIBUTED/.test(code)) return "O novo total fica abaixo do dinheiro já distribuído. Revise as distribuições em Contas a receber antes de reduzir ou excluir.";
  if (/PRICING_CONFLICT|IDEMPOTENCY_CONFLICT/.test(code)) return "Os valores mudaram. Feche o formulário, atualize a página e tente novamente.";
  if (/PRICING_SOURCE_CHANGED/.test(code)) return "A composição da Stays mudou. Atualize a página e confira os valores antes de salvar novamente.";
  return "Não foi possível salvar os valores. Atualize a página e tente novamente; nenhuma alteração foi enviada à Stays.";
}

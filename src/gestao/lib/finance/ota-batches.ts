import { isUuid } from "./receipt-distributions";

export const otaChannels = { booking: "Booking", airbnb: "Airbnb", decolar: "Decolar", expedia: "Expedia" } as const;
export type OtaChannel = keyof typeof otaChannels;
/** Tela de Lotes já com este lote aberto, em qualquer situação (a receber, recebido ou excluído). */
export const batchHref = (batchId: string) => `/lotes?lote=${encodeURIComponent(batchId)}`;
export type BatchLine = { charge_id: string; reference: string; listing: string; source_cents: number; gross_cents: number; commission_cents: number; net_cents: number; iss_cents?: number; commission_confirmed?: boolean };
export type OtaBatch = { id: string; title: string; channel: OtaChannel; automation_key?: string | null; expected_date: string | null; status: "open" | "received" | "cancelled"; version: number; receipt_id: string | null; receipt_created: boolean; receipt: { receipt_code: string; effective_date: string; amount_cents: number; distributed_cents: number } | null; items: BatchLine[]; history: { action: string; reason: string; created_at: string }[] };
export type BatchInput = {
  id: string | null; requestId: string; expectedVersion: number; action: "save" | "receive" | "reverse" | "cancel";
  reason: string; title: string; channel: OtaChannel; expectedDate: string | null;
  items: { reference: string; commissionCents: number; sourceCents: number; commissionConfirmed: boolean; issCents?: number }[];
  receiptId: string | null; effectiveDate: string; account: string;
};
const date = (v: unknown) => typeof v === "string" && /^\d{4}-\d{2}-\d{2}$/.test(v)
  && Number.isFinite(Date.parse(v + "T12:00:00Z")) && new Date(v + "T12:00:00Z").toISOString().slice(0, 10) === v;
/**
 * Valores de uma hospedagem no lote. Booking, Airbnb e Decolar: a Stays traz o bruto e a comissão sai dele.
 * Expedia: a Stays traz o líquido; a comissão recompõe o bruto, e o ISS (só Expedia) soma ao líquido no repasse.
 * repasse = o que cai na conta = líquido + ISS.
 */
export function batchAmounts(sourceCents: number, commissionCents: number, channel: OtaChannel, issCents = 0) {
  const grossCents = channel === "expedia" ? sourceCents + commissionCents : sourceCents;
  const netCents = grossCents - commissionCents;
  const transferCents = netCents + issCents;
  if (![sourceCents, commissionCents, grossCents, netCents, issCents, transferCents].every(Number.isSafeInteger) || sourceCents <= 0 || commissionCents < 0 || netCents <= 0
    || issCents < 0 || (issCents > 0 && channel !== "expedia")) throw new Error("INVALID_BATCH_AMOUNT");
  return { grossCents, netCents, transferCents };
}
export function batchTotals(items: readonly (Pick<BatchLine, "gross_cents" | "commission_cents" | "net_cents"> & { iss_cents?: number })[]) {
  return items.reduce((sum, item) => {
    const iss = item.iss_cents ?? 0;
    return { gross: sum.gross + item.gross_cents, commission: sum.commission + item.commission_cents, net: sum.net + item.net_cents,
      iss: sum.iss + iss, transfer: sum.transfer + item.net_cents + iss };
  }, { gross: 0, commission: 0, net: 0, iss: 0, transfer: 0 });
}
export function parseBatchInput(value: unknown): BatchInput | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const row = value as Record<string, unknown>;
  if (!isUuid(row.requestId) || (row.id !== null && !isUuid(row.id)) || !Number.isSafeInteger(row.expectedVersion) || Number(row.expectedVersion) < 0
    || !["save", "receive", "reverse", "cancel"].includes(String(row.action)) || (row.action !== "save" && !row.id)
    || typeof row.reason !== "string" || row.reason.trim().length < 3 || row.reason.trim().length > 300) return null;
  const items: BatchInput["items"] = [];
  if (row.action === "save") {
    if (typeof row.title !== "string" || row.title.trim().length < 2 || row.title.trim().length > 120 || !Object.hasOwn(otaChannels, String(row.channel))
      || (row.expectedDate !== null && !date(row.expectedDate)) || !Array.isArray(row.items) || row.items.length > 50) return null;
    for (const item of row.items) {
      if (!item || typeof item.reference !== "string" || !/^[\w-]{1,120}$/.test(item.reference)
        || !Number.isSafeInteger(item.sourceCents) || item.sourceCents <= 0
        || !Number.isSafeInteger(item.commissionCents) || item.commissionCents < 0
        || (item.commissionConfirmed !== undefined && typeof item.commissionConfirmed !== "boolean")
        || (item.issCents !== undefined && (!Number.isSafeInteger(item.issCents) || item.issCents < 0 || (item.issCents > 0 && row.channel !== "expedia")))
        || items.some(i => i.reference === item.reference)) return null;
      items.push({ reference: item.reference, commissionCents: item.commissionCents, sourceCents: item.sourceCents,
        commissionConfirmed: item.commissionConfirmed === true, ...(item.issCents === undefined ? {} : { issCents: item.issCents }) });
    }
  }
  if (row.action === "receive" && (row.receiptId !== null || !date(row.effectiveDate)
    || typeof row.account !== "string" || row.account.trim().length < 2 || row.account.trim().length > 120)) return null;
  return { id: row.id as string | null, requestId: row.requestId, expectedVersion: Number(row.expectedVersion), action: row.action as BatchInput["action"], reason: row.reason.trim(),
    title: typeof row.title === "string" ? row.title.trim() : "", channel: row.channel as OtaChannel, expectedDate: row.expectedDate as string | null,
    items, receiptId: (row.receiptId as string) || null, effectiveDate: String(row.effectiveDate ?? ""), account: typeof row.account === "string" ? row.account.trim() : "" };
}
export function batchError(code: string) {
  if (/BATCH_CONFLICT|IDEMPOTENCY_CONFLICT/.test(code)) return "O lote mudou. Atualize a página antes de tentar novamente.";
  if (/CHARGE_IN_BATCH|BATCH_LOCKED/.test(code)) return "Esta reserva ou entrada pertence a um lote. Faça a alteração pela página Lotes; desfaça a baixa antes de editar.";
  if (/BATCH_CHARGE_CHANGED/.test(code)) return "O valor da reserva mudou na Stays. Edite e salve o lote para revisar os valores antes da baixa.";
  if (/BATCH_CHARGE_UNAVAILABLE/.test(code)) return "Reserva indisponível, de outro canal ou com dinheiro já distribuído. Revise a reserva antes de incluí-la inteira no lote.";
  if (/BATCH_COMMISSION_PENDING/.test(code)) return "Há comissão a conferir neste lote. Informe ou confirme a comissão de cada reserva antes de registrar o recebimento.";
  if (/CHARGE_COMPOSITION_UNAVAILABLE/.test(code)) return "A Stays não separou hospedagem e extras. Confira a composição da reserva antes de criar o lote.";
  if (/BATCH_RECEIPT_MISMATCH/.test(code)) return "A entrada deve estar ativa, sem distribuições, em transferência bancária e ter exatamente o valor do repasse do lote (líquido + ISS). Confira valor e conta.";
  if (/BATCH_REOPEN_RECEIPT/.test(code)) return "Reabra a conferência da entrada em Contas a receber antes de desfazer a baixa do lote.";
  if (/BATCH_EMPTY|INVALID_BATCH_AMOUNT/.test(code)) return "Inclua reservas e confira as comissões. O líquido de cada reserva deve ser positivo, e ISS só existe na Expedia.";
  if (/BATCH_NOT_OPEN/.test(code)) return "Este lote não está aberto. Desfaça a baixa para editar ou excluir.";
  return "Não foi possível concluir a operação. Atualize os dados e tente novamente; nenhuma baixa parcial será mantida.";
}

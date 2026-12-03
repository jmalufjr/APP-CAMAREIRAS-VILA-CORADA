import { createHash } from "node:crypto";
import type { StaysPayment, StaysPaymentProvider, StaysReservationCore } from "@/gestao/lib/integrations/stays/stays-contract";
import { allocateReservationReceipt } from "./reservation-receipt-allocation";
import { priceBookSplit, pricingSourceKey, sourcePriceBook, type PriceBook } from "./reservation-pricing";
import { staysCollectionMode, type StayCharge } from "./receipt-distributions";

/**
 * Regras da sincronização diária dos pagamentos da Stays com o financeiro (decisões do dono, 03/12/2026).
 * Só cálculo: nada aqui lê rede ou banco. Quem grava é stays-payment-sync.server.ts.
 *
 * - Tudo entra na conta "Conta Principal" (Banco do Brasil).
 * - Lote OTA aberto recebe baixa quando todos os itens têm repasse concluído na Stays e o líquido bate (seção 0 da
 *   simulação); a data é a do repasse (a última, quando há várias).
 * - Crédito lançado à mão numa reserva ativa (pendente ou concluído) é pagamento recebido e vira entrada, com a data do
 *   pagamento ou, sem ela, a do vencimento. Reserva cancelada não recebe nada: vai para a lista de conferência.
 */

export const STAYS_SYNC_ACCOUNT = "Conta Principal";
export const STAYS_SYNC_ACTOR = "Sistema Vila Corada";
export const CASH_DESCRIPTION = "Dinheiro (Stays)";

// Espaço de nomes fixo das chaves determinísticas (UUID v5). Mudar este valor duplicaria tudo: nunca mude.
const SYNC_NAMESPACE = "5d0c6a3e-2b8f-4f61-9a7c-3e1b0d9f4a27";

/** UUID v5 (RFC 4122, SHA-1): o mesmo texto dá sempre a mesma chave, então rodar de novo nunca duplica. */
export function uuidV5(name: string, namespace = SYNC_NAMESPACE) {
  const space = Buffer.from(namespace.replace(/-/g, ""), "hex");
  if (space.length !== 16) throw new Error("INVALID_NAMESPACE");
  const bytes = createHash("sha1").update(Buffer.concat([space, Buffer.from(name, "utf8")])).digest().subarray(0, 16);
  bytes[6] = (bytes[6]! & 0x0f) | 0x50;
  bytes[8] = (bytes[8]! & 0x3f) | 0x80;
  const hex = bytes.toString("hex");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

/** Chave da entrada de um pagamento: o _id do pagamento na Stays (nunca o provedor: parcelas do mesmo provedor são entradas distintas). */
export const paymentRequestKey = (paymentId: string) => uuidV5(`stays-payment:${paymentId}`);
/** create_reservation_financial_receipt grava a entrada com source_key 'manual:<request_key>'. */
export const paymentSourceKey = (paymentId: string) => `manual:${paymentRequestKey(paymentId)}`;
export const batchReceiveKey = (batchId: string, version: number) => uuidV5(`ota-receive:${batchId}:${version}`);
export const openingMoveKey = (accountId: string, revision: number, date: string) => uuidV5(`account-opening:${accountId}:${revision}:${date}`);

export type ReceiptMethod = "pix" | "bank_transfer" | "other";
export type ProviderIndex = ReadonlyMap<string, Pick<StaysPaymentProvider, "kind" | "label">>;

export const providerIndex = (providers: readonly StaysPaymentProvider[]): ProviderIndex =>
  new Map(providers.map(provider => [provider.externalId, { kind: provider.kind, label: provider.label }]));

/**
 * Forma da entrada. Dinheiro entra como "outro" com a descrição "Dinheiro (Stays)" (a Conta Principal é de banco e
 * não aceita dinheiro). Pix -> pix; Banco do Brasil, transferência ou Santander -> transferência; cartão e o resto -> outro.
 */
export function paymentMethod(payment: Pick<StaysPayment, "name" | "description" | "providerId">, providers: ProviderIndex) {
  const text = `${payment.description ?? ""} ${payment.name ?? ""}`.toLowerCase();
  const provider = payment.providerId ? providers.get(payment.providerId) : undefined;
  const kind = (provider?.kind ?? "").toLowerCase();
  const label = (provider?.label ?? "").toLowerCase();
  if (/dinheiro|esp[eé]cie/.test(text) || kind === "user") return { method: "other" as const, cash: true };
  if (/cart[aã]o|cr[eé]dito|d[eé]bito|\blink\b/.test(text) || kind === "cielo") return { method: "other" as const, cash: false };
  if (/\bpix\b/.test(text) || /\bpix\b/.test(label)) return { method: "pix" as const, cash: false };
  if (/transfer[eê]ncia|\bted\b|\bdoc\b|dep[oó]sito/.test(text) || /santander|banco do brasil/.test(label)) return { method: "bank_transfer" as const, cash: false };
  return { method: "other" as const, cash: false };
}

const isoDate = (value: string | null | undefined) => {
  const date = value?.slice(0, 10) ?? "";
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return null;
  const parsed = new Date(`${date}T12:00:00Z`);
  return Number.isFinite(parsed.getTime()) && parsed.toISOString().slice(0, 10) === date ? date : null;
};

/** Data da entrada de um pagamento direto: a do pagamento ou, se não houver, a do vencimento. */
export const paymentEffectiveDate = (payment: Pick<StaysPayment, "paymentDate" | "expirationDate">) =>
  isoDate(payment.paymentDate) ?? isoDate(payment.expirationDate);

export function money(cents: number) {
  const sign = cents < 0 ? "-" : "";
  const [whole, fraction] = (Math.abs(cents) / 100).toFixed(2).split(".");
  return `${sign}R$ ${whole!.replace(/\B(?=(\d{3})+(?!\d))/g, ".")},${fraction}`;
}

const isCompleted = (payment: StaysPayment) => ["completed", "paid", "settled"].includes(payment.status.trim().toLowerCase());
const isCredit = (payment: StaysPayment) => payment.type.trim().toLowerCase() === "credit";
const isDebit = (payment: StaysPayment) => payment.type.trim().toLowerCase() === "debit";

// ---------------------------------------------------------------------------------------------------------------
// Lotes OTA
// ---------------------------------------------------------------------------------------------------------------

export type OtaItemCheck =
  | { state: "sem_repasse" | "pendente" }
  | { state: "pago"; staysNetCents: number; matches: boolean; dates: string[] };

/**
 * Repasse de uma reserva do lote, pelos lançamentos do canal (readonly). Regra da seção 0 da simulação: bate quando
 * Σcrédito − Σdébito (concluídos) = líquido do item, ou quando o crédito sem nome já é o líquido (a Stays às vezes lança
 * o débito da comissão sem o crédito correspondente).
 */
export function checkOtaItem(payments: readonly StaysPayment[], netCents: number): OtaItemCheck {
  const channel = payments.filter(payment => payment.readOnly === true && (isCredit(payment) || isDebit(payment)));
  if (!channel.length) return { state: "sem_repasse" };
  if (channel.some(payment => !isCompleted(payment))) return { state: "pendente" };
  const net = channel.reduce((sum, payment) => sum + (isCredit(payment) ? payment.amountCents : -payment.amountCents), 0);
  const unnamedCredit = channel.filter(payment => isCredit(payment) && !payment.name?.trim()).reduce((sum, payment) => sum + payment.amountCents, 0);
  const viaUnnamedCredit = net !== netCents && unnamedCredit === netCents;
  const dates = [...new Set(channel.flatMap(payment => { const date = isoDate(payment.paymentDate) ?? isoDate(payment.expirationDate); return date ? [date] : []; }))].sort();
  return { state: "pago", staysNetCents: viaUnnamedCredit ? unnamedCredit : net, matches: net === netCents || viaUnnamedCredit, dates };
}

export type BatchForSync = {
  id: string; version: number; title: string; channel: string;
  items: { chargeId: string; reference: string | null; netCents: number; commissionConfirmed: boolean }[];
};

export type BatchDecision =
  | { decision: "receive"; date: string; amountCents: number; items: number; viaTotal: boolean }
  | { decision: "wait"; motivo: string }
  | { decision: "review"; motivo: string }
  | { decision: "empty" };

/**
 * Baixa do lote aberto: todos os itens com repasse concluído na Stays e o líquido batendo, item a item ou no total
 * do lote (créditos trocados entre duas reservas do mesmo lote, caso OH04J/OH05J). Divergente não baixa.
 * payments: lançamentos por código de reserva; null = não deu para ler.
 */
export function decideBatch(batch: BatchForSync, payments: ReadonlyMap<string, readonly StaysPayment[] | null>): BatchDecision {
  if (!batch.items.length) return { decision: "empty" };
  const checks: { reference: string; netCents: number; check: OtaItemCheck }[] = [];
  const unread: string[] = [];
  const noReference = batch.items.filter(item => !item.reference).length;
  if (noReference) return { decision: "review", motivo: `${noReference} item(ns) sem código de reserva: confira o lote na página Lotes.` };
  for (const item of batch.items) {
    const list = payments.get(item.reference!);
    if (!list) { unread.push(item.reference!); continue; }
    checks.push({ reference: item.reference!, netCents: item.netCents, check: checkOtaItem(list, item.netCents) });
  }
  if (unread.length) return { decision: "wait", motivo: `Não deu para ler os pagamentos na Stays de ${unread.join(", ")}. Tenta de novo na próxima sincronização.` };
  const waiting = checks.filter(entry => entry.check.state !== "pago");
  if (waiting.length) {
    const without = waiting.filter(entry => entry.check.state === "sem_repasse").map(entry => entry.reference);
    const pending = waiting.filter(entry => entry.check.state === "pendente").map(entry => entry.reference);
    const parts = [pending.length ? `repasse pendente em ${pending.join(", ")}` : "", without.length ? `sem repasse lançado na Stays em ${without.join(", ")}` : ""].filter(Boolean);
    return { decision: "wait", motivo: `Aguardando o repasse na Stays: ${parts.join("; ")}.` };
  }
  const paid = checks as { reference: string; netCents: number; check: Extract<OtaItemCheck, { state: "pago" }> }[];
  const total = paid.reduce((sum, entry) => sum + entry.netCents, 0);
  const staysTotal = paid.reduce((sum, entry) => sum + entry.check.staysNetCents, 0);
  const allMatch = paid.every(entry => entry.check.matches);
  if (!allMatch && staysTotal !== total) {
    const different = paid.filter(entry => !entry.check.matches)
      .map(entry => `${entry.reference} (Stays ${money(entry.check.staysNetCents)}, lote ${money(entry.netCents)})`);
    return { decision: "review", motivo: `Repasse na Stays diferente do lote em ${different.join(", ")}: total Stays ${money(staysTotal)}, lote ${money(total)}. Não foi dada baixa.` };
  }
  const unconfirmed = batch.items.filter(item => !item.commissionConfirmed).map(item => item.reference);
  if (unconfirmed.length) return { decision: "review", motivo: `Repasse conferido, mas a comissão não está confirmada em ${unconfirmed.join(", ")}. Confirme na página Lotes; a baixa sai na próxima sincronização.` };
  const date = paid.flatMap(entry => entry.check.dates).sort().at(-1);
  if (!date) return { decision: "review", motivo: "Repasse sem data na Stays. Não foi dada baixa." };
  if (!Number.isSafeInteger(total) || total <= 0) return { decision: "review", motivo: "Valor do lote inválido. Não foi dada baixa." };
  return { decision: "receive", date, amountCents: total, items: paid.length, viaTotal: !allMatch };
}

// ---------------------------------------------------------------------------------------------------------------
// Pagamentos diretos
// ---------------------------------------------------------------------------------------------------------------

export type DirectCredit = {
  paymentId: string; requestKey: string; sourceKey: string; amountCents: number; date: string | null;
  method: ReceiptMethod; cash: boolean; description: string;
};

/** Créditos lançados à mão na reserva (balcão, site e extras pagos ao hotel numa reserva de OTA). */
export function directCredits(payments: readonly StaysPayment[], providers: ProviderIndex) {
  const credits: DirectCredit[] = [];
  let manualDebits = 0;
  for (const payment of payments) {
    if (payment.readOnly === true) continue;
    const status = payment.status.trim().toLowerCase();
    if (!["completed", "paid", "settled", "pending", "open"].includes(status)) continue;
    if (isDebit(payment)) { if (payment.amountCents > 0) manualDebits += 1; continue; }
    if (!isCredit(payment) || payment.amountCents <= 0) continue;
    const { method, cash } = paymentMethod(payment, providers);
    const requestKey = paymentRequestKey(payment.externalId);
    credits.push({ paymentId: payment.externalId, requestKey, sourceKey: `manual:${requestKey}`, amountCents: payment.amountCents,
      date: paymentEffectiveDate(payment), method, cash, description: cash ? CASH_DESCRIPTION : `Stays · pagamento ${payment.externalId.slice(-6)}` });
  }
  credits.sort((left, right) => (left.date ?? "9999-12-31").localeCompare(right.date ?? "9999-12-31") || left.paymentId.localeCompare(right.paymentId));
  return { credits, manualDebits };
}

export type ExistingReceipt = { sourceKey: string; amountCents: number; effectiveDate: string; status: string };

type SimulatedCharges = { charges: StayCharge[] } | { motivo: string };

/**
 * As cobranças da Stays como ficam depois de prepare_stays_charge (a mesma divisão hospedagem/extras do banco), com
 * o que já foi distribuído nelas. Serve para a simulação e para não gravar o que não vai caber.
 */
export function simulatedStaysCharges(reservation: StaysReservationCore, book: PriceBook | undefined, current: readonly StayCharge[]): SimulatedCharges {
  if (book && book.sourceKey !== pricingSourceKey(reservation)) return { motivo: "A composição da reserva na Stays mudou depois de um ajuste local. Confira os valores dentro da reserva." };
  const mode = staysCollectionMode(reservation.originName);
  const split = priceBookSplit(book ?? sourcePriceBook(reservation));
  const total = book?.totalCents ?? reservation.grossCents;
  const known = !split.undifferentiated && split.extrasCents >= 0 && split.lodgingCents + split.extrasCents === total;
  if (!known && mode === "ota") return { motivo: "A Stays não separou hospedagem e extras desta reserva de OTA." };
  const lodgingCents = known ? split.lodgingCents : total;
  const extrasCents = known ? split.extrasCents : 0;
  if (mode === "ota" && lodgingCents <= 0) return { motivo: "A Stays não separou hospedagem e extras desta reserva de OTA." };
  const find = (kind: "lodging" | "extra") => current.find(charge => charge.source === "stays" && charge.kind === kind && charge.status === "active");
  const base = (kind: "lodging" | "extra", amountCents: number, collectionMode: StayCharge["collectionMode"]): StayCharge => {
    const existing = find(kind);
    return { id: existing?.id ?? `simulada-${kind}`, reservationExternalId: reservation.externalId, reservationReference: reservation.reference,
      listingName: existing?.listingName ?? "", kind, description: existing?.description ?? "", collectionMode, amountCents,
      distributedCents: existing?.distributedCents ?? 0, competenceDate: reservation.checkOutDate, sourceVersion: reservation.contentVersion,
      source: "stays", status: "active", revision: existing?.revision ?? 0 };
  };
  const charges = [base("lodging", lodgingCents, mode)];
  if (extrasCents > 0 || find("extra")) charges.push(base("extra", extrasCents, "direct"));
  for (const charge of charges) if (charge.distributedCents > charge.amountCents) return { motivo: "Já foi distribuído mais do que o valor atual da reserva na Stays. Confira as entradas da reserva." };
  return { charges };
}

export type PlannedReceipt = DirectCredit & { items: { chargeId: string; amountCents: number; revision: number }[] };

export type DirectPlan = {
  write: PlannedReceipt[];
  registered: number;
  waiting: number;
  cancelledByHand: number;
  review: string[];
};

/** Só as cobranças da Stays (hospedagem e extras) recebem os créditos da Stays; consumo tem pagamento próprio. */
export const staysOnly = (charges: readonly StayCharge[]) => charges.filter(charge => charge.source === "stays" && charge.status === "active");

/**
 * O que gravar de uma reserva. Nunca grava duas vezes o mesmo pagamento (chave pelo _id), não mistura com entrada
 * lançada à mão na reserva e não força crédito que não cabe no saldo direto.
 */
export function planDirectReservation(input: {
  active: boolean;
  credits: readonly DirectCredit[];
  manualDebits: number;
  existing: ReadonlyMap<string, ExistingReceipt>;
  /** Distribuído hoje nas cobranças diretas da Stays desta reserva (todas as entradas, nossas ou não). */
  distributedDirectCents: number;
  charges: SimulatedCharges;
  today: string;
}): DirectPlan {
  const plan: DirectPlan = { write: [], registered: 0, waiting: 0, cancelledByHand: 0, review: [] };
  const fresh: DirectCredit[] = [];
  let ours = 0;
  for (const credit of input.credits) {
    const existing = input.existing.get(credit.sourceKey);
    if (!existing) { fresh.push(credit); continue; }
    if (existing.status === "cancelled") { plan.cancelledByHand += 1; continue; }
    plan.registered += 1;
    ours += existing.amountCents;
    if (existing.amountCents !== credit.amountCents || existing.effectiveDate !== credit.date)
      plan.review.push(`O pagamento ${credit.paymentId.slice(-6)} mudou na Stays depois de registrado (agora ${money(credit.amountCents)} em ${credit.date ?? "sem data"}; registrado ${money(existing.amountCents)} em ${existing.effectiveDate}). A entrada não foi alterada.`);
  }
  if (!fresh.length) return plan;
  if (!input.active) {
    plan.review.push(`Reserva cancelada com ${fresh.length} crédito(s) lançado(s) (${money(fresh.reduce((sum, credit) => sum + credit.amountCents, 0))}): não registrado. Confira se foi devolvido ou retido.`);
    return plan;
  }
  if (input.manualDebits) {
    plan.review.push(`A reserva tem ${input.manualDebits} débito(s) lançado(s) à mão na Stays (estorno?). Os créditos não foram registrados.`);
    return plan;
  }
  if (input.distributedDirectCents > ours) {
    plan.review.push(`A reserva já tem entrada lançada fora da sincronização (${money(input.distributedDirectCents - ours)}). Os créditos da Stays (${money(fresh.reduce((sum, credit) => sum + credit.amountCents, 0))}) não foram registrados para não duplicar.`);
    return plan;
  }
  if ("motivo" in input.charges) { plan.review.push(input.charges.motivo); return plan; }
  const charges = input.charges.charges.map(charge => ({ ...charge }));
  for (const credit of fresh) {
    if (!credit.date) { plan.review.push(`O pagamento ${credit.paymentId.slice(-6)} (${money(credit.amountCents)}) está sem data na Stays: não registrado.`); continue; }
    if (credit.date > input.today) { plan.waiting += 1; continue; }
    const items = allocateReservationReceipt(credit.amountCents, charges);
    if (!items?.length) {
      plan.review.push(`O pagamento ${credit.paymentId.slice(-6)} (${money(credit.amountCents)}) não cabe no saldo a receber direto da reserva: não registrado.`);
      break;
    }
    for (const item of items) {
      const charge = charges.find(entry => entry.id === item.chargeId)!;
      charge.distributedCents += item.amountCents;
    }
    plan.write.push({ ...credit, items });
  }
  return plan;
}

const methodLabel = (credit: Pick<DirectCredit, "method" | "cash">) =>
  credit.cash ? "Dinheiro" : credit.method === "pix" ? "Pix" : credit.method === "bank_transfer" ? "Transferência" : "Outro";
export { methodLabel };

/** Mensagem curta, em português, para um erro do banco numa gravação da sincronização. */
export function syncWriteError(message: string | undefined) {
  const code = message ?? "";
  if (/RECEIPT_BEFORE_OPENING_DATE/.test(code)) return "A data é anterior à abertura da Conta Principal.";
  if (/RESERVATION_DIRECT_BALANCE_INSUFFICIENT|CHARGE_OVERDISTRIBUTED/.test(code)) return "O valor não cabe no saldo a receber direto da reserva.";
  if (/PRICING_SOURCE_CHANGED/.test(code)) return "A composição da reserva na Stays mudou depois de um ajuste local. Confira os valores dentro da reserva.";
  if (/CHARGE_COMPOSITION_UNAVAILABLE/.test(code)) return "A Stays não separou hospedagem e extras desta reserva.";
  if (/STALE_CHARGE_SNAPSHOT/.test(code)) return "A reserva estava sendo atualizada. Tenta de novo na próxima sincronização.";
  if (/CHARGE_BELOW_DISTRIBUTED/.test(code)) return "Já foi distribuído mais do que o valor atual da reserva na Stays.";
  if (/IDEMPOTENCY_CONFLICT/.test(code)) return "Já existe um registro desta sincronização com outros dados. Nada foi alterado.";
  if (/BATCH_COMMISSION_PENDING/.test(code)) return "A comissão de algum item do lote não está confirmada.";
  if (/BATCH_CONFLICT|BATCH_NOT_OPEN/.test(code)) return "O lote mudou durante a sincronização. Tenta de novo na próxima.";
  if (/BATCH_CHARGE_CHANGED/.test(code)) return "O valor de alguma reserva do lote mudou. Confira o lote.";
  if (/FINANCIAL_ACCOUNT_REQUIRED|FINANCIAL_ACCOUNT_METHOD_MISMATCH/.test(code)) return "A Conta Principal não aceitou o lançamento (conta inativa ou forma incompatível).";
  if (/OPENING_DATE_AFTER_MOVEMENT|ACCOUNT_CONFLICT/.test(code)) return "Não deu para mudar a data de abertura da Conta Principal.";
  return "Não foi possível gravar agora. Tenta de novo na próxima sincronização.";
}

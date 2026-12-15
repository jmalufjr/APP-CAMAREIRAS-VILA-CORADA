import "server-only";
import { createClient } from "@supabase/supabase-js";
import { StaysReadOnlyClient } from "@/gestao/lib/integrations/stays/stays-client.server";
import { resolveStaysConnection } from "@/gestao/lib/integrations/stays/stays-connection.server";
import { getStaysHospitalitySnapshot, type StaysHospitalitySnapshot } from "@/gestao/lib/integrations/stays/stays-hospitality.server";
import type { StaysPayment, StaysPaymentProvider, StaysReservationCore } from "@/gestao/lib/integrations/stays/stays-contract";
import { businessDate } from "@/gestao/lib/integrations/stays/stays.server";
import { requireIndependentFinance } from "./independent-finance.server";
import { listPriceBooks } from "./reservation-pricing.server";
import type { PriceBook } from "./reservation-pricing";
import { staysChargeSnapshot, staysCollectionMode, type StayCharge } from "./receipt-distributions";
import { allocateReservationReceipt } from "./reservation-receipt-allocation";
import {
  ACTIVE_RESERVATION_STATUSES, STAYS_SYNC_ACCOUNT, STAYS_SYNC_ACTOR, auditSyncedReceipts, batchReceiveKey, decideBatch, directCredits,
  isSyncSourceKey, methodLabel, money, openingMoveKey, planDirectReservation, providerIndex, shouldReadPayments, simulatedStaysCharges,
  proveBatches, staysOnly, syncWriteError, type BankCredit, type BankCredits, type BatchForSync, type BatchReady, type DirectCredit, type ExistingReceipt, type PlannedReceipt, type SyncedReceipt,
} from "./stays-payment-sync";

/**
 * Sincronização diária Stays -> financeiro: baixa dos lotes OTA pagos e entradas dos pagamentos diretos, tudo na
 * Conta Principal. Idempotente (chaves UUID v5 pelo _id do pagamento e pela versão do lote). Com dryRun calcula tudo
 * e devolve o plano sem gravar nada. Lê os pagamentos direto da Stays (/payments), nunca de reservation_transactions.
 * Nunca escreve dado pessoal em log ou na resposta: só códigos de reserva, valores, datas e motivos.
 *
 * Quem decide se grava é a rota (variável FINANCE_STAYS_SYNC_ENABLED): aqui dryRun só obedece.
 * Exceção conhecida da simulação: ler a Stays pode renovar o cache cifrado do snapshot operacional
 * (getStaysHospitalitySnapshot -> saveOperationalSnapshot), como acontece ao abrir qualquer página. Nada do financeiro
 * (conta, lote, cobrança, entrada) é gravado.
 */

export type AccountRow = {
  id: string; name: string; kind: string; active: boolean; opening_date: string; revision: number;
  bank_code: string | null; bank_name: string | null; agency: string | null; account_number: string | null;
  account_digit: string | null; account_type: string | null; holder_name: string | null; holder_document: string | null;
  pix_key: string | null; opening_balance_cents: number | string;
};

export type PaymentStore = {
  financeReady(): Promise<boolean>;
  account(name: string): Promise<AccountRow | null>;
  openBatches(): Promise<BatchForSync[]>;
  /** Créditos do extrato ainda sem conciliação e até que dia o extrato importado vai. */
  bankCredits(accountId: string): Promise<BankCredits>;
  /** Entradas ativas que a própria sincronização gravou (para conferir cancelamento ou pagamento apagado na Stays). */
  syncedReceipts(): Promise<SyncedReceipt[]>;
  receipts(sourceKeys: readonly string[]): Promise<Map<string, ExistingReceipt>>;
  charges(reservationExternalIds: readonly string[]): Promise<Map<string, StayCharge[]>>;
  prepareCharge(snapshot: ReturnType<typeof staysChargeSnapshot>): Promise<void>;
  createReceipt(reservationExternalId: string, receipt: PlannedReceipt): Promise<void>;
  /** Baixa do lote já conciliada com o crédito do banco, tudo ou nada. */
  receiveBatch(batch: BatchForSync, credit: BankCredit, accountId: string): Promise<void>;
  moveOpening(account: AccountRow, date: string): Promise<void>;
};

export type StaysPaymentsReader = {
  providers(): Promise<readonly StaysPaymentProvider[]>;
  payments(reference: string): Promise<{ payments: readonly StaysPayment[]; rejectedCount: number }>;
};

export type PaymentSyncDeps = {
  source(): Promise<StaysHospitalitySnapshot>;
  stays(): StaysPaymentsReader | null;
  store(): Promise<PaymentStore | null>;
  priceBooks(ids: readonly string[]): Promise<{ state: "connected" | "unavailable"; books: ReadonlyMap<string, PriceBook> }>;
};

export type ConferenceItem = { referencia: string; motivo: string };

export type PaymentSyncResult =
  | { state: "unavailable"; simulacao: boolean; motivo: string }
  | {
    state: "ready"; simulacao: boolean; incompleto: boolean; conta: string;
    abertura: { atual: string; nova: string; alterada: boolean } | null;
    lotes: { abertos: number; baixados: number; valorCents: number; aguardandoRepasse: number; paraConferir: number; vazios: number };
    pagamentos: { reservasLidas: number; registrados: number; valorCents: number; jaRegistrados: number; aguardandoData: number; paraConferir: number };
    plano: { lotes: { lote: string; itens: number; valorCents: number; data: string; pelototal: boolean }[];
      pagamentos: { reserva: string; valorCents: number; data: string; forma: string }[] };
    conferencia: ConferenceItem[];
    resumo: string;
  };

const STAYS_CONCURRENCY = 5;
const PLAN_LIMIT = 1000;

/** Código curto de um erro para o log (nunca o payload nem a mensagem livre). */
export const errorCode = (error: unknown) => {
  const message = error instanceof Error ? error.message : typeof error === "string" ? error : "";
  return /^[A-Z][A-Z0-9_]{2,63}$/.test(message) ? message : "UNEXPECTED_ERROR";
};
const logFailure = (stage: string, error: unknown) => console.error("STAYS_PAYMENT_SYNC_FAILED", stage, errorCode(error));

// Uma gravação por vez nesta instância (o cron pode repetir a chamada). Entre instâncias, as chaves UUID v5 e o
// advisory lock do banco impedem duplicidade; esta trava só evita motivos enganosos na conferência.
let writing = false;

export async function syncStaysPayments(
  options: { dryRun: boolean; deadlineMs?: number; now?: Date },
  deps: PaymentSyncDeps = defaultDeps(),
): Promise<PaymentSyncResult> {
  if (options.dryRun) return runSync(options, deps);
  if (writing) return { state: "unavailable", simulacao: false, motivo: "Já há uma sincronização gravando agora. Nada foi gravado nesta tentativa." };
  writing = true;
  try { return await runSync(options, deps); } finally { writing = false; }
}

async function runSync(options: { dryRun: boolean; deadlineMs?: number; now?: Date }, deps: PaymentSyncDeps): Promise<PaymentSyncResult> {
  const dryRun = options.dryRun;
  const now = options.now ?? new Date();
  // O prazo é do relógio real (comparado com Date.now()), nunca da data "now", que pode ser simulada.
  const deadline = options.deadlineMs ?? Date.now() + 240_000;
  const late = () => Date.now() >= deadline;
  const unavailable = (motivo: string): PaymentSyncResult => ({ state: "unavailable", simulacao: dryRun, motivo });
  const today = businessDate(now);

  const source = await deps.source();
  if (source.state !== "connected" || !source.complete) return unavailable("A Stays não respondeu por completo. Nada foi gravado.");
  const stays = deps.stays();
  if (!stays) return unavailable("A Stays não está configurada. Nada foi gravado.");
  const store = await deps.store();
  if (!store) return unavailable("O banco da Gestão não está configurado. Nada foi gravado.");
  const account = await store.account(STAYS_SYNC_ACCOUNT);
  if (!account || !account.active || account.kind !== "bank")
    return unavailable(`A conta "${STAYS_SYNC_ACCOUNT}" (Banco do Brasil) não está cadastrada, ativa e do tipo banco. Nada foi gravado.`);
  if (!dryRun) {
    try { if (!await store.financeReady()) return unavailable("O financeiro ainda não está liberado no banco. Nada foi gravado."); }
    catch (error) { logFailure("finance", error); return unavailable("O financeiro ainda não está liberado no banco. Nada foi gravado."); }
  }
  let providers;
  try { providers = providerIndex(await stays.providers()); }
  catch (error) { logFailure("providers", error); return unavailable("Não deu para ler as formas de pagamento da Stays. Nada foi gravado."); }

  let batches: BatchForSync[];
  let bank: BankCredits;
  let directCharges: Map<string, StayCharge[]>;
  let synced: SyncedReceipt[];
  const reservations = source.reservations.filter(reservation => reservation.currency === "BRL");
  try {
    batches = await store.openBatches();
    bank = await store.bankCredits(account.id);
    directCharges = await store.charges(reservations.map(reservation => reservation.externalId));
    synced = await store.syncedReceipts();
  } catch (error) { logFailure("store", error); return unavailable("Não deu para ler os lotes, o extrato e as cobranças no banco. Nada foi gravado."); }
  const syncedReservations = new Set(synced.map(receipt => receipt.reservationExternalId));

  const conferencia: ConferenceItem[] = [];
  const distributedDirect = (externalId: string) => staysOnly(directCharges.get(externalId) ?? [])
    .filter(charge => charge.collectionMode === "direct").reduce((sum, charge) => sum + charge.distributedCents, 0);

  // O que ler na Stays: as reservas dos lotes abertos (menos os estornados à mão, que não são baixados de novo) e as
  // reservas escolhidas por shouldReadPayments (crédito novo, crédito que sumiu, extras de OTA com saldo, OTA recente).
  const toRead = new Set<string>();
  for (const batch of batches) if (!batch.reversedByHand) for (const item of batch.items) if (item.reference) toRead.add(item.reference);
  const directReservations: StaysReservationCore[] = [];
  for (const reservation of reservations) {
    const mode = staysCollectionMode(reservation.originName);
    if (mode === "unknown") {
      if (reservation.paidCents > 0 && reservation.paidCents > distributedDirect(reservation.externalId))
        conferencia.push({ referencia: reservation.reference, motivo: "Reserva de canal não reconhecido com pagamento lançado na Stays: não registrado." });
      continue;
    }
    if (!shouldReadPayments(reservation, { distributedDirectCents: distributedDirect(reservation.externalId),
      hasSyncedReceipts: syncedReservations.has(reservation.externalId), today })) continue;
    directReservations.push(reservation);
    toRead.add(reservation.reference);
  }

  const payments = new Map<string, readonly StaysPayment[] | null>();
  let incompleto = false;
  const references = [...toRead];
  for (let start = 0; start < references.length; start += STAYS_CONCURRENCY) {
    if (late()) { incompleto = true; break; }
    const chunk = references.slice(start, start + STAYS_CONCURRENCY);
    const results = await Promise.all(chunk.map(reference => stays.payments(reference)
      .then(result => result.rejectedCount ? null : result.payments).catch(error => { logFailure("payments", error); return null; })));
    chunk.forEach((reference, index) => payments.set(reference, results[index] ?? null));
  }

  // Lotes
  const batchPlan: (BatchReady & { credit: BankCredit; viaTotal: boolean })[] = [];
  const paidInStays: (BatchReady & { viaTotal: boolean })[] = [];
  let waitingBatches = 0, reviewBatches = 0, emptyBatches = 0;
  for (const batch of batches) {
    if (!batch.reversedByHand && batch.items.some(item => item.reference && !payments.has(item.reference))) { waitingBatches += 1; continue; }
    const decision = decideBatch(batch, payments);
    if (decision.decision === "receive") paidInStays.push({ batch, date: decision.date, amountCents: decision.amountCents, viaTotal: decision.viaTotal });
    else if (decision.decision === "empty") emptyBatches += 1;
    else if (decision.decision === "wait") waitingBatches += 1;
    else { reviewBatches += 1; conferencia.push({ referencia: `Lote ${batch.title}`, motivo: decision.motivo }); }
  }
  // "Concluído" na Stays não prova que o dinheiro entrou: só recebe baixa o lote com o crédito no extrato do banco.
  proveBatches(paidInStays, bank).forEach((proof, index) => {
    const entry = paidInStays[index]!;
    if (proof.decision === "receive") batchPlan.push({ ...entry, date: proof.credit.postedOn, credit: proof.credit });
    else if (proof.decision === "wait") waitingBatches += 1;
    else { reviewBatches += 1; conferencia.push({ referencia: `Lote ${entry.batch.title}`, motivo: proof.motivo }); }
  });

  // Entradas já gravadas pela sincronização: reserva cancelada, sumida ou pagamento apagado na Stays vão para a conferência.
  conferencia.push(...auditSyncedReceipts({ receipts: synced, reservations: new Map(source.reservations.map(reservation => [reservation.externalId, reservation])),
    payments, providers, windowFrom: source.window.from }));

  // Pagamentos diretos
  const readDirect = directReservations.filter(reservation => payments.has(reservation.reference));
  for (const reservation of readDirect) if (payments.get(reservation.reference) === null)
    conferencia.push({ referencia: reservation.reference, motivo: "Não deu para ler os pagamentos desta reserva na Stays (ou vieram fora do formato). Tenta de novo na próxima sincronização." });
  const creditsByReservation = new Map<string, { credits: DirectCredit[]; manualDebits: number }>();
  for (const reservation of readDirect) {
    const list = payments.get(reservation.reference);
    if (list) creditsByReservation.set(reservation.externalId, directCredits(list, providers));
  }
  let existing: Map<string, ExistingReceipt>;
  let books: ReadonlyMap<string, PriceBook>;
  try {
    existing = await store.receipts([...creditsByReservation.values()].flatMap(entry => entry.credits.map(credit => credit.sourceKey)));
    const priced = await deps.priceBooks([...creditsByReservation.keys()]);
    if (priced.state !== "connected") throw new Error("PRICING_UNAVAILABLE");
    books = priced.books;
  } catch (error) { logFailure("receipts", error); return unavailable("Não deu para conferir as entradas já registradas. Nada foi gravado."); }

  const directPlan: { reservation: StaysReservationCore; write: PlannedReceipt[] }[] = [];
  let registered = 0, waitingCredits = 0, reviewDirect = 0;
  for (const reservation of readDirect) {
    const entry = creditsByReservation.get(reservation.externalId);
    if (!entry || !entry.credits.length) continue;
    const current = staysOnly(directCharges.get(reservation.externalId) ?? []);
    const plan = planDirectReservation({
      active: ACTIVE_RESERVATION_STATUSES.has(reservation.status), credits: entry.credits, manualDebits: entry.manualDebits, existing,
      distributedDirectCents: distributedDirect(reservation.externalId),
      charges: simulatedStaysCharges(reservation, books.get(reservation.externalId), current), today,
    });
    registered += plan.registered;
    waitingCredits += plan.waiting;
    if (plan.review.length) reviewDirect += 1;
    for (const motivo of plan.review) conferencia.push({ referencia: reservation.reference, motivo });
    if (plan.write.length) directPlan.push({ reservation, write: plan.write });
  }

  const dates = [...batchPlan.map(entry => entry.date), ...directPlan.flatMap(entry => entry.write.map(receipt => receipt.date!))].sort();
  const earliest = dates[0];
  const abertura = earliest && earliest < account.opening_date ? { atual: account.opening_date, nova: earliest, alterada: false } : null;

  const plano = {
    lotes: batchPlan.slice(0, PLAN_LIMIT).map(entry => ({ lote: entry.batch.title, itens: entry.batch.items.length, valorCents: entry.amountCents, data: entry.date, pelototal: entry.viaTotal })),
    pagamentos: directPlan.flatMap(entry => entry.write.map(receipt => ({ reserva: entry.reservation.reference, valorCents: receipt.amountCents, data: receipt.date!, forma: methodLabel(receipt) }))).slice(0, PLAN_LIMIT),
  };

  let receivedBatches = 0, receivedBatchCents = 0, writtenReceipts = 0, writtenCents = 0;
  if (dryRun) {
    receivedBatches = batchPlan.length;
    receivedBatchCents = batchPlan.reduce((sum, entry) => sum + entry.amountCents, 0);
    writtenReceipts = directPlan.reduce((sum, entry) => sum + entry.write.length, 0);
    writtenCents = directPlan.reduce((sum, entry) => sum + entry.write.reduce((total, receipt) => total + receipt.amountCents, 0), 0);
  } else {
    let openingDate = account.opening_date;
    if (abertura && !late()) {
      try { await store.moveOpening(account, abertura.nova); abertura.alterada = true; openingDate = abertura.nova; }
      catch (error) { logFailure("opening", error); conferencia.push({ referencia: STAYS_SYNC_ACCOUNT, motivo: `Não deu para antecipar a abertura da conta para ${abertura.nova}: ${syncWriteError(errorMessage(error))}` }); }
    }
    let beforeOpening = 0;
    for (const entry of batchPlan) {
      if (late()) { incompleto = true; break; }
      if (entry.date < openingDate) { beforeOpening += 1; continue; }
      try { await store.receiveBatch(entry.batch, entry.credit, account.id); receivedBatches += 1; receivedBatchCents += entry.amountCents; }
      catch (error) { logFailure("batch", error); conferencia.push({ referencia: `Lote ${entry.batch.title}`, motivo: `Baixa não gravada: ${syncWriteError(errorMessage(error))}` }); }
    }
    for (const entry of directPlan) {
      if (late()) { incompleto = true; break; }
      const result = await writeReservation(store, source, entry.reservation, entry.write, openingDate);
      writtenReceipts += result.written; writtenCents += result.cents; beforeOpening += result.beforeOpening;
      if (result.motivo) conferencia.push({ referencia: entry.reservation.reference, motivo: result.motivo });
    }
    if (beforeOpening) conferencia.push({ referencia: STAYS_SYNC_ACCOUNT, motivo: `${beforeOpening} lançamento(s) com data anterior à abertura da conta (${openingDate}) ficaram para depois.` });
  }

  const verb = dryRun ? "seriam" : "foram";
  const resumo = [
    `${dryRun ? "Simulação: nada foi gravado." : "Sincronização gravada."} Conta: ${STAYS_SYNC_ACCOUNT}.`,
    `Lotes OTA: ${receivedBatches} ${verb} baixados com crédito no banco (${money(receivedBatchCents)}); ${waitingBatches} aguardando repasse ou extrato; ${reviewBatches} para conferir.`,
    `Pagamentos diretos: ${writtenReceipts} ${verb} registrados (${money(writtenCents)}); ${registered} já registrados; ${waitingCredits} com data futura; ${reviewDirect} reserva(s) para conferir.`,
    abertura ? `Abertura da conta: ${abertura.alterada ? "antecipada" : dryRun ? "seria antecipada" : "não antecipada"} de ${abertura.atual} para ${abertura.nova}.` : "",
    incompleto ? "O tempo da execução acabou antes do fim: o restante entra na próxima sincronização." : "",
  ].filter(Boolean).join(" ");

  return {
    state: "ready", simulacao: dryRun, incompleto, conta: STAYS_SYNC_ACCOUNT, abertura,
    lotes: { abertos: batches.length, baixados: receivedBatches, valorCents: receivedBatchCents, aguardandoRepasse: waitingBatches, paraConferir: reviewBatches, vazios: emptyBatches },
    pagamentos: { reservasLidas: readDirect.length, registrados: writtenReceipts, valorCents: writtenCents, jaRegistrados: registered, aguardandoData: waitingCredits, paraConferir: reviewDirect },
    plano, conferencia, resumo,
  };
}

const errorMessage = (error: unknown) => error instanceof Error ? error.message : String(error);

async function writeReservation(store: PaymentStore, source: Extract<StaysHospitalitySnapshot, { state: "connected" }>,
  reservation: StaysReservationCore, receipts: readonly PlannedReceipt[], openingDate: string) {
  const outcome = { written: 0, cents: 0, beforeOpening: 0, motivo: "" };
  const writable = receipts.filter(receipt => receipt.date! >= openingDate);
  outcome.beforeOpening = receipts.length - writable.length;
  if (!writable.length) return outcome;
  const listing = source.listings.find(item => item.externalId === reservation.listingId);
  if (!listing) { outcome.motivo = "Acomodação da reserva não encontrada na Stays: nada registrado."; return outcome; }
  let charges: StayCharge[];
  try {
    await store.prepareCharge(staysChargeSnapshot(reservation, listing.internalName, source.syncedAt));
    charges = staysOnly((await store.charges([reservation.externalId])).get(reservation.externalId) ?? []).map(charge => ({ ...charge }));
  } catch (error) { logFailure("charge", error); outcome.motivo = `Cobrança da reserva não preparada: ${syncWriteError(errorMessage(error))}`; return outcome; }
  for (const receipt of writable) {
    // A distribuição sai das cobranças lidas agora do banco, não da simulação.
    const items = allocateReservationReceipt(receipt.amountCents, charges);
    if (!items?.length) { outcome.motivo = `O pagamento ${receipt.paymentId.slice(-6)} (${money(receipt.amountCents)}) não cabe no saldo a receber direto da reserva: não registrado.`; break; }
    try { await store.createReceipt(reservation.externalId, { ...receipt, items }); }
    catch (error) { logFailure("receipt", error); outcome.motivo = `O pagamento ${receipt.paymentId.slice(-6)} não foi registrado: ${syncWriteError(errorMessage(error))}`; break; }
    for (const item of items) charges.find(charge => charge.id === item.chargeId)!.distributedCents += item.amountCents;
    outcome.written += 1; outcome.cents += receipt.amountCents;
  }
  return outcome;
}

// ---------------------------------------------------------------------------------------------------------------
// Banco (Supabase, schema gestao) e Stays
// ---------------------------------------------------------------------------------------------------------------

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type GestaoClient = import("@supabase/supabase-js").SupabaseClient<any, "public", "gestao", any, any>;

type ChargeRow = {
  id: string; reservation_external_id: string; reservation_reference: string; listing_name: string; kind: StayCharge["kind"];
  description: string; collection_mode: StayCharge["collectionMode"]; amount_cents: number | string; distributed_cents: number | string;
  competence_date: string; source_version: string | null; source: StayCharge["source"]; source_key: string; status: StayCharge["status"]; revision: number;
};
type BatchRow = { id: string; version: number; title: string; channel: string;
  items: { charge_id: string; net_cents: number | string; commission_confirmed: boolean; active: boolean;
    charge: { reservation_reference: string | null } | null }[] | null };

type SyncedRow = { id: string;
  receipt: SyncedReceiptRow | SyncedReceiptRow[] | null;
  charge: SyncedChargeRow | SyncedChargeRow[] | null };
type SyncedReceiptRow = { source_key: string; amount_cents: number | string; effective_date: string; status: string };
type SyncedChargeRow = { reservation_external_id: string; reservation_reference: string; competence_date: string; source: string };

const fail = (error: { message?: string } | null | undefined, fallback: string) => { throw new Error(error?.message || fallback); };

export function supabasePaymentStore(client: GestaoClient, property: string): PaymentStore {
  return {
    async financeReady() {
      try { await requireIndependentFinance(client); return true; } catch { return false; }
    },
    async account(name) {
      const { data, error } = await client.from("financial_accounts").select("*").eq("property_id", property).eq("name", name).maybeSingle();
      if (error) fail(error, "ACCOUNT_UNAVAILABLE");
      return (data as AccountRow | null) ?? null;
    },
    async openBatches() {
      const { data, error } = await client.from("ota_settlement_batches")
        .select("id,version,title,channel,items:ota_settlement_items(charge_id,net_cents,commission_confirmed,active,charge:stay_charges(reservation_reference))")
        .eq("property_id", property).eq("status", "open").range(0, 499);
      if (error) fail(error, "BATCHES_UNAVAILABLE");
      const rows = (data ?? []) as unknown as BatchRow[];
      // Lote cuja baixa já foi estornada à mão (ação 'reverse' no histórico) não é baixado de novo pela sincronização.
      const reversed = new Set<string>();
      const ids = rows.map(row => row.id);
      for (let start = 0; start < ids.length; start += 100) {
        const history = await client.from("ota_settlement_history").select("batch_id")
          .eq("property_id", property).eq("action", "reverse").in("batch_id", ids.slice(start, start + 100));
        if (history.error) fail(history.error, "BATCHES_UNAVAILABLE");
        for (const entry of (history.data ?? []) as { batch_id: string }[]) reversed.add(entry.batch_id);
      }
      return rows.map(row => ({ id: row.id, version: row.version, title: row.title, channel: row.channel, reversedByHand: reversed.has(row.id),
        items: (row.items ?? []).filter(item => item.active).map(item => ({ chargeId: item.charge_id, reference: item.charge?.reservation_reference ?? null,
          netCents: Number(item.net_cents), commissionConfirmed: item.commission_confirmed })) }));
    },
    async bankCredits(accountId) {
      const credits: BankCredit[] = [];
      for (let start = 0; ; start += 1000) {
        const { data, error } = await client.from("bank_statement_entries").select("id,posted_on,amount_cents,category_code")
          .eq("property_id", property).eq("account_id", accountId).is("matched_at", null).gt("amount_cents", 0).order("id").range(start, start + 999);
        if (error) fail(error, "BANK_STATEMENT_UNAVAILABLE");
        const rows = (data ?? []) as { id: string; posted_on: string; amount_cents: number | string; category_code: string | null }[];
        for (const row of rows) credits.push({ id: row.id, postedOn: row.posted_on, amountCents: Number(row.amount_cents), category: row.category_code });
        if (rows.length < 1000) break;
      }
      const last = await client.from("bank_statement_entries").select("posted_on")
        .eq("property_id", property).eq("account_id", accountId).order("posted_on", { ascending: false }).limit(1);
      if (last.error) fail(last.error, "BANK_STATEMENT_UNAVAILABLE");
      return { credits, until: (last.data?.[0] as { posted_on: string } | undefined)?.posted_on ?? null };
    },
    async syncedReceipts() {
      const found: SyncedReceipt[] = [];
      for (let start = 0; ; start += 1000) {
        const { data, error } = await client.from("receipt_distributions")
          .select("id,receipt:financial_receipts!inner(source_key,amount_cents,effective_date,status),charge:stay_charges!inner(reservation_external_id,reservation_reference,competence_date,source)")
          .eq("property_id", property).eq("status", "active").eq("created_by", STAYS_SYNC_ACTOR).order("id").range(start, start + 999);
        if (error) fail(error, "RECEIPTS_UNAVAILABLE");
        const rows = (data ?? []) as unknown as SyncedRow[];
        for (const row of rows) {
          const receipt = Array.isArray(row.receipt) ? row.receipt[0] : row.receipt;
          const charge = Array.isArray(row.charge) ? row.charge[0] : row.charge;
          if (!receipt || !charge || receipt.status === "cancelled" || charge.source !== "stays" || !isSyncSourceKey(receipt.source_key)) continue;
          found.push({ reservationExternalId: charge.reservation_external_id, reference: charge.reservation_reference, checkOutDate: charge.competence_date,
            sourceKey: receipt.source_key, amountCents: Number(receipt.amount_cents), effectiveDate: receipt.effective_date });
        }
        if (rows.length < 1000) break;
      }
      return found;
    },
    async receipts(sourceKeys) {
      const found = new Map<string, ExistingReceipt>();
      const keys = [...new Set(sourceKeys)];
      for (let start = 0; start < keys.length; start += 100) {
        const { data, error } = await client.from("financial_receipts").select("source_key,amount_cents,effective_date,status")
          .eq("property_id", property).eq("source", "manual").in("source_key", keys.slice(start, start + 100));
        if (error) fail(error, "RECEIPTS_UNAVAILABLE");
        for (const row of data ?? []) found.set(row.source_key, { sourceKey: row.source_key, amountCents: Number(row.amount_cents),
          effectiveDate: row.effective_date, status: row.status });
      }
      return found;
    },
    async charges(reservationExternalIds) {
      const grouped = new Map<string, StayCharge[]>();
      const ids = [...new Set(reservationExternalIds)];
      for (let start = 0; start < ids.length; start += 100) {
        const { data, error } = await client.from("stay_charges")
          .select("id,reservation_external_id,reservation_reference,listing_name,kind,description,collection_mode,amount_cents,distributed_cents,competence_date,source_version,source,source_key,status,revision")
          .eq("property_id", property).eq("source", "stays").eq("status", "active").in("reservation_external_id", ids.slice(start, start + 100));
        if (error) fail(error, "CHARGES_UNAVAILABLE");
        for (const row of (data ?? []) as ChargeRow[]) {
          const charge: StayCharge = { id: row.id, reservationExternalId: row.reservation_external_id, reservationReference: row.reservation_reference,
            listingName: row.listing_name, kind: row.kind, description: row.description, collectionMode: row.collection_mode,
            amountCents: Number(row.amount_cents), distributedCents: Number(row.distributed_cents), competenceDate: row.competence_date,
            sourceVersion: row.source_version, source: row.source, sourceKey: row.source_key, status: row.status, revision: row.revision };
          grouped.set(charge.reservationExternalId, [...(grouped.get(charge.reservationExternalId) ?? []), charge]);
        }
      }
      return grouped;
    },
    async prepareCharge(snapshot) {
      const { data, error } = await client.rpc("prepare_stays_charge", { target_property: property, snapshot, actor_name: STAYS_SYNC_ACTOR });
      if (error || !data) fail(error, "CHARGE_UNAVAILABLE");
    },
    async createReceipt(reservationExternalId, receipt) {
      const { data, error } = await client.rpc("create_reservation_financial_receipt", {
        target_property: property, reservation_external_id_text: reservationExternalId, request_key: receipt.requestKey,
        receipt_data: { effective_date: receipt.date, amount_cents: receipt.amountCents, method: receipt.method,
          financial_account: STAYS_SYNC_ACCOUNT, description: receipt.description },
        desired_items: receipt.items.map(item => ({ charge_id: item.chargeId, amount_cents: item.amountCents, revision: item.revision })),
        actor_name: STAYS_SYNC_ACTOR,
      });
      if (error || typeof data !== "string") fail(error, "RECEIPT_WRITE_FAILED");
    },
    async receiveBatch(batch, credit, accountId) {
      const { data, error } = await client.rpc("receive_ota_batch_from_bank", {
        target_property: property, target_batch: batch.id, expected_version: batch.version, request_key: batchReceiveKey(batch.id, batch.version),
        target_account: accountId, target_entry: credit.id,
        actor_name: STAYS_SYNC_ACTOR, reason_text: "Baixa automática: repasse concluído na Stays e crédito conciliado no banco",
      });
      if (error || !data) fail(error, "BATCH_RECEIVE_FAILED");
    },
    async moveOpening(account, date) {
      const { error } = await client.rpc("save_financial_account", {
        target_property: property, target_account: account.id, expected_revision: account.revision,
        request_key: openingMoveKey(account.id, account.revision, date), actor_name: STAYS_SYNC_ACTOR,
        reason_text: "Abertura antecipada para receber os pagamentos registrados na Stays",
        payload: { name: account.name, kind: account.kind, bank_code: account.bank_code, bank_name: account.bank_name, agency: account.agency,
          account_number: account.account_number, account_digit: account.account_digit, account_type: account.account_type,
          holder_name: account.holder_name, holder_document: account.holder_document, pix_key: account.pix_key,
          opening_date: date, opening_balance_cents: Number(account.opening_balance_cents), active: account.active },
      });
      if (error) fail(error, "ACCOUNT_SAVE_FAILED");
    },
  };
}

function defaultDeps(): PaymentSyncDeps {
  return {
    source: () => getStaysHospitalitySnapshot(),
    stays: () => {
      const connection = resolveStaysConnection(process.env);
      if (connection.state !== "ready") return null;
      const client = new StaysReadOnlyClient({ baseUrl: connection.baseUrl, login: connection.login, password: connection.password, maxAttempts: 2 });
      return { providers: () => client.getPaymentProviders(), payments: reference => client.getReservationPayments(reference) };
    },
    store: async () => {
      if (!process.env.SUPABASE_URL || !process.env.SUPABASE_SERVICE_ROLE_KEY) return null;
      const client = createClient(process.env.SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY,
        { db: { schema: "gestao" }, auth: { autoRefreshToken: false, persistSession: false } });
      const { data, error } = await client.from("properties").select("id").eq("name", "Vila Corada").maybeSingle();
      if (error || !data?.id) return null;
      return supabasePaymentStore(client, data.id as string);
    },
    priceBooks: ids => listPriceBooks(ids),
  };
}

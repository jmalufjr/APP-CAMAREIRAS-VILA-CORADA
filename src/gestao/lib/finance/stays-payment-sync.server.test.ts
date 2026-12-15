import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("@/gestao/lib/integrations/stays/stays-hospitality.server", () => ({ getStaysHospitalitySnapshot: vi.fn() }));
vi.mock("./reservation-pricing.server", () => ({ listPriceBooks: vi.fn() }));

import { parseStaysReservations, type StaysPayment } from "@/gestao/lib/integrations/stays/stays-contract";
import type { StayCharge } from "./receipt-distributions";
import { batchReceiveKey, paymentRequestKey, paymentSourceKey, type BankCredits, type BatchForSync, type ExistingReceipt, type PlannedReceipt, type SyncedReceipt } from "./stays-payment-sync";
import { supabasePaymentStore, syncStaysPayments, type AccountRow, type PaymentStore, type PaymentSyncDeps } from "./stays-payment-sync.server";

// Tudo sintético: nenhuma reserva, valor ou pessoa real. Stays e banco são falsos, em memória.
const GUEST = "Hóspede Sintético Nome Pessoal";
const reservation = (id: string, reference: string, overrides: Record<string, unknown> = {}) => parseStaysReservations([{ _id: id, id: reference,
  _idlisting: "suite", type: "booked", checkInDate: "2026-10-01", checkOutDate: "2026-10-04", guests: 2,
  guestsDetails: { list: [{ name: GUEST, primary: true }] },
  price: { currency: "BRL", _f_total: 300, hostingDetails: { _f_total: 300 }, extrasDetails: { _f_total: 0 } }, stats: { _f_totalPaid: 300 }, ...overrides }])[0]!;
const pay = (overrides: Partial<StaysPayment> & { externalId: string }): StaysPayment => ({ providerId: "prov-bb", type: "credit", status: "pending",
  amountCents: 15_000, expirationDate: "2026-09-10", paymentDate: null, competenceDate: null, name: null, description: null, feeCents: null, readOnly: false, ...overrides });

type World = {
  account: AccountRow; batches: BatchForSync[]; receipts: Map<string, ExistingReceipt>; charges: StayCharge[];
  payments: Map<string, readonly StaysPayment[]>; calls: string[]; inflight: number; maxInflight: number; created: PlannedReceipt[];
  failReceive?: string; synced: SyncedReceipt[]; bank: BankCredits;
};
let world: World;

const account = (): AccountRow => ({ id: "conta-bb", name: "Conta Principal", kind: "bank", active: true, opening_date: "2026-09-26", revision: 2,
  bank_code: "001", bank_name: "Banco do Brasil", agency: null, account_number: null, account_digit: null, account_type: "checking",
  holder_name: null, holder_document: null, pix_key: null, opening_balance_cents: 0 });

function store(): PaymentStore {
  return {
    financeReady: async () => true,
    account: async () => world.account,
    openBatches: async () => world.batches,
    bankCredits: async () => world.bank,
    syncedReceipts: async () => world.synced,
    receipts: async keys => new Map([...world.receipts].filter(([key]) => keys.includes(key))),
    charges: async ids => {
      const grouped = new Map<string, StayCharge[]>();
      for (const charge of world.charges) if (ids.includes(charge.reservationExternalId))
        grouped.set(charge.reservationExternalId, [...(grouped.get(charge.reservationExternalId) ?? []), structuredClone(charge)]);
      return grouped;
    },
    prepareCharge: async snapshot => {
      world.calls.push(`prepare:${snapshot.reservation_reference}`);
      if (!world.charges.some(charge => charge.reservationExternalId === snapshot.reservation_external_id))
        world.charges.push({ id: `charge-${snapshot.reservation_reference}`, reservationExternalId: snapshot.reservation_external_id,
          reservationReference: snapshot.reservation_reference, listingName: snapshot.listing_name, kind: "lodging", description: "", collectionMode: "direct",
          amountCents: snapshot.amount_cents, distributedCents: 0, competenceDate: snapshot.competence_date, sourceVersion: null, source: "stays", status: "active", revision: 1 });
    },
    createReceipt: async (externalId, receipt) => {
      world.calls.push(`receipt:${receipt.paymentId}`);
      world.created.push(receipt);
      world.synced.push({ reservationExternalId: externalId, reference: externalId === "res-direta" ? "QA01" : externalId, checkOutDate: "2026-10-04",
        sourceKey: receipt.sourceKey, amountCents: receipt.amountCents, effectiveDate: receipt.date! });
      world.receipts.set(receipt.sourceKey, { sourceKey: receipt.sourceKey, amountCents: receipt.amountCents, effectiveDate: receipt.date!, status: "unmatched" });
      for (const item of receipt.items) world.charges.find(charge => charge.id === item.chargeId)!.distributedCents += item.amountCents;
    },
    receiveBatch: async (batch, credit) => {
      if (world.failReceive) throw new Error(world.failReceive);
      world.calls.push(`receive:${batch.title}:${credit.id}:${credit.postedOn}`);
      world.batches = world.batches.filter(entry => entry.id !== batch.id);
    },
    moveOpening: async (_account, date) => { world.calls.push(`opening:${date}`); world.account = { ...world.account, opening_date: date, revision: world.account.revision + 1 }; },
  };
}

const direct = reservation("res-direta", "QA01");
const cancelled = reservation("res-cancelada", "QA02", { type: "canceled" });
const ota = reservation("res-ota", "QA03", { partner: { name: "API booking.com" } });

function deps(reservations = [direct, cancelled, ota]): PaymentSyncDeps {
  return {
    source: async () => ({ state: "connected", complete: true, window: { from: "2026-01-01", to: "2099-12-31" }, syncedAt: "2026-12-03T09:00:00Z",
      listings: [{ externalId: "suite", internalName: "Suíte Sintética" }] as never, reservations, metrics: {} as never }),
    stays: () => ({
      providers: async () => [{ externalId: "prov-bb", kind: "bank", label: "Banco do brasil" }],
      payments: async reference => {
        world.inflight += 1; world.maxInflight = Math.max(world.maxInflight, world.inflight);
        await new Promise(resolve => setTimeout(resolve, 1));
        world.inflight -= 1;
        world.calls.push(`read:${reference}`);
        return { payments: world.payments.get(reference) ?? [], rejectedCount: 0 };
      },
    }),
    store: async () => store(),
    priceBooks: async () => ({ state: "connected", books: new Map() }),
  };
}

beforeEach(() => {
  world = { account: account(), receipts: new Map(), charges: [], calls: [], inflight: 0, maxInflight: 0, created: [], synced: [],
    bank: { credits: [{ id: "credito-1", postedOn: "2026-10-09", amountCents: 25_000, category: null }], until: "2026-12-02" },
    batches: [{ id: "lote-1", version: 7, title: "Booking · sintético", channel: "booking",
      items: [{ chargeId: "ota-charge", reference: "QA03", netCents: 25_000, commissionConfirmed: true }] }],
    payments: new Map<string, readonly StaysPayment[]>([
      ["QA01", [pay({ externalId: "parcela-1" }), pay({ externalId: "parcela-2", expirationDate: "2026-09-20" })]],
      ["QA02", [pay({ externalId: "pago-cancelada", amountCents: 5_000 })]],
      ["QA03", [pay({ externalId: "repasse", readOnly: true, status: "completed", amountCents: 30_000, paymentDate: "2026-10-12", expirationDate: "2026-10-12" }),
        pay({ externalId: "taxa", readOnly: true, type: "debit", status: "completed", amountCents: 5_000, name: "res. fee", paymentDate: "2026-10-12" })]],
    ]) };
});

const now = new Date("2026-12-03T12:00:00Z");

describe("sincronização de pagamentos da Stays", () => {
  it("simulação calcula tudo e não grava nada", async () => {
    const result = await syncStaysPayments({ dryRun: true, now }, deps());
    expect(result).toMatchObject({ state: "ready", simulacao: true, conta: "Conta Principal",
      abertura: { atual: "2026-09-26", nova: "2026-09-10", alterada: false },
      lotes: { baixados: 1, valorCents: 25_000 }, pagamentos: { registrados: 2, valorCents: 30_000, jaRegistrados: 0 } });
    if (result.state !== "ready") throw new Error("unreachable");
    expect(result.plano.lotes).toEqual([{ lote: "Booking · sintético", itens: 1, valorCents: 25_000, data: "2026-10-09", pelototal: false }]);
    expect(result.plano.pagamentos).toEqual([
      { reserva: "QA01", valorCents: 15_000, data: "2026-09-10", forma: "Transferência" },
      { reserva: "QA01", valorCents: 15_000, data: "2026-09-20", forma: "Transferência" }]);
    expect(result.conferencia).toEqual([{ referencia: "QA02", motivo: expect.stringContaining("Reserva cancelada") }]);
    expect(world.calls.filter(call => !call.startsWith("read:"))).toEqual([]);
    expect(result.resumo).toContain("Simulação: nada foi gravado.");
  });

  it("grava na Conta Principal, antecipa a abertura antes, e rodar de novo não duplica nada", async () => {
    const first = await syncStaysPayments({ dryRun: false, now }, deps());
    expect(first).toMatchObject({ state: "ready", abertura: { alterada: true }, lotes: { baixados: 1 }, pagamentos: { registrados: 2, valorCents: 30_000 } });
    const writes = world.calls.filter(call => !call.startsWith("read:"));
    expect(writes).toEqual(["opening:2026-09-10", "receive:Booking · sintético:credito-1:2026-10-09", "prepare:QA01", "receipt:parcela-1", "receipt:parcela-2"]);
    expect(world.created.map(receipt => receipt.requestKey)).toEqual([paymentRequestKey("parcela-1"), paymentRequestKey("parcela-2")]);
    expect(world.created[0]).toMatchObject({ method: "bank_transfer", date: "2026-09-10", items: [{ chargeId: "charge-QA01", amountCents: 15_000, revision: 1 }] });

    world.calls = [];
    const second = await syncStaysPayments({ dryRun: false, now }, deps());
    expect(second).toMatchObject({ state: "ready", abertura: null, lotes: { baixados: 0 }, pagamentos: { registrados: 0, jaRegistrados: 0 } });
    // Nada gravado de novo; a reserva direta já está toda distribuída e nem é lida de novo na Stays.
    expect(world.calls.filter(call => !call.startsWith("read:"))).toEqual([]);
    expect(world.calls).not.toContain("read:QA01");
  });

  it("lote concluído na Stays sem crédito no banco não recebe baixa e vai para a conferência", async () => {
    world.bank = { credits: [{ id: "outro", postedOn: "2026-10-09", amountCents: 24_999, category: null }], until: "2026-12-02" };
    const result = await syncStaysPayments({ dryRun: false, now }, deps());
    if (result.state !== "ready") throw new Error("unreachable");
    expect(world.calls.filter(call => call.startsWith("receive:"))).toEqual([]);
    expect(result.lotes).toMatchObject({ baixados: 0, paraConferir: 1 });
    expect(result.conferencia).toContainEqual({ referencia: "Lote Booking · sintético", motivo: expect.stringContaining("não há crédito desse valor no extrato") });
    expect(result.pagamentos.registrados).toBe(2);
  });

  it("falha na baixa de um lote vai para a conferência e não impede os pagamentos", async () => {
    world.failReceive = "BATCH_CONFLICT";
    const result = await syncStaysPayments({ dryRun: false, now }, deps());
    if (result.state !== "ready") throw new Error("unreachable");
    expect(result.lotes.baixados).toBe(0);
    expect(result.conferencia).toContainEqual({ referencia: "Lote Booking · sintético", motivo: expect.stringContaining("O lote mudou durante a sincronização") });
    expect(result.pagamentos.registrados).toBe(2);
  });

  it("lê no máximo 5 reservas ao mesmo tempo e para de começar trabalho novo quando o tempo acaba", async () => {
    world.batches = Array.from({ length: 12 }, (_, index) => ({ id: `l${index}`, version: 1, title: `L${index}`, channel: "booking",
      items: [{ chargeId: `c${index}`, reference: `QB${index}`, netCents: 100, commissionConfirmed: true }] }));
    await syncStaysPayments({ dryRun: true, now }, deps());
    expect(world.maxInflight).toBeLessThanOrEqual(5);
    world.calls = [];
    const late = await syncStaysPayments({ dryRun: false, now, deadlineMs: Date.now() - 1 }, deps());
    expect(late).toMatchObject({ state: "ready", incompleto: true, lotes: { baixados: 0 }, pagamentos: { registrados: 0 } });
    expect(world.calls).toEqual([]);
  });

  it("sem a Conta Principal ativa de banco, não lê nada nem grava", async () => {
    world.account = { ...world.account, kind: "cash" };
    expect(await syncStaysPayments({ dryRun: false, now }, deps())).toMatchObject({ state: "unavailable", motivo: expect.stringContaining("Conta Principal") });
    expect(world.calls).toEqual([]);
  });

  it("lote com baixa estornada à mão não é baixado de novo e vai para a conferência", async () => {
    world.batches[0]!.reversedByHand = true;
    const result = await syncStaysPayments({ dryRun: false, now }, deps());
    if (result.state !== "ready") throw new Error("unreachable");
    expect(world.calls.filter(call => call.startsWith("receive:"))).toEqual([]);
    expect(result.conferencia).toContainEqual({ referencia: "Lote Booking · sintético", motivo: expect.stringContaining("estornada à mão") });
    expect(result.lotes).toMatchObject({ baixados: 0, paraConferir: 1 });
  });

  it("crédito à mão em OTA com checkout antigo entra quando cabe nos extras (sem o corte de 60 dias)", async () => {
    const old = reservation("res-ota-antiga", "QA04", { partner: { name: "API booking.com" }, checkInDate: "2026-02-20", checkOutDate: "2026-03-01",
      price: { currency: "BRL", _f_total: 1_000, hostingDetails: { _f_total: 920 }, extrasDetails: { _f_total: 80 } }, stats: { _f_totalPaid: 1_000 } });
    world.payments.set("QA04", [pay({ externalId: "extra-antigo", amountCents: 8_000, status: "completed", paymentDate: "2026-03-01" })]);
    world.batches = [];
    const result = await syncStaysPayments({ dryRun: true, now }, deps([old]));
    if (result.state !== "ready") throw new Error("unreachable");
    expect(result.plano.pagamentos).toEqual([{ reserva: "QA04", valorCents: 8_000, data: "2026-03-01", forma: "Transferência" }]);
    // OTA antiga sem extras a receber não é lida (não pesa na Stays todo dia).
    const noExtras = reservation("res-ota-sem-extras", "QA05", { partner: { name: "API booking.com" }, checkInDate: "2026-02-20", checkOutDate: "2026-03-01" });
    world.calls = [];
    await syncStaysPayments({ dryRun: true, now }, deps([noExtras]));
    expect(world.calls).not.toContain("read:QA05");
  });

  it("reserva cancelada depois de registrada e pagamento apagado na Stays vão para a conferência, sem gravar nada", async () => {
    await syncStaysPayments({ dryRun: false, now }, deps());
    expect(world.created).toHaveLength(2);
    // A recepção apagou a segunda parcela pendente: o pago na Stays cai abaixo do distribuído e a reserva é lida de novo.
    world.payments.set("QA01", [pay({ externalId: "parcela-1" })]);
    const lessPaid = reservation("res-direta", "QA01", { stats: { _f_totalPaid: 150 } });
    world.synced.push({ reservationExternalId: "res-cancelada", reference: "QA02", checkOutDate: "2026-10-04", sourceKey: paymentSourceKey("pago-antes"),
      amountCents: 5_000, effectiveDate: "2026-09-10" });
    world.calls = [];
    const result = await syncStaysPayments({ dryRun: false, now }, deps([lessPaid, cancelled, ota]));
    if (result.state !== "ready") throw new Error("unreachable");
    expect(world.calls).toContain("read:QA01");
    expect(world.calls.filter(call => !call.startsWith("read:"))).toEqual([]);
    expect(result.conferencia).toContainEqual({ referencia: "QA01", motivo: expect.stringMatching(/R\$ 150,00 em 2026-09-20.*não está mais ativo na Stays/) });
    expect(result.conferencia).toContainEqual({ referencia: "QA02", motivo: expect.stringContaining("Reserva cancelada com 1 entrada(s) registrada(s)") });
  });

  it("duas gravações ao mesmo tempo na mesma instância: a segunda não roda", async () => {
    const [first, second] = await Promise.all([syncStaysPayments({ dryRun: false, now }, deps()), syncStaysPayments({ dryRun: false, now }, deps())]);
    expect(first.state).toBe("ready");
    expect(second).toMatchObject({ state: "unavailable", motivo: expect.stringContaining("Já há uma sincronização gravando") });
    expect(world.created).toHaveLength(2);
    // Simulação nunca é barrada.
    expect((await syncStaysPayments({ dryRun: true, now }, deps())).state).toBe("ready");
  });

  it("a resposta não leva nome de hóspede nem dado pessoal", async () => {
    const result = await syncStaysPayments({ dryRun: true, now }, deps());
    expect(JSON.stringify(result)).not.toContain(GUEST);
  });
});

describe("gravação no banco (chamadas às funções existentes)", () => {
  it("usa create_reservation_financial_receipt, receive_ota_batch_from_bank e save_financial_account com chaves determinísticas", async () => {
    const rpc = vi.fn(async (name: string) => ({ data: name === "save_financial_account" ? "conta-bb" : "id-sintetico", error: null }));
    const gestao = { rpc, from: vi.fn() } as unknown as Parameters<typeof supabasePaymentStore>[0];
    const db = supabasePaymentStore(gestao, "propriedade");
    await db.createReceipt("res-direta", { paymentId: "pg-1", requestKey: paymentRequestKey("pg-1"), sourceKey: "", amountCents: 1_000, date: "2026-09-10",
      method: "other", cash: true, description: "Dinheiro (Stays)", items: [{ chargeId: "c1", amountCents: 1_000, revision: 3 }] });
    await db.receiveBatch({ id: "lote-1", version: 7, title: "L", channel: "booking", items: [] }, { id: "credito-1", postedOn: "2026-10-12", amountCents: 1_000, category: null }, "conta-bb");
    await db.moveOpening(account(), "2025-09-01");
    expect(rpc.mock.calls[0]).toEqual(["create_reservation_financial_receipt", { target_property: "propriedade", reservation_external_id_text: "res-direta",
      request_key: paymentRequestKey("pg-1"), receipt_data: { effective_date: "2026-09-10", amount_cents: 1_000, method: "other", financial_account: "Conta Principal",
        description: "Dinheiro (Stays)" }, desired_items: [{ charge_id: "c1", amount_cents: 1_000, revision: 3 }], actor_name: "Sistema Vila Corada" }]);
    expect(rpc.mock.calls[1]).toEqual(["receive_ota_batch_from_bank", expect.objectContaining({ target_batch: "lote-1", expected_version: 7,
      request_key: batchReceiveKey("lote-1", 7), target_account: "conta-bb", target_entry: "credito-1" })]);
    expect(rpc.mock.calls[2]).toEqual(["save_financial_account", expect.objectContaining({ target_account: "conta-bb", expected_revision: 2,
      payload: expect.objectContaining({ name: "Conta Principal", kind: "bank", opening_date: "2025-09-01", opening_balance_cents: 0, active: true }) })]);
  });
  it("erro do banco sobe com o código para virar motivo legível", async () => {
    const gestao = { rpc: vi.fn(async () => ({ data: null, error: { message: "RECEIPT_BEFORE_OPENING_DATE" } })) } as unknown as Parameters<typeof supabasePaymentStore>[0];
    await expect(supabasePaymentStore(gestao, "p").receiveBatch({ id: "l", version: 1, title: "L", channel: "booking", items: [] }, { id: "c", postedOn: "2026-01-01", amountCents: 1, category: null }, "conta-bb"))
      .rejects.toThrow("RECEIPT_BEFORE_OPENING_DATE");
  });
});

describe("leituras no banco para a conferência", () => {
  // Cliente falso do supabase-js: cada from() devolve as linhas da tabela e registra os filtros usados.
  function fakeClient(tables: Record<string, unknown[]>) {
    const filters: string[] = [];
    const from = (table: string) => {
      const builder = {
        select: () => builder, order: () => builder, range: () => builder,
        eq: (column: string, value: unknown) => { filters.push(`${table}.${column}=${String(value)}`); return builder; },
        in: () => builder,
        then: (resolve: (value: { data: unknown[]; error: null }) => unknown) => resolve({ data: tables[table] ?? [], error: null }),
      };
      return builder;
    };
    return { client: { from } as unknown as Parameters<typeof supabasePaymentStore>[0], filters };
  }

  it("marca o lote estornado à mão pelo histórico ('reverse')", async () => {
    const { client, filters } = fakeClient({
      ota_settlement_batches: [{ id: "l1", version: 3, title: "A", channel: "booking", items: [] }, { id: "l2", version: 1, title: "B", channel: "booking", items: [] }],
      ota_settlement_history: [{ batch_id: "l1" }],
    });
    const batches = await supabasePaymentStore(client, "p").openBatches();
    expect(batches.map(batch => [batch.id, batch.reversedByHand])).toEqual([["l1", true], ["l2", false]]);
    expect(filters).toContain("ota_settlement_history.action=reverse");
  });

  it("lê só as entradas gravadas pela sincronização (ator e chave v5), ativas e de cobrança da Stays", async () => {
    const receipt = (key: string, status = "unmatched") => ({ source_key: key, amount_cents: "150000", effective_date: "2026-12-03", status });
    const charge = (source = "stays") => ({ reservation_external_id: "res-1", reservation_reference: "QA20", competence_date: "2026-10-04", source });
    const { client, filters } = fakeClient({ receipt_distributions: [
      { id: "d1", receipt: receipt(paymentSourceKey("pg-1")), charge: charge() },
      { id: "d2", receipt: [receipt(paymentSourceKey("pg-2"))], charge: [charge()] },
      { id: "d3", receipt: receipt("manual:3b241101-e2bb-4255-8caf-4136c566a962"), charge: charge() },
      { id: "d4", receipt: receipt(paymentSourceKey("pg-3"), "cancelled"), charge: charge() },
      { id: "d5", receipt: receipt(paymentSourceKey("pg-4")), charge: charge("consumption") },
    ] });
    const found = await supabasePaymentStore(client, "p").syncedReceipts();
    expect(found).toEqual([
      { reservationExternalId: "res-1", reference: "QA20", checkOutDate: "2026-10-04", sourceKey: paymentSourceKey("pg-1"), amountCents: 150_000, effectiveDate: "2026-12-03" },
      { reservationExternalId: "res-1", reference: "QA20", checkOutDate: "2026-10-04", sourceKey: paymentSourceKey("pg-2"), amountCents: 150_000, effectiveDate: "2026-12-03" },
    ]);
    expect(filters).toEqual(expect.arrayContaining(["receipt_distributions.status=active", "receipt_distributions.created_by=Sistema Vila Corada"]));
  });
});

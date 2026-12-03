import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("@/gestao/lib/integrations/stays/stays-hospitality.server", () => ({ getStaysHospitalitySnapshot: vi.fn() }));
vi.mock("./reservation-pricing.server", () => ({ listPriceBooks: vi.fn() }));

import { parseStaysReservations, type StaysPayment } from "@/gestao/lib/integrations/stays/stays-contract";
import type { StayCharge } from "./receipt-distributions";
import { batchReceiveKey, paymentRequestKey, type BatchForSync, type ExistingReceipt, type PlannedReceipt } from "./stays-payment-sync";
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
  failReceive?: string;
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
      world.receipts.set(receipt.sourceKey, { sourceKey: receipt.sourceKey, amountCents: receipt.amountCents, effectiveDate: receipt.date!, status: "unmatched" });
      for (const item of receipt.items) world.charges.find(charge => charge.id === item.chargeId)!.distributedCents += item.amountCents;
    },
    receiveBatch: async (batch, date) => {
      if (world.failReceive) throw new Error(world.failReceive);
      world.calls.push(`receive:${batch.title}:${date}`);
      world.batches = world.batches.filter(entry => entry.id !== batch.id);
    },
    moveOpening: async (_account, date) => { world.calls.push(`opening:${date}`); world.account = { ...world.account, opening_date: date, revision: world.account.revision + 1 }; },
  };
}

const direct = reservation("res-direta", "QA01");
const cancelled = reservation("res-cancelada", "QA02", { type: "canceled" });
const ota = reservation("res-ota", "QA03", { partner: { name: "API booking.com" } });

function deps(): PaymentSyncDeps {
  return {
    source: async () => ({ state: "connected", complete: true, window: { from: "2026-01-01", to: "2099-12-31" }, syncedAt: "2026-12-03T09:00:00Z",
      listings: [{ externalId: "suite", internalName: "Suíte Sintética" }] as never, reservations: [direct, cancelled, ota], metrics: {} as never }),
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
  world = { account: account(), receipts: new Map(), charges: [], calls: [], inflight: 0, maxInflight: 0, created: [],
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
    expect(result.plano.lotes).toEqual([{ lote: "Booking · sintético", itens: 1, valorCents: 25_000, data: "2026-10-12", pelototal: false }]);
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
    expect(writes).toEqual(["opening:2026-09-10", "receive:Booking · sintético:2026-10-12", "prepare:QA01", "receipt:parcela-1", "receipt:parcela-2"]);
    expect(world.created.map(receipt => receipt.requestKey)).toEqual([paymentRequestKey("parcela-1"), paymentRequestKey("parcela-2")]);
    expect(world.created[0]).toMatchObject({ method: "bank_transfer", date: "2026-09-10", items: [{ chargeId: "charge-QA01", amountCents: 15_000, revision: 1 }] });

    world.calls = [];
    const second = await syncStaysPayments({ dryRun: false, now }, deps());
    expect(second).toMatchObject({ state: "ready", abertura: null, lotes: { baixados: 0 }, pagamentos: { registrados: 0, jaRegistrados: 0 } });
    // Nada gravado de novo; a reserva direta já está toda distribuída e nem é lida de novo na Stays.
    expect(world.calls.filter(call => !call.startsWith("read:"))).toEqual([]);
    expect(world.calls).not.toContain("read:QA01");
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

  it("a resposta não leva nome de hóspede nem dado pessoal", async () => {
    const result = await syncStaysPayments({ dryRun: true, now }, deps());
    expect(JSON.stringify(result)).not.toContain(GUEST);
  });
});

describe("gravação no banco (chamadas às funções existentes)", () => {
  it("usa create_reservation_financial_receipt, mutate_ota_batch_reviewed 'receive' e save_financial_account com chaves determinísticas", async () => {
    const rpc = vi.fn(async (name: string) => ({ data: name === "save_financial_account" ? "conta-bb" : "id-sintetico", error: null }));
    const gestao = { rpc, from: vi.fn() } as unknown as Parameters<typeof supabasePaymentStore>[0];
    const db = supabasePaymentStore(gestao, "propriedade");
    await db.createReceipt("res-direta", { paymentId: "pg-1", requestKey: paymentRequestKey("pg-1"), sourceKey: "", amountCents: 1_000, date: "2026-09-10",
      method: "other", cash: true, description: "Dinheiro (Stays)", items: [{ chargeId: "c1", amountCents: 1_000, revision: 3 }] });
    await db.receiveBatch({ id: "lote-1", version: 7, title: "L", channel: "booking", items: [] }, "2026-10-12");
    await db.moveOpening(account(), "2025-09-01");
    expect(rpc.mock.calls[0]).toEqual(["create_reservation_financial_receipt", { target_property: "propriedade", reservation_external_id_text: "res-direta",
      request_key: paymentRequestKey("pg-1"), receipt_data: { effective_date: "2026-09-10", amount_cents: 1_000, method: "other", financial_account: "Conta Principal",
        description: "Dinheiro (Stays)" }, desired_items: [{ charge_id: "c1", amount_cents: 1_000, revision: 3 }], actor_name: "Sistema Vila Corada" }]);
    expect(rpc.mock.calls[1]).toEqual(["mutate_ota_batch_reviewed", expect.objectContaining({ target_batch: "lote-1", expected_version: 7,
      request_key: batchReceiveKey("lote-1", 7), action_name: "receive", payload: { effective_date: "2026-10-12", account: "Conta Principal", receipt_id: null } })]);
    expect(rpc.mock.calls[2]).toEqual(["save_financial_account", expect.objectContaining({ target_account: "conta-bb", expected_revision: 2,
      payload: expect.objectContaining({ name: "Conta Principal", kind: "bank", opening_date: "2025-09-01", opening_balance_cents: 0, active: true }) })]);
  });
  it("erro do banco sobe com o código para virar motivo legível", async () => {
    const gestao = { rpc: vi.fn(async () => ({ data: null, error: { message: "RECEIPT_BEFORE_OPENING_DATE" } })) } as unknown as Parameters<typeof supabasePaymentStore>[0];
    await expect(supabasePaymentStore(gestao, "p").receiveBatch({ id: "l", version: 1, title: "L", channel: "booking", items: [] }, "2026-01-01"))
      .rejects.toThrow("RECEIPT_BEFORE_OPENING_DATE");
  });
});

import { describe, expect, it } from "vitest";
import { noteCharges, notePayment, notePaymentTotals } from "./note-payment-state";
import type { ReservationReceiptLink } from "./reservation-receipt-state";

const account = "00000000-0000-4000-8000-00000000000a", other = "00000000-0000-4000-8000-00000000000b";
type Charge = Parameters<typeof notePayment>[0][number];
const charge = (over: Partial<Charge>): Charge => ({ id: "l", kind: "lodging", source: "stays", sourceKey: "stays:1", status: "active", collectionMode: "direct", amountCents: 100_000, ...over });
const link = (over: Partial<ReservationReceiptLink> = {}): ReservationReceiptLink => ({ receiptId: "r", code: "REC-1", cents: 100_000, method: "pix", accountKind: "bank", matched: false, ...over });
const links = (entries: Record<string, ReservationReceiptLink[]>) => new Map(Object.entries(entries));
const ota = (over: object = {}) => charge({ collectionMode: "ota", settlement: { batchId: "b", title: "Lote", status: "received", channel: "booking", sourceCents: 100_000, grossCents: 100_000,
  commissionCents: 15_000, issCents: 0, netCents: 85_000, commissionConfirmed: true, ...over } });

describe("cobranças de cada nota", () => {
  const charges = [charge({}), charge({ id: "e", kind: "extra" }), charge({ id: "c1", kind: "consumption", source: "consumption_api", sourceKey: `consumption-account:${account}` }),
    charge({ id: "c2", kind: "consumption", source: "consumption_api", sourceKey: `consumption-account:${other}` }), charge({ id: "x", kind: "extra", status: "cancelled" })];
  it("hospedagem leva diárias e extras; consumo, só a conta dela", () => {
    expect(noteCharges({ kind: "nfse" }, charges).map(item => item.id)).toEqual(["l", "e"]);
    expect(noteCharges({ kind: "nfse", includesConsumption: true }, charges).map(item => item.id)).toEqual(["l", "e", "c1", "c2"]);
    expect(noteCharges({ kind: "nfce", accountId: account.toUpperCase() }, charges).map(item => item.id)).toEqual(["c1"]);
    expect(noteCharges({ kind: "nfce", accountId: null }, charges)).toEqual([]);
  });
});

describe("pagamento da nota", () => {
  it("conciliado só com tudo recebido e tudo no extrato ou fora do banco", () => {
    expect(notePayment([charge({})], links({ l: [link({ matched: true })] }))).toMatchObject({ state: "reconciled", offBank: false });
    expect(notePayment([charge({})], links({ l: [link({ method: "cash" })] }))).toMatchObject({ state: "reconciled", offBank: true });
    expect(notePayment([charge({})], links({ l: [link({ accountKind: "other" })] }))).toMatchObject({ state: "reconciled", offBank: true });
  });
  it("parte conciliada: falta extrato de um recebimento ou falta receber", () => {
    expect(notePayment([charge({})], links({ l: [link({ cents: 60_000, matched: true }), link({ receiptId: "s", code: "REC-2", cents: 40_000 })] })))
      .toMatchObject({ state: "partial", reconciledCents: 60_000, receivedCents: 100_000, missingCodes: ["REC-2"] });
    expect(notePayment([charge({})], links({ l: [link({ cents: 60_000, matched: true })] }))).toMatchObject({ state: "partial", missingCodes: [] });
  });
  it("a conciliar e sem recebimento", () => {
    expect(notePayment([charge({})], links({ l: [link()] }))).toMatchObject({ state: "pending", missingCodes: ["REC-1"] });
    expect(notePayment([charge({})], links({}))).toMatchObject({ state: "none", noCharge: false });
    expect(notePayment([], links({}))).toMatchObject({ state: "none", noCharge: true });
  });
  it("cartão fica a conciliar, mas não manda procurar no extrato", () => {
    expect(notePayment([charge({})], links({ l: [link({ method: "credit_card", accountKind: "card" })] }))).toMatchObject({ state: "pending", waitingCard: true, missingCodes: [] });
  });
  it("OTA vale o líquido do lote, e só com a comissão definida", () => {
    expect(notePayment([ota()], links({ l: [link({ cents: 85_000, matched: true })] }))).toMatchObject({ state: "reconciled", expectedCents: 85_000, ota: true });
    expect(notePayment([ota({ commissionConfirmed: false })], links({ l: [link({ cents: 85_000, matched: true })] }))).toMatchObject({ state: "partial", expectedCents: null });
    expect(notePayment([charge({ collectionMode: "ota" })], links({}))).toMatchObject({ state: "none", expectedCents: null, ota: true });
    expect(notePayment([ota(), charge({ id: "e", kind: "extra", amountCents: 5_000 })], links({ l: [link({ cents: 85_000, matched: true })] }))).toMatchObject({ state: "partial", expectedCents: 90_000 });
  });
  it("conta as notas por situação, sem as que não se aplicam", () => {
    const paid = notePayment([charge({})], links({ l: [link({ matched: true })] }));
    expect(notePaymentTotals([paid, null, undefined, notePayment([charge({})], links({}))])).toEqual({ reconciled: 1, partial: 0, pending: 0, none: 1, total: 2 });
  });
});

import { describe, expect, it } from "vitest";
import type { StaysPayment } from "@/gestao/lib/integrations/stays/stays-contract";
import { parseStaysReservations } from "@/gestao/lib/integrations/stays/stays-contract";
import {
  CASH_DESCRIPTION, batchReceiveKey, checkOtaItem, decideBatch, directCredits, money, paymentEffectiveDate, paymentMethod,
  paymentRequestKey, planDirectReservation, providerIndex, simulatedStaysCharges, uuidV5, type BatchForSync, type ExistingReceipt,
} from "./stays-payment-sync";

// Dados sintéticos. Nenhum valor, código ou nome aqui vem da Stays real.
const pay = (overrides: Partial<StaysPayment> & { externalId: string }): StaysPayment => ({
  providerId: null, type: "credit", status: "completed", amountCents: 10_000, expirationDate: "2026-10-01", paymentDate: "2026-10-01",
  competenceDate: null, name: null, description: null, feeCents: null, readOnly: false, ...overrides,
});
const providers = providerIndex([
  { externalId: "prov-bb", kind: "bank", label: "Banco do brasil" },
  { externalId: "prov-pix", kind: "bank", label: "Conta Sintética Pix" },
  { externalId: "prov-santander", kind: "bank", label: "Fulano Santander" },
  { externalId: "prov-user", kind: "user", label: "Recepção" },
  { externalId: "prov-cielo", kind: "cielo", label: "Cielo Crédito" },
  { externalId: "prov-virtual", kind: "bank", label: "Virtual bank" },
]);

describe("chaves determinísticas", () => {
  it("UUID v5 confere com o vetor da RFC 4122 e é estável", () => {
    expect(uuidV5("www.example.com", "6ba7b810-9dad-11d1-80b4-00c04fd430c8")).toBe("2ed6657d-e927-568b-95e1-2665a8aea6a2");
    expect(paymentRequestKey("pg-1")).toBe(paymentRequestKey("pg-1"));
    expect(paymentRequestKey("pg-1")).not.toBe(paymentRequestKey("pg-2"));
    expect(batchReceiveKey("lote", 3)).not.toBe(batchReceiveKey("lote", 4));
    expect(paymentRequestKey("pg-1")).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-5[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
  });
});

describe("forma e data da entrada", () => {
  it("segue a decisão do dono: dinheiro vira 'outro', Pix, banco e cartão", () => {
    expect(paymentMethod(pay({ externalId: "a", providerId: "prov-user" }), providers)).toEqual({ method: "other", cash: true });
    expect(paymentMethod(pay({ externalId: "b", providerId: "prov-bb", description: "pago em dinheiro" }), providers)).toEqual({ method: "other", cash: true });
    expect(paymentMethod(pay({ externalId: "c", providerId: "prov-bb", description: "pix do sinal" }), providers)).toEqual({ method: "pix", cash: false });
    expect(paymentMethod(pay({ externalId: "d", providerId: "prov-pix" }), providers)).toEqual({ method: "pix", cash: false });
    expect(paymentMethod(pay({ externalId: "e", providerId: "prov-bb" }), providers)).toEqual({ method: "bank_transfer", cash: false });
    expect(paymentMethod(pay({ externalId: "f", providerId: "prov-santander" }), providers)).toEqual({ method: "bank_transfer", cash: false });
    expect(paymentMethod(pay({ externalId: "g", description: "transferência" }), providers)).toEqual({ method: "bank_transfer", cash: false });
    expect(paymentMethod(pay({ externalId: "h", providerId: "prov-bb", description: "cartão de crédito" }), providers)).toEqual({ method: "other", cash: false });
    expect(paymentMethod(pay({ externalId: "i", providerId: "prov-cielo" }), providers)).toEqual({ method: "other", cash: false });
    expect(paymentMethod(pay({ externalId: "j", providerId: "prov-virtual" }), providers)).toEqual({ method: "other", cash: false });
    expect(paymentMethod(pay({ externalId: "k", providerId: "desconhecido" }), providers)).toEqual({ method: "other", cash: false });
  });
  it("usa a data do pagamento e, sem ela, o vencimento", () => {
    expect(paymentEffectiveDate({ paymentDate: "2026-10-05", expirationDate: "2026-10-01" })).toBe("2026-10-05");
    expect(paymentEffectiveDate({ paymentDate: null, expirationDate: "2026-10-01" })).toBe("2026-10-01");
    expect(paymentEffectiveDate({ paymentDate: "2026-02-30", expirationDate: null })).toBeNull();
  });
  it("formata dinheiro em reais", () => {
    expect(money(123456789)).toBe("R$ 1.234.567,89");
    expect(money(-1)).toBe("-R$ 0,01");
  });
});

describe("repasse OTA por reserva (seção 0 da simulação)", () => {
  const fee = (id: string, cents: number, status = "completed", date = "2026-11-04") =>
    pay({ externalId: id, type: "debit", amountCents: cents, readOnly: true, name: "res. fee", status, paymentDate: date, expirationDate: date });
  const gross = (id: string, cents: number, status = "completed", date = "2026-11-04", name: string | null = null) =>
    pay({ externalId: id, type: "credit", amountCents: cents, readOnly: true, name, status, paymentDate: date, expirationDate: date });

  it("bate por Σcrédito − Σdébito ou pelo crédito sem nome quando falta o crédito da taxa", () => {
    expect(checkOtaItem([gross("c", 10_000), fee("d", 1_500)], 8_500)).toEqual({ state: "pago", staysNetCents: 8_500, matches: true, dates: ["2026-11-04"] });
    // Débito da comissão sem crédito correspondente: o crédito sem nome já é o líquido.
    expect(checkOtaItem([gross("c", 8_500), fee("d", 1_500)], 8_500)).toMatchObject({ state: "pago", staysNetCents: 8_500, matches: true });
    expect(checkOtaItem([gross("c", 10_001), fee("d", 1_500)], 8_500)).toMatchObject({ state: "pago", staysNetCents: 8_501, matches: false });
  });
  it("não paga sem lançamento do canal ou com algum pendente; crédito lançado à mão não conta como repasse", () => {
    expect(checkOtaItem([pay({ externalId: "manual" })], 8_500)).toEqual({ state: "sem_repasse" });
    expect(checkOtaItem([gross("c", 10_000), fee("d", 1_500, "pending")], 8_500)).toEqual({ state: "pendente" });
  });

  const batch = (items: { reference: string; netCents: number; commissionConfirmed?: boolean }[]): BatchForSync => ({
    id: "lote-1", version: 4, title: "Booking · check-outs sintéticos", channel: "booking",
    items: items.map((item, index) => ({ chargeId: `c-${index}`, reference: item.reference, netCents: item.netCents, commissionConfirmed: item.commissionConfirmed ?? true })),
  });

  it("baixa quando todos os itens têm repasse concluído e o líquido bate, na data do último repasse", () => {
    const payments = new Map([
      ["QA01", [gross("a", 10_000, "completed", "2026-11-01"), fee("b", 1_000, "completed", "2026-11-01")]],
      ["QA02", [gross("c", 5_000, "completed", "2026-11-15")]],
    ]);
    expect(decideBatch(batch([{ reference: "QA01", netCents: 9_000 }, { reference: "QA02", netCents: 5_000 }]), payments))
      .toEqual({ decision: "receive", date: "2026-11-15", amountCents: 14_000, items: 2, viaTotal: false });
  });
  it("aceita créditos trocados entre itens quando o total do lote bate", () => {
    const payments = new Map([["QA01", [gross("a", 9_500)]], ["QA02", [gross("b", 4_500)]]]);
    expect(decideBatch(batch([{ reference: "QA01", netCents: 9_000 }, { reference: "QA02", netCents: 5_000 }]), payments))
      .toMatchObject({ decision: "receive", amountCents: 14_000, viaTotal: true });
  });
  it("divergente não baixa e vai para a conferência com o motivo", () => {
    const payments = new Map([["QA01", [gross("a", 8_970)]]]);
    const decision = decideBatch(batch([{ reference: "QA01", netCents: 9_000 }]), payments);
    expect(decision).toMatchObject({ decision: "review" });
    expect(decision.decision === "review" && decision.motivo).toContain("QA01 (Stays R$ 89,70, lote R$ 90,00)");
  });
  it("espera repasse pendente, sem repasse ou leitura que falhou; comissão não confirmada vai para conferência", () => {
    expect(decideBatch(batch([{ reference: "QA01", netCents: 9_000 }]), new Map([["QA01", [gross("a", 9_000, "pending")]]]))).toMatchObject({ decision: "wait" });
    expect(decideBatch(batch([{ reference: "QA01", netCents: 9_000 }]), new Map([["QA01", []]]))).toMatchObject({ decision: "wait" });
    expect(decideBatch(batch([{ reference: "QA01", netCents: 9_000 }]), new Map([["QA01", null]]))).toMatchObject({ decision: "wait" });
    expect(decideBatch(batch([{ reference: "QA01", netCents: 9_000, commissionConfirmed: false }]), new Map([["QA01", [gross("a", 9_000)]]])))
      .toMatchObject({ decision: "review" });
    expect(decideBatch(batch([]), new Map())).toEqual({ decision: "empty" });
  });
});

describe("pagamentos diretos", () => {
  const reservation = (overrides: Record<string, unknown> = {}) => parseStaysReservations([{ _id: "res-sintetica", id: "QA10", _idlisting: "suite", type: "booked",
    checkInDate: "2026-10-01", checkOutDate: "2026-10-04", guests: 2,
    price: { currency: "BRL", _f_total: 300, hostingDetails: { _f_total: 250 }, extrasDetails: { _f_total: 50 } }, stats: { _f_totalPaid: 300 }, ...overrides }])[0]!;

  it("cada parcela é uma entrada própria pelo _id, mesmo com o mesmo provedor (defeito 1 da E.2 não se repete)", () => {
    const { credits } = directCredits([
      pay({ externalId: "parcela-1", providerId: "prov-bb", amountCents: 15_000, paymentDate: null, expirationDate: "2026-09-10", status: "pending" }),
      pay({ externalId: "parcela-2", providerId: "prov-bb", amountCents: 15_000, paymentDate: null, expirationDate: "2026-09-20", status: "pending" }),
      pay({ externalId: "canal", readOnly: true, amountCents: 99 }),
      pay({ externalId: "cancelado", status: "canceled" }),
    ], providers);
    expect(credits.map(credit => credit.paymentId)).toEqual(["parcela-1", "parcela-2"]);
    expect(new Set(credits.map(credit => credit.requestKey)).size).toBe(2);
    expect(credits[0]).toMatchObject({ amountCents: 15_000, date: "2026-09-10", method: "bank_transfer", description: "Stays · pagamento cela-1" });
    expect(directCredits([pay({ externalId: "x", providerId: "prov-user" })], providers).credits[0]!.description).toBe(CASH_DESCRIPTION);
  });

  const plan = (overrides: Partial<Parameters<typeof planDirectReservation>[0]> = {}) => {
    const { credits } = directCredits([
      pay({ externalId: "p1", amountCents: 20_000, paymentDate: "2026-10-01", providerId: "prov-pix" }),
      pay({ externalId: "p2", amountCents: 10_000, paymentDate: null, expirationDate: "2026-10-03", status: "pending", providerId: "prov-bb" }),
    ], providers);
    const res = reservation();
    return planDirectReservation({ active: true, credits, manualDebits: 0, existing: new Map(), distributedDirectCents: 0,
      charges: simulatedStaysCharges(res, undefined, []), today: "2026-12-03", ...overrides });
  };

  it("planeja hospedagem e depois extras, pendente ou concluído, cada um com a sua data", () => {
    const result = plan();
    expect(result.review).toEqual([]);
    expect(result.write.map(item => [item.paymentId, item.date, item.method, item.items.map(line => [line.chargeId, line.amountCents])])).toEqual([
      ["p1", "2026-10-01", "pix", [["simulada-lodging", 20_000]]],
      ["p2", "2026-10-03", "bank_transfer", [["simulada-lodging", 5_000], ["simulada-extra", 5_000]]],
    ]);
  });
  it("rodar de novo não duplica: o que já está registrado é pulado", () => {
    const first = plan();
    const existing = new Map<string, ExistingReceipt>(first.write.map(item => [item.sourceKey,
      { sourceKey: item.sourceKey, amountCents: item.amountCents, effectiveDate: item.date!, status: "unmatched" }]));
    const again = plan({ existing, distributedDirectCents: 30_000 });
    expect(again.write).toEqual([]);
    expect(again.registered).toBe(2);
    expect(again.review).toEqual([]);
  });
  it("reserva cancelada não registra e vai para a conferência", () => {
    const result = plan({ active: false });
    expect(result.write).toEqual([]);
    expect(result.review[0]).toContain("Reserva cancelada");
  });
  it("não mistura com entrada lançada à mão nem força o que não cabe", () => {
    expect(plan({ distributedDirectCents: 5_000 }).review[0]).toContain("já tem entrada lançada fora da sincronização");
    const tight = planDirectReservation({ active: true, manualDebits: 0, existing: new Map(), distributedDirectCents: 0, today: "2026-12-03",
      credits: directCredits([pay({ externalId: "sobra", amountCents: 30_001 })], providers).credits,
      charges: simulatedStaysCharges(reservation(), undefined, []) });
    expect(tight.write).toEqual([]);
    expect(tight.review[0]).toContain("não cabe no saldo");
  });
  it("crédito com data futura espera o dia; débito lançado à mão trava a reserva", () => {
    expect(plan({ today: "2026-10-02" })).toMatchObject({ waiting: 1 });
    expect(plan({ manualDebits: 1 }).review[0]).toContain("débito");
  });
  it("pagamento que mudou na Stays depois de registrado não é alterado, só avisado", () => {
    const first = plan();
    const existing = new Map<string, ExistingReceipt>([[first.write[0]!.sourceKey,
      { sourceKey: first.write[0]!.sourceKey, amountCents: 19_000, effectiveDate: "2026-10-01", status: "unmatched" }]]);
    const result = plan({ existing, distributedDirectCents: 19_000 });
    expect(result.review[0]).toContain("mudou na Stays depois de registrado");
    expect(result.write.map(item => item.paymentId)).toEqual(["p2"]);
  });
  it("OTA só recebe crédito à mão nos extras; sem extras, vai para a conferência", () => {
    const ota = reservation({ partner: { name: "API booking.com" } });
    const charges = simulatedStaysCharges(ota, undefined, []);
    expect("charges" in charges && charges.charges.map(charge => [charge.kind, charge.collectionMode, charge.amountCents]))
      .toEqual([["lodging", "ota", 25_000], ["extra", "direct", 5_000]]);
    const result = planDirectReservation({ active: true, manualDebits: 0, existing: new Map(), distributedDirectCents: 0, today: "2026-12-03",
      credits: directCredits([pay({ externalId: "extra-pago", amountCents: 5_000 }), pay({ externalId: "a-mais", amountCents: 100, paymentDate: "2026-10-02" })], providers).credits, charges });
    expect(result.write.map(item => item.paymentId)).toEqual(["extra-pago"]);
    expect(result.review[0]).toContain("não cabe no saldo");
  });
  it("preço ajustado localmente com origem diferente vai para a conferência", () => {
    const res = reservation();
    const charges = simulatedStaysCharges(res, { items: [], totalCents: 30_000, revision: 1, sourceKey: "outra", sourceTotalCents: 30_000 }, []);
    expect(charges).toMatchObject({ motivo: expect.stringContaining("composição") });
  });
});

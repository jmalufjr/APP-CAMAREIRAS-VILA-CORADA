import { describe, expect, it } from "vitest";
import type { StaysPayment } from "@/gestao/lib/integrations/stays/stays-contract";
import { parseStaysReservations } from "@/gestao/lib/integrations/stays/stays-contract";
import {
  CASH_DESCRIPTION, auditSyncedReceipts, batchReceiveKey, checkOtaItem, decideBatch, directCredits, isSyncSourceKey, money, paymentEffectiveDate,
  paymentMethod, paymentRequestKey, paymentSourceKey, planDirectReservation, proveBatches, providerIndex, rotationDay, shouldReadPayments, simulatedStaysCharges, uuidV5,
  type BankCredit, type BatchForSync, type ExistingReceipt, type SyncedReceipt,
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
    expect(checkOtaItem([gross("c", 10_000), fee("d", 1_500)], 8_500)).toEqual({ state: "pago", staysNetCents: 8_500, matches: true, dates: ["2026-11-04"], unnamedCreditCents: 10_000 });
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
    expect(decision.decision === "review" && decision.motivo).toContain("QA01 (Stays R$ 89,70; lote R$ 90,00)");
  });
  it("quando nenhuma regra bate, a mensagem mostra também o crédito sem nome e a diferença real (caso de centavo)", () => {
    // Crédito sem nome 1 centavo acima do líquido e taxa lançada sem o crédito dela: Σ fica uma comissão abaixo.
    const payments = new Map([["QA01", [gross("a", 130_370), fee("b", 19_480)]]]);
    const decision = decideBatch(batch([{ reference: "QA01", netCents: 130_369 }]), payments);
    expect(decision.decision === "review" && decision.motivo)
      .toContain("QA01 (Stays R$ 1.108,90; crédito sem nome R$ 1.303,70, diferença R$ 0,01; lote R$ 1.303,69)");
  });
  it("lote com baixa estornada à mão não é baixado de novo, mesmo com o repasse batendo", () => {
    const payments = new Map([["QA01", [gross("a", 9_000)]]]);
    const decision = decideBatch({ ...batch([{ reference: "QA01", netCents: 9_000 }]), reversedByHand: true }, payments);
    expect(decision).toEqual({ decision: "review", motivo: expect.stringContaining("estornada à mão") });
    expect(decideBatch({ ...batch([{ reference: "QA01", netCents: 9_000 }]), reversedByHand: true }, new Map())).toMatchObject({ decision: "review" });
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

describe("prova do lote no extrato do banco", () => {
  const lot = (id: string, amountCents: number, channel = "booking", date = "2026-11-04") =>
    ({ batch: { id, version: 1, title: id, channel, items: [] } satisfies BatchForSync, date, amountCents });
  const credit = (id: string, amountCents: number, postedOn = "2026-11-03", category: string | null = null): BankCredit => ({ id, amountCents, postedOn, category });
  const bank = (credits: BankCredit[], until: string | null = "2026-12-14") => ({ credits, until });

  it("recebe só com um crédito do valor exato perto da data", () => {
    const exact = credit("c1", 14_000);
    expect(proveBatches([lot("a", 14_000)], bank([exact, credit("c2", 14_001)]))).toEqual([{ decision: "receive", credit: exact }]);
    expect(proveBatches([lot("a", 14_000)], bank([credit("c1", 14_000, "2026-11-03", "repasse_ota_pendente")]))[0]).toMatchObject({ decision: "receive" });
  });
  it("sem crédito não recebe, mesmo concluído na Stays", () => {
    const [proof] = proveBatches([lot("a", 14_000, "decolar")], bank([credit("c1", 13_999)]));
    expect(proof).toEqual({ decision: "review", motivo: expect.stringContaining("não há crédito desse valor no extrato do banco") });
  });
  it("espera quando o extrato importado ainda não chegou na data do repasse", () => {
    expect(proveBatches([lot("a", 14_000)], bank([], "2026-11-03"))[0]).toMatchObject({ decision: "wait" });
    expect(proveBatches([lot("a", 14_000)], bank([], null))[0]).toMatchObject({ decision: "wait" });
  });
  it("na dúvida confere à mão: dois créditos iguais, dois lotes no mesmo crédito ou data distante", () => {
    expect(proveBatches([lot("a", 14_000)], bank([credit("c1", 14_000), credit("c2", 14_000)]))[0]).toMatchObject({ decision: "review" });
    expect(proveBatches([lot("a", 14_000), lot("b", 14_000)], bank([credit("c1", 14_000)])).map(proof => proof.decision)).toEqual(["review", "review"]);
    expect(proveBatches([lot("a", 14_000)], bank([credit("c1", 14_000, "2026-09-01")]))[0]).toEqual({ decision: "review", motivo: expect.stringContaining("2026-09-01") });
  });
  it("crédito já classificado como outra coisa não prova o lote, e Expedia nunca sai sozinha", () => {
    expect(proveBatches([lot("a", 14_000)], bank([credit("c1", 14_000, "2026-11-03", "consumo_hospede")]))[0]).toMatchObject({ decision: "review" });
    expect(proveBatches([lot("a", 14_000, "expedia")], bank([credit("c1", 14_000)]))[0]).toEqual({ decision: "review", motivo: expect.stringContaining("Expedia") });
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
  it("pendente registrado pelo vencimento e pago noutro dia do mesmo mês não vira aviso; mudança de mês ou de valor vira", () => {
    const first = plan();
    const key = first.write[0]!.sourceKey;
    const at = (effectiveDate: string, amountCents = 20_000) => plan({ distributedDirectCents: amountCents,
      existing: new Map<string, ExistingReceipt>([[key, { sourceKey: key, amountCents, effectiveDate, status: "unmatched" }]]) }).review;
    expect(at("2026-10-20")).toEqual([]);
    expect(at("2026-09-30")[0]).toContain("mudou na Stays depois de registrado");
    expect(at("2026-10-01", 19_000)[0]).toContain("mudou na Stays depois de registrado");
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

describe("quais reservas ler na Stays", () => {
  const base = { reference: "QA20", originName: null as string | null, paidCents: 30_000, extrasCents: 0 as number | null, checkOutDate: "2026-10-04" };
  const read = (overrides: Partial<typeof base>, input: Partial<Parameters<typeof shouldReadPayments>[1]> = {}) =>
    shouldReadPayments({ ...base, ...overrides }, { distributedDirectCents: 0, hasSyncedReceipts: false, today: "2026-12-03", ...input });
  it("direta: lê quando o pago difere do distribuído (crédito novo ou crédito que sumiu da Stays)", () => {
    expect(read({})).toBe(true);
    expect(read({}, { distributedDirectCents: 30_000 })).toBe(false);
    expect(read({ paidCents: 10_000 }, { distributedDirectCents: 30_000 })).toBe(true);
    expect(read({ paidCents: 0 }, { distributedDirectCents: 30_000 })).toBe(true);
    expect(read({ paidCents: 0 })).toBe(false);
  });
  it("OTA: extras com saldo são lidos em qualquer data de checkout (créditos antigos não se perdem)", () => {
    const ota = { originName: "API booking.com", checkOutDate: "2026-03-01" };
    expect(read({ ...ota, extrasCents: 80_000 })).toBe(true);
    expect(read({ ...ota, extrasCents: 80_000 }, { distributedDirectCents: 80_000 })).toBe(false);
    // Fora do dia do rodízio (OTA antiga sem extras), não lê.
    const offDay = ["2026-12-03", "2026-12-04"].find(today => !read({ ...ota, extrasCents: 0 }, { today }))!;
    expect(read({ ...ota, extrasCents: 0 }, { today: offDay })).toBe(false);
    expect(read({ ...ota, extrasCents: 0, checkOutDate: "2026-10-04" })).toBe(true);
    expect(read({ ...ota, extrasCents: 0 }, { hasSyncedReceipts: true })).toBe(true);
    expect(read({ ...ota, paidCents: 0, extrasCents: 80_000 })).toBe(false);
  });
  it("OTA antiga sem extras é lida uma vez por semana, em rodízio pelo código (crédito à mão chega à conferência)", () => {
    const ota = { originName: "API expedia", extrasCents: 0, checkOutDate: "2026-03-26" };
    const week = ["2026-12-03", "2026-12-04", "2026-12-05", "2026-12-06", "2026-12-07", "2026-12-08", "2026-12-09"];
    for (const reference of ["HT01J", "IZ04J", "ME01J", "OI01J"]) {
      const days = week.filter(today => read({ ...ota, reference }, { today }));
      expect(days).toHaveLength(1);
      expect(read({ ...ota, reference }, { today: "2026-12-10" })).toBe(days[0] === "2026-12-03");
    }
    expect(rotationDay("HT01J")).toBe(rotationDay("HT01J"));
    expect(read({ ...ota, reference: "HT01J", paidCents: 0 }, { today: week.find(today => read({ ...ota, reference: "HT01J" }, { today }))! })).toBe(false);
  });
  it("canal não reconhecido nunca é lido aqui", () => {
    expect(read({ originName: "Canal Sintético Desconhecido" })).toBe(false);
  });
});

describe("conferência das entradas já gravadas pela sincronização", () => {
  const synced = (paymentId: string, overrides: Partial<SyncedReceipt> = {}): SyncedReceipt => ({ reservationExternalId: "res-1", reference: "QA20",
    checkOutDate: "2026-10-04", sourceKey: paymentSourceKey(paymentId), amountCents: 150_000, effectiveDate: "2026-12-03", ...overrides });
  const audit = (receipts: SyncedReceipt[], reservations: [string, { status: string; reference: string }][], payments: [string, StaysPayment[] | null][]) =>
    auditSyncedReceipts({ receipts, reservations: new Map(reservations) as never, payments: new Map(payments), providers, windowFrom: "2026-01-01" });

  it("reconhece só as chaves gravadas pela sincronização (UUID v5), nunca as da tela (v4)", () => {
    expect(isSyncSourceKey(paymentSourceKey("pg-1"))).toBe(true);
    expect(isSyncSourceKey("manual:3b241101-e2bb-4255-8caf-4136c566a962")).toBe(false);
    expect(isSyncSourceKey(`ota-batch:${paymentRequestKey("x")}`)).toBe(false);
  });
  it("reserva cancelada depois da entrada vai para a conferência (pendente de R$ 1.500 que entrou e depois foi cancelada)", () => {
    const result = audit([synced("pg-1"), synced("pg-1")], [["res-1", { status: "canceled", reference: "QA20" }]], []);
    expect(result).toEqual([{ referencia: "QA20", motivo: expect.stringContaining("Reserva cancelada com 1 entrada(s) registrada(s) pela sincronização (R$ 1.500,00") }]);
    expect(result[0]!.motivo).toContain("Nada foi alterado");
  });
  it("reserva que sumiu da listagem dentro da janela vai para a conferência; fora da janela é normal", () => {
    expect(audit([synced("pg-1")], [], [])[0]!.motivo).toContain("não aparece mais na listagem");
    expect(audit([synced("pg-1", { checkOutDate: "2025-12-20" })], [], [])).toEqual([]);
  });
  it("pagamento apagado ou cancelado na Stays depois de registrado vai para a conferência, com valor e data", () => {
    const reservations: [string, { status: string; reference: string }][] = [["res-1", { status: "booked", reference: "QA20" }]];
    const still = pay({ externalId: "pg-1", status: "pending" });
    expect(audit([synced("pg-1")], reservations, [["QA20", [still]]])).toEqual([]);
    const gone = audit([synced("pg-1"), synced("pg-2", { amountCents: 50_000, effectiveDate: "2026-11-10" })], reservations,
      [["QA20", [still, pay({ externalId: "pg-2", status: "canceled" })]]]);
    expect(gone).toEqual([{ referencia: "QA20", motivo: expect.stringContaining("R$ 500,00 em 2026-11-10") }]);
    expect(gone[0]!.motivo).toContain("não está mais ativo na Stays");
    expect(audit([synced("pg-1")], reservations, [["QA20", []]])[0]!.motivo).toContain("não está mais ativo");
    // Leitura que falhou (null) ou não feita: não julga.
    expect(audit([synced("pg-1")], reservations, [["QA20", null]])).toEqual([]);
    expect(audit([synced("pg-1")], reservations, [])).toEqual([]);
  });
});

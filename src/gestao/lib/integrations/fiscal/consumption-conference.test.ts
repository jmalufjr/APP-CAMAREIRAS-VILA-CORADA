import { describe, expect, it } from "vitest";
import {
  CONFERENCE_SKIPPED_NOT_PRODUCTION, CONFERENCE_SKIPPED_NO_START, buildConsumptionConference, conferenceIsEmpty,
  type ConferenceBill, type ConferenceCharge, type ConferenceNote,
} from "./consumption-conference";

// Dados inventados: nenhum id, valor, reserva ou hóspede daqui existe de verdade.
const A = "11111111-1111-4111-8111-111111111111";
const B = "22222222-2222-4222-8222-222222222222";
const C = "33333333-3333-4333-8333-333333333333";
const MANUAL = "44444444-4444-4444-8444-444444444444";
const bill = (accountId: string, more: Partial<ConferenceBill> = {}): ConferenceBill => ({ accountId, reservationExternalId: "stays-1",
  suiteLabel: "Suíte 07", guestName: null, totalCents: 7600, paidAt: "2026-12-10T15:00:00Z", ...more });
const charge = (key: string, more: Partial<ConferenceCharge> = {}): ConferenceCharge => ({ key, source: "consumption_api", reservationExternalId: "stays-1",
  reservationReference: "QA01", listingName: "Suíte 07", amountCents: 7600, distributedCents: 7600, ...more });
const note = (accountId: string, more: Partial<ConferenceNote> = {}): ConferenceNote => ({ accountId, status: "issued", number: 12,
  reservationExternalId: "stays-1", reservationReference: "QA01", amountCents: 7000, serviceFeeCents: 600, serviceFeeMode: "excluded",
  issuedAt: "2026-12-11T13:00:00Z", createdAt: "2026-12-11T12:59:00Z", ...more });
const ON = { productionActive: true, startDate: "2026-12-01" };

describe("conferência do consumo", () => {
  it("tudo certo: conta paga, recebida e com nota; nada a conferir", () => {
    const result = buildConsumptionConference({ ...ON, bills: [bill(A)], charges: new Map([[A, charge(A)]]), notes: [note(A)] });
    expect(result).toMatchObject({ billWithoutReceipt: [], noteWithoutReceipt: [], receiptWithoutNote: [], receiptWithoutNoteSkipped: null });
    expect(conferenceIsEmpty(result)).toBe(true);
  });

  it("a) conta paga sem cobrança, sem recebimento todo ou com valor diferente; conta sem reserva ou sem valor fica de fora", () => {
    const result = buildConsumptionConference({ ...ON,
      bills: [bill(A), bill(B), bill(C), bill("55555555-5555-4555-8555-555555555555", { reservationExternalId: null }), bill("66666666-6666-4666-8666-666666666666", { totalCents: 0 })],
      charges: new Map([[B, charge(B, { distributedCents: 2000 })], [C, charge(C, { amountCents: 7000, distributedCents: 7000 })]]),
      notes: [], references: new Map([["stays-1", "QA01"]]), guestNames: new Map([["stays-1", "Hóspede Sintético"]]) });
    expect(result.billWithoutReceipt.map(item => [item.accountId, item.problem])).toEqual([
      [A, "Sem o consumo lançado na reserva"],
      [B, "Recebido na reserva R$ 20,00 de R$ 76,00"],
      [C, "Valor diferente: na reserva R$ 70,00; na conta R$ 76,00"],
    ]);
    expect(result.billWithoutReceipt[0]).toMatchObject({ reservationReference: "QA01", suiteLabel: "Suíte 07", guestName: "Hóspede Sintético",
      amountCents: 7600, day: "2026-12-10", path: "/reservas/QA01", action: expect.stringContaining("Lance o consumo") });
    // só a conta paga e recebida entra no grupo c (e nenhuma aqui está nesse caso)
    expect(result.receiptWithoutNote).toEqual([]);
  });

  it("a) cobrança em outra reserva conta como sem cobrança", () => {
    const result = buildConsumptionConference({ ...ON, bills: [bill(A)], charges: new Map([[A, charge(A, { reservationExternalId: "stays-2" })]]), notes: [note(A)] });
    expect(result.billWithoutReceipt).toMatchObject([{ accountId: A, problem: "Sem o consumo lançado na reserva" }]);
  });

  it("b) nota autorizada sem cobrança, sem recebimento todo ou com valor que não fecha (taxa fora ou dentro da nota)", () => {
    const result = buildConsumptionConference({ ...ON, bills: [],
      charges: new Map([[B, charge(B, { distributedCents: 0 })], [C, charge(C, { amountCents: 10680, distributedCents: 10680 })],
        [MANUAL, charge(MANUAL, { source: "manual", amountCents: 700, distributedCents: 700 })]]),
      notes: [note(A, { number: 1 }), note(B, { number: 2 }), note(C, { number: 3, amountCents: 10680, serviceFeeCents: 880, serviceFeeMode: "voutro" }),
        note(MANUAL, { number: 4, amountCents: 700, serviceFeeCents: 0 }),
        // enviando ou aguardando resposta ainda não é nota autorizada
        note("77777777-7777-4777-8777-777777777777", { status: "unknown", number: 5 })] });
    expect(result.noteWithoutReceipt.map(item => [item.noteNumber, item.problem])).toEqual([
      [1, "Sem o consumo lançado na reserva"],
      [2, "Recebido na reserva R$ 0,00 de R$ 76,00"],
    ]);
    expect(result.noteWithoutReceipt[0]).toMatchObject({ amountCents: 7000, day: "2026-12-11", action: expect.stringContaining("cancelar a nota") });
    const mismatch = buildConsumptionConference({ ...ON, bills: [], charges: new Map([[A, charge(A, { amountCents: 7000, distributedCents: 7000 })]]), notes: [note(A)] });
    expect(mismatch.noteWithoutReceipt).toMatchObject([{ problem: "Valor diferente: na reserva R$ 70,00; na conta R$ 76,00" }]);
  });

  it("c) recebida e sem nota de produção viva: pendente; só conta paga a partir do início e só com produção ligada", () => {
    const bills = [bill(A), bill(B, { paidAt: "2026-11-30T12:00:00Z" }), bill(C)];
    const charges = new Map([[A, charge(A)], [B, charge(B)], [C, charge(C)]]);
    const notes = [note(C, { status: "submitting" })];
    const result = buildConsumptionConference({ ...ON, bills, charges, notes });
    expect(result.receiptWithoutNote).toMatchObject([{ accountId: A, day: "2026-12-10", problem: "Conta paga e recebida, ainda sem nota de consumo",
      path: "/reservas/QA01" }]);
    expect(buildConsumptionConference({ productionActive: false, startDate: "2026-12-01", bills, charges, notes }))
      .toMatchObject({ receiptWithoutNote: null, receiptWithoutNoteSkipped: CONFERENCE_SKIPPED_NOT_PRODUCTION });
    const noStart = buildConsumptionConference({ productionActive: true, startDate: null, bills, charges, notes });
    expect(noStart).toMatchObject({ receiptWithoutNote: null, receiptWithoutNoteSkipped: CONFERENCE_SKIPPED_NO_START });
    expect(conferenceIsEmpty(noStart)).toBe(true);
  });

  it("conta só com taxa de rolha (serviço) nunca terá nota de consumo: não fica em \"recebida, ainda sem nota\"", () => {
    const bills = [bill(A), bill(B, { serviceOnly: true })];
    const charges = new Map([[A, charge(A)], [B, charge(B)]]);
    const result = buildConsumptionConference({ ...ON, bills, charges, notes: [] });
    expect(result.receiptWithoutNote?.map(item => item.accountId)).toEqual([A]);
  });
});

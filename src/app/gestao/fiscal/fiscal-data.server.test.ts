import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
const state = vi.hoisted(() => ({
  listReservationNotes: vi.fn(),
  snapshot: vi.fn(),
  listInvoices: vi.fn(),
  listDfeDocuments: vi.fn(),
  listPurchaseCoupons: vi.fn(),
}));
vi.mock("@/gestao/lib/integrations/fiscal/notes-read.server", () => ({ listReservationNotes: state.listReservationNotes, listDfeDocuments: state.listDfeDocuments }));
vi.mock("@/gestao/lib/integrations/fiscal/purchase-coupons.server", () => ({ listPurchaseCoupons: state.listPurchaseCoupons }));
vi.mock("@/gestao/lib/integrations/fiscal/invoice.server", () => ({ listInvoices: state.listInvoices }));
vi.mock("@/gestao/lib/integrations/stays/stays-hospitality.server", () => ({ getStaysHospitalitySnapshotForPage: state.snapshot }));
vi.mock("@/gestao/lib/integrations/fiscal/adn-payload.server", () => ({ decryptAdnOriginal: vi.fn() }));

import { loadEmissionBoard, receivedMonthCounts } from "./fiscal-data.server";

const RESERVATION = { externalId: "reserva-sintetica", reference: "AB12C", status: "booked", checkInDate: "2020-01-01", checkOutDate: "2020-01-03", checkOutTime: "11:00" };
const summary = { lodging: { state: "pending" }, consumption: { state: "included_in_lodging", count: 1, issuedCount: 0, pendingCount: 0, hasTestNote: false } };
/** O que listReservationNotes devolve: environment é SEMPRE produção (só nota de produção conta nos selos). */
const notes = (mode: { testMode: boolean; nfceProduction: boolean }) => ({
  available: true, lodgingAvailable: true, consumptionAvailable: true, environment: "production", ...mode,
  notes: new Map([[RESERVATION.externalId, summary]]),
});

beforeEach(() => {
  state.snapshot.mockResolvedValue({ state: "connected", reservations: [RESERVATION] });
  state.listInvoices.mockResolvedValue({ available: true, invoices: new Map() });
});

describe("quadro de Emitir notas: ambiente de teste e nota de consumo valendo", () => {
  it("ENCAIXE DO CONTRATO: servidor em ambiente de teste aparece como teste, mesmo com os selos contando só produção", async () => {
    state.listReservationNotes.mockResolvedValue(notes({ testMode: true, nfceProduction: false }));
    const board = await loadEmissionBoard(null);
    expect(board).toMatchObject({ state: "ready", environment: "homologation", nfceProduction: false });
  });

  it("nota de consumo ligada em produção: não é teste e a nota de hospedagem prevista sai sem o consumo do aplicativo", async () => {
    state.listReservationNotes.mockResolvedValue(notes({ testMode: false, nfceProduction: true }));
    expect(await loadEmissionBoard(null)).toMatchObject({ state: "ready", environment: "production", nfceProduction: true });
  });

  it("nota de consumo desligada: nem teste nem valendo (o consumo continua na nota de hospedagem)", async () => {
    state.listReservationNotes.mockResolvedValue(notes({ testMode: false, nfceProduction: false }));
    expect(await loadEmissionBoard(null)).toMatchObject({ state: "ready", environment: "production", nfceProduction: false });
  });

  it("sem as reservas ou sem nenhuma das leituras de notas, o quadro fica indisponível", async () => {
    state.snapshot.mockResolvedValueOnce({ state: "unavailable" });
    expect(await loadEmissionBoard(null)).toEqual({ state: "unavailable", reason: "reservations" });
    state.listReservationNotes.mockResolvedValue({ ...notes({ testMode: false, nfceProduction: false }), lodgingAvailable: false, consumptionAvailable: false });
    expect(await loadEmissionBoard(null)).toEqual({ state: "unavailable", reason: "notes" });
  });
});

describe("Visão geral: notas recebidas do mês", () => {
  const dfe = (situation: string, amountCents = 1000) => ({ situation, amountCents, kind: "full" });
  it("conta como o resumo de Notas recebidas: só as notas que valem, e os cupons de compra lançados entram", async () => {
    // 10 notas de compra no mês, 1 cancelada; 2 fretes; 3 cupons lançados em Compras.
    state.listDfeDocuments.mockImplementation(async (filters: { source: string }) => {
      const documents = filters.source === "nfe" ? [...Array.from({ length: 9 }, () => dfe("authorized")), dfe("cancelled")] : [dfe("authorized"), dfe("authorized")];
      return { available: true, documents, total: documents.length };
    });
    state.listPurchaseCoupons.mockResolvedValue({ state: "ready", coupons: [{ amountCents: 500 }, { amountCents: 700 }, { amountCents: 900 }], complete: true, truncated: false });
    const counts = await receivedMonthCounts("2026-11");
    expect(counts).toMatchObject({ nfe: 9, cte: 2, nfce: 3 });
    // As notas de serviço não puderam ser lidas aqui (sem banco): o número delas não é inventado, e a contagem fica incompleta.
    expect(counts.nfse).toBeNull();
    expect(counts).toMatchObject({ total: 14, complete: false });
  });
});

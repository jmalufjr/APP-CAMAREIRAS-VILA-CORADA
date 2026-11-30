import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
const state = vi.hoisted(() => ({
  listReservationNotes: vi.fn(),
  snapshot: vi.fn(),
  listInvoices: vi.fn(),
  listDfeDocuments: vi.fn(),
  listPurchaseCoupons: vi.fn(),
  listNfceDocuments: vi.fn(),
}));
vi.mock("@/gestao/lib/integrations/fiscal/notes-read.server", () => ({
  listReservationNotes: state.listReservationNotes, listDfeDocuments: state.listDfeDocuments, listNfceDocuments: state.listNfceDocuments,
}));
vi.mock("@/gestao/lib/integrations/fiscal/purchase-coupons.server", () => ({ listPurchaseCoupons: state.listPurchaseCoupons }));
vi.mock("@/gestao/lib/integrations/fiscal/invoice.server", () => ({ listInvoices: state.listInvoices }));
vi.mock("@/gestao/lib/integrations/stays/stays-hospitality.server", () => ({ getStaysHospitalitySnapshotForPage: state.snapshot }));
vi.mock("@/gestao/lib/integrations/fiscal/adn-payload.server", () => ({ decryptAdnOriginal: vi.fn() }));

import { issuedConsumptionSummary, listIssuedConsumptionNotes, loadEmissionBoard, receivedMonthCounts } from "./fiscal-data.server";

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

describe("Notas recebidas: notas de consumo emitidas pela pousada", () => {
  const document = (id: string, status: string, environment = "production", amountCents = 7600) => ({
    id, environment, series: 1, number: 1, accessKey: null, reservationExternalId: "ext-sint", reservationReference: "SINT1", status,
    amountCents, consumerIdentified: false, rejectionMessage: null, cancellationReason: null, transmissionStartedAt: null, numberReleased: false,
    rejectionCode: null, issuedAt: "2026-11-20T15:00:00Z", cancelledAt: null, createdAt: "2026-11-20T14:00:00Z",
  });

  it("lê uma vez só nfce_documents: produção, emitidas e canceladas, dentro do mês", async () => {
    state.listNfceDocuments.mockResolvedValueOnce({ available: true, documents: [document("doc-1", "issued")], total: 1 });
    const read = await listIssuedConsumptionNotes({ month: "2026-11" });
    expect(state.listNfceDocuments).toHaveBeenLastCalledWith({ environment: "production", statuses: ["issued", "cancelled"], from: "2026-11-01", to: "2026-11-30", pageSize: 200 });
    expect(read).toMatchObject({ state: "ready", total: 1, truncated: false, notes: [{ id: "doc-1", number: "1", reservationReference: "SINT1", state: "issued" }] });
    expect(issuedConsumptionSummary(read)).toEqual({ count: 1, amountCents: 7600, cancelled: 0, partial: false });
    // Fevereiro de ano comum termina no dia 28; todos os meses não têm limite de data.
    state.listNfceDocuments.mockResolvedValue({ available: true, documents: [], total: 0 });
    await listIssuedConsumptionNotes({ month: "2027-02" });
    expect(state.listNfceDocuments).toHaveBeenLastCalledWith(expect.objectContaining({ from: "2027-02-01", to: "2027-02-28" }));
    await listIssuedConsumptionNotes({ month: null, pageSize: 1 });
    expect(state.listNfceDocuments).toHaveBeenLastCalledWith(expect.objectContaining({ from: undefined, to: undefined, pageSize: 1 }));
  });

  it("nota de teste que escapar do filtro do banco não entra; leitura cortada avisa; falha não vira zero", async () => {
    state.listNfceDocuments.mockResolvedValueOnce({ available: true, documents: [document("doc-1", "issued"), document("doc-2", "issued", "homologation")], total: 250 });
    const read = await listIssuedConsumptionNotes({ month: "2026-11" });
    expect(read).toMatchObject({ state: "ready", total: 250, truncated: true });
    expect(read.state === "ready" ? read.notes.map(note => note.id) : null).toEqual(["doc-1"]);
    expect(issuedConsumptionSummary(read)).toMatchObject({ partial: true });
    state.listNfceDocuments.mockResolvedValueOnce({ available: false, documents: [], total: 0 });
    expect(await listIssuedConsumptionNotes({ month: "2026-11" })).toEqual({ state: "unavailable" });
    state.listNfceDocuments.mockRejectedValueOnce(new Error("synthetic"));
    expect(await listIssuedConsumptionNotes({ month: "2026-11" })).toEqual({ state: "unavailable" });
    expect(issuedConsumptionSummary({ state: "unavailable" })).toBeNull();
  });

  it("nota emitida num mês e cancelada no seguinte fica no mês da data mostrada, como em Notas emitidas", async () => {
    // Criada e emitida em 30/10, cancelada em 02/11: a leitura de outubro (pela criação) a traz, mas a data mostrada é novembro.
    const turned = { ...document("doc-v", "cancelled"), issuedAt: "2026-10-30T15:00:00Z", createdAt: "2026-10-30T14:00:00Z", cancelledAt: "2026-11-02T13:00:00Z" };
    const october = { ...document("doc-o", "issued"), issuedAt: "2026-10-10T15:00:00Z", createdAt: "2026-10-10T14:00:00Z" };
    state.listNfceDocuments.mockResolvedValueOnce({ available: true, documents: [turned, october], total: 2 });
    const read = await listIssuedConsumptionNotes({ month: "2026-10" });
    expect(read).toMatchObject({ state: "ready", total: 1, truncated: false });
    expect(read.state === "ready" ? read.notes.map(note => note.id) : null).toEqual(["doc-o"]);
    // Em todos os meses não há corte por data: a nota aparece.
    state.listNfceDocuments.mockResolvedValueOnce({ available: true, documents: [turned, october], total: 2 });
    const all = await listIssuedConsumptionNotes({ month: null });
    expect(all.state === "ready" ? all.notes.map(note => note.id) : null).toEqual(["doc-v", "doc-o"]);
  });
});

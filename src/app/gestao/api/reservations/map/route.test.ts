import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

vi.mock("server-only", () => ({}));
const mock = vi.hoisted(() => ({ allowed: true, snapshot: vi.fn(), financials: vi.fn(), cardModels: vi.fn(), guestNames: vi.fn(), notes: vi.fn(), charges: vi.fn() }));
vi.mock("@/gestao/lib/finance/receipt-distributions.server", () => ({ listVisibleStayCharges: mock.charges }));
vi.mock("@/gestao/lib/integrations/fiscal/notes-read.server", () => ({ listReservationNotes: mock.notes }));
vi.mock("@/gestao/lib/auth/manual-transaction-request-auth.server", () => ({ requestHasDirectorSession: () => mock.allowed }));
vi.mock("@/gestao/lib/integrations/stays/stays-hospitality.server", () => ({ getStaysHospitalitySnapshotForPage: mock.snapshot,
  getVisiblePrimaryGuestNames: mock.guestNames }));
vi.mock("@/gestao/lib/integrations/stays/stays.server", () => ({ businessDate: () => "2026-10-03" }));
vi.mock("@/gestao/lib/reservations/reservation-map-financial.server", () => ({ loadReservationMapFinancials: mock.financials }));
vi.mock("@/gestao/lib/finance/manual-reservation-transactions.server", () => ({ listReservationCardReadModels: mock.cardModels }));
import { GET } from "./route";
import { clearReservationMapResponseCache } from "@/gestao/lib/reservations/reservation-map-response-cache.server";

const request = (start = "2026-10-01", days = "7") =>
  new NextRequest(`https://example.invalid/api/reservations/map?start=${start}&days=${days}`);

beforeEach(() => {
  clearReservationMapResponseCache();
  mock.allowed = true;
  mock.snapshot.mockReset(); mock.financials.mockReset(); mock.cardModels.mockReset(); mock.guestNames.mockReset(); mock.notes.mockReset();
  mock.charges.mockReset(); mock.charges.mockResolvedValue({ state: "connected", charges: new Map() });
  mock.notes.mockImplementation(async (ids: readonly string[]) => ({ available: true, lodgingAvailable: true, consumptionAvailable: true,
    environment: "production", notes: new Map(ids.map(id => [id, { lodging: { state: "pending" },
      consumption: { state: "not_applicable", count: 0, issuedCount: 0, pendingCount: 0 } }])) }));
  mock.financials.mockResolvedValue(new Map());
  mock.cardModels.mockResolvedValue({ state: "connected", guestNames: new Map() });
  mock.guestNames.mockResolvedValue(new Map());
});

describe("protected reservation map API", () => {
  it("rejects unauthorized users and invalid ranges before consulting Stays", async () => {
    mock.allowed = false;
    expect((await GET(request())).status).toBe(401);
    mock.allowed = true;
    expect((await GET(request("2026-02-30"))).status).toBe(400);
    expect((await GET(request("2026-10-01", "365"))).status).toBe(400);
    expect(mock.snapshot).not.toHaveBeenCalled();
  });

  it("does not show a partial or unavailable Stays snapshot", async () => {
    mock.snapshot.mockResolvedValue({ state: "unavailable" });
    const response = await GET(request());
    expect(response.status).toBe(503);
    expect(JSON.stringify(await response.json())).not.toContain("PRIVATE_CONTENT");
  });

  it("returns only the visible dates and minimal reservation fields", async () => {
    mock.snapshot.mockResolvedValue({ state: "connected", complete: true,
      window: { from: "2026-01-01", to: "2099-12-31" }, syncedAt: "2026-10-03T10:00:00Z",
      listings: [{ externalId: "u1", internalName: "Suíte Sintética", status: "active" }],
      reservations: [{ externalId: "r1", reference: "R1", listingId: "u1", primaryGuestName: "Pessoa Sintética",
        checkInDate: "2026-09-30", checkOutDate: "2026-10-02", status: "booked", guestCount: 2,
        clientId: "PRIVATE_CONTENT", grossCents: 12345 }],
    });
    const response = await GET(request());
    const body = JSON.stringify(await response.json());
    expect(response.status).toBe(200);
    expect(body).toContain("R1");
    expect(body).toContain('"financial":null');
    expect(body).not.toContain("PRIVATE_CONTENT");
    expect(body).not.toContain("grossCents");
    expect(response.headers.get("cache-control")).toBe("private, no-store");
    expect((await GET(request("2025-12-20"))).status).toBe(422);
  });

  it("reuses a complete map while fresh without requesting the source again", async () => {
    mock.snapshot.mockResolvedValue({ state: "connected", complete: true,
      window: { from: "2026-01-01", to: "2099-12-31" }, syncedAt: "2026-10-03T10:00:00Z",
      listings: [], reservations: [],
    });
    expect((await (await GET(request())).json()).cacheState).toBe("fresh");
    expect((await (await GET(request())).json()).cacheState).toBe("fresh");
    expect(mock.snapshot).toHaveBeenCalledTimes(1);
  });

  it("adds only computed financial amounts for visible reservations", async () => {
    mock.snapshot.mockResolvedValue({ state: "connected", complete: true,
      window: { from: "2026-01-01", to: "2099-12-31" }, syncedAt: "2026-10-03T10:00:00Z",
      listings: [{ externalId: "u1", internalName: "Suíte Sintética", status: "active" }],
      reservations: [
        { externalId: "r1", reference: "R1", listingId: "u1", primaryGuestName: "Pessoa Sintética",
          checkInDate: "2026-10-01", checkOutDate: "2026-10-04", status: "booked", guestCount: 2 },
        { externalId: "r2", reference: "R2", listingId: "u1", primaryGuestName: "Outra Pessoa",
          checkInDate: "2026-11-01", checkOutDate: "2026-11-04", status: "booked", guestCount: 1 },
      ],
    });
    mock.financials.mockResolvedValue(new Map([["r1", { status: "pending", totalCents: 12000,
      lodgingCents: 10000, extrasCents: 1000, consumptionCents: 1000, commissionCents: 1500,
      expectedCents: 10500, receivedCents: 5000, remainingCents: 5500, isOta: true }]]));
    const response = await GET(request());
    const body = await response.json();
    expect(body.reservations).toHaveLength(1);
    expect(body.reservations[0].financial).toMatchObject({ totalCents: 12000, receivedCents: 5000, remainingCents: 5500 });
    expect(mock.financials).toHaveBeenCalledWith([expect.objectContaining({ externalId: "r1" })]);
  });

  it("recovers missing guest names from saved records, then Stays detail", async () => {
    mock.snapshot.mockResolvedValue({ state: "connected", complete: true,
      window: { from: "2026-01-01", to: "2099-12-31" }, syncedAt: "2026-10-03T10:00:00Z",
      listings: [{ externalId: "u1", internalName: "Suíte Sintética", status: "active" }],
      reservations: [
        { externalId: "r1", reference: "R1", listingId: "u1", primaryGuestName: null,
          checkInDate: "2026-10-01", checkOutDate: "2026-10-04", status: "booked", guestCount: 2 },
        { externalId: "r2", reference: "R2", listingId: "u1", primaryGuestName: null,
          checkInDate: "2026-10-02", checkOutDate: "2026-10-05", status: "booked", guestCount: 1 },
      ],
    });
    mock.cardModels.mockResolvedValue({ state: "connected", guestNames: new Map([["r1", "Nome Arquivado Sintético"]]) });
    mock.guestNames.mockResolvedValue(new Map([["r2", "Nome da Stays Sintético"]]));
    const body = await (await GET(request())).json();
    expect(body.reservations.map((reservation: { primaryGuestName: string }) => reservation.primaryGuestName))
      .toEqual(["Nome Arquivado Sintético", "Nome da Stays Sintético"]);
    expect(mock.guestNames).toHaveBeenCalledWith([expect.objectContaining({ externalId: "r2" })]);
  });

  const fiscalSnapshot = () => ({ state: "connected", complete: true,
    window: { from: "2026-01-01", to: "2099-12-31" }, syncedAt: "2026-10-03T10:00:00Z",
    listings: [{ externalId: "u1", internalName: "Suíte Sintética", status: "active" }],
    reservations: [
      { externalId: "r1", reference: "R1", listingId: "u1", primaryGuestName: "Pessoa Sintética",
        checkInDate: "2026-09-30", checkOutDate: "2026-10-02", status: "booked", guestCount: 2 },
      { externalId: "b1", reference: "B1", listingId: "u1", primaryGuestName: null,
        checkInDate: "2026-10-04", checkOutDate: "2026-10-06", status: "blocked", guestCount: 0 },
    ],
  });

  it("adds only the state of each note, in one batch for the visible reservations", async () => {
    mock.snapshot.mockResolvedValue(fiscalSnapshot());
    mock.notes.mockResolvedValue({ available: true, lodgingAvailable: true, consumptionAvailable: true, environment: "production",
      notes: new Map([["r1", { lodging: { state: "issued", number: "987654", amountCents: 150000, invoiceId: "PRIVATE_INVOICE" },
        consumption: { state: "pending", count: 2, issuedCount: 1, pendingCount: 1, amountCents: 7654321 } }]]) });
    const response = await GET(request());
    const body = await response.json();
    expect(response.status).toBe(200);
    expect(mock.notes).toHaveBeenCalledTimes(1);
    expect(mock.notes).toHaveBeenCalledWith(["r1"]);
    const [reservation, block] = body.reservations;
    // Só o estado e marcas sim/não (aqui, que o check-out já passou): nada de número, valor ou documento.
    expect(reservation.notes).toEqual({ lodging: "issued", consumption: "pending", checkoutPassed: true });
    expect(block.notes).toBeNull();
    const text = JSON.stringify(body);
    for (const leaked of ["987654", "PRIVATE_INVOICE", "150000", "7654321", "issuedCount"]) expect(text).not.toContain(leaked);
    // Sem nota emitida só de hospedagem, as cobranças não são lidas de novo para o mapa.
    expect(mock.charges).not.toHaveBeenCalled();
  });

  const financial = (totalCents: number | null) => new Map([["r1", { status: "pending", totalCents }]]);
  const noteStore = (lodging: Record<string, unknown>, consumption: Record<string, unknown> = {}, environment = "production") => ({
    available: true, lodgingAvailable: true, consumptionAvailable: true, environment,
    notes: new Map([["r1", { lodging, consumption: { state: "not_applicable", count: 0, issuedCount: 0, pendingCount: 0, ...consumption } }]]) });
  const notesOf = async () => (await (await GET(request())).json()).reservations[0].notes;

  it("REPRODUZ O ACHADO 7: marca a nota de hospedagem emitida com valor diferente do valor atual da reserva, sem expor valores", async () => {
    mock.snapshot.mockResolvedValue(fiscalSnapshot());
    // Nota antiga, com o consumo junto: compara com o total da reserva.
    mock.notes.mockResolvedValue(noteStore({ state: "issued", number: "987654", amountCents: 100000, scope: "total" }));
    mock.financials.mockResolvedValue(financial(120000));
    expect(await notesOf()).toEqual({ lodging: "issued", consumption: "not_applicable", checkoutPassed: true, lodgingDiffers: true });
    expect(mock.charges).not.toHaveBeenCalled();

    clearReservationMapResponseCache();
    mock.financials.mockResolvedValue(financial(100000));
    expect(await notesOf()).toEqual({ lodging: "issued", consumption: "not_applicable", checkoutPassed: true });

    // Nota só de hospedagem: o consumo (todo ele vai para a nota de consumo) não é diferença.
    clearReservationMapResponseCache();
    mock.notes.mockResolvedValue(noteStore({ state: "issued", number: "987654", amountCents: 100000, scope: "lodging_only" }));
    mock.financials.mockResolvedValue(financial(108450));
    mock.charges.mockResolvedValue({ state: "connected", charges: new Map([["r1", [
      { id: "c1", revision: 1, kind: "consumption", source: "consumption_api", status: "active", amountCents: 8450, sourceAmountCents: 8450, localItems: null }]]]) });
    expect(await notesOf()).toEqual({ lodging: "issued", consumption: "not_applicable", checkoutPassed: true });
    expect(mock.charges).toHaveBeenCalledWith(["r1"]);

    // Consumo ajustado à mão também fica fora da nota de hospedagem: continua sem diferença.
    clearReservationMapResponseCache();
    mock.charges.mockResolvedValue({ state: "connected", charges: new Map([["r1", [
      { id: "c1", revision: 2, kind: "consumption", source: "consumption_api", status: "active", amountCents: 8450, sourceAmountCents: 9000, localItems: null }]]]) });
    expect((await notesOf()).lodgingDiffers).toBeUndefined();
    // As diárias mudaram depois da emissão: aí sim é diferença.
    clearReservationMapResponseCache();
    mock.financials.mockResolvedValue(financial(118450));
    expect((await notesOf()).lodgingDiffers).toBe(true);

    // Falha fechada: sem o total ou sem as cobranças, não se afirma diferença.
    clearReservationMapResponseCache();
    mock.charges.mockRejectedValue(new Error("CHARGES_UNAVAILABLE"));
    expect((await notesOf()).lodgingDiffers).toBeUndefined();
    clearReservationMapResponseCache();
    mock.financials.mockResolvedValue(financial(null));
    expect((await notesOf()).lodgingDiffers).toBeUndefined();
    const text = JSON.stringify(await (await GET(request())).json());
    for (const leaked of ["987654", "100000", "8450"]) expect(text).not.toContain(leaked);
  });

  it("REPRODUZ O ACHADO 2: avisa o mapa quando a nota de consumo lida é de teste", async () => {
    mock.snapshot.mockResolvedValue(fiscalSnapshot());
    // Servidor que ainda não separa teste de emitida: o ambiente lido vai como marca.
    mock.notes.mockResolvedValue(noteStore({ state: "pending" }, { state: "issued", count: 1, issuedCount: 1 }, "homologation"));
    expect(await notesOf()).toEqual({ lodging: "pending", consumption: "issued", checkoutPassed: true, testEnvironment: true });

    // Servidor novo: o estado já vem certo e hasTestNote vira a marca.
    clearReservationMapResponseCache();
    mock.notes.mockResolvedValue(noteStore({ state: "pending" }, { state: "pending", count: 1, pendingCount: 1, hasTestNote: true }, "homologation"));
    expect(await notesOf()).toEqual({ lodging: "pending", consumption: "pending", checkoutPassed: true, hasTestNote: true });

    clearReservationMapResponseCache();
    mock.notes.mockResolvedValue(noteStore({ state: "pending" }, { state: "test", count: 1, hasTestNote: false }, "production"));
    expect(await notesOf()).toEqual({ lodging: "pending", consumption: "test", checkoutPassed: true });
  });

  it("diz ao mapa se o check-out já passou, para a nota de hospedagem não aparecer como pendência antes da hora", async () => {
    const snapshot = fiscalSnapshot();
    snapshot.reservations[0] = { ...snapshot.reservations[0], checkInDate: "2026-10-01", checkOutDate: "2099-10-05" };
    mock.snapshot.mockResolvedValue(snapshot);
    expect(await notesOf()).toEqual({ lodging: "pending", consumption: "not_applicable", checkoutPassed: false });
  });

  it("keeps the map when the fiscal read fails and reports a third state instead of 'no note'", async () => {
    mock.snapshot.mockResolvedValue(fiscalSnapshot());
    mock.notes.mockRejectedValue(new Error("FISCAL_UNAVAILABLE"));
    const failed = await GET(request());
    expect(failed.status).toBe(200);
    expect((await failed.json()).reservations[0].notes).toEqual({ lodging: "unavailable", consumption: "unavailable", checkoutPassed: true });

    clearReservationMapResponseCache();
    mock.notes.mockResolvedValue({ available: false, lodgingAvailable: true, consumptionAvailable: false, environment: "production",
      notes: new Map([["r1", { lodging: { state: "pending" }, consumption: { state: "unavailable", count: 0, issuedCount: 0, pendingCount: 0 } }]]) });
    expect((await (await GET(request())).json()).reservations[0].notes).toEqual({ lodging: "pending", consumption: "unavailable", checkoutPassed: true });

    clearReservationMapResponseCache();
    mock.notes.mockResolvedValue({ available: true, lodgingAvailable: true, consumptionAvailable: true, environment: "production", notes: new Map() });
    expect((await (await GET(request())).json()).reservations[0].notes).toEqual({ lodging: "unavailable", consumption: "unavailable", checkoutPassed: true });
  });
});

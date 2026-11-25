import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
const mock = vi.hoisted(() => ({ accounts: vi.fn(), account: vi.fn(), rooms: vi.fn(), stays: vi.fn(),
  reviews: vi.fn(), charges: vi.fn(), manualConsumption: vi.fn(), exclusions: vi.fn(), associate: vi.fn() }));
vi.mock("@/gestao/lib/integrations/stays/stays-hospitality.server", () => ({ getStaysHospitalitySnapshot: mock.stays }));
vi.mock("./consumos-client.server", () => ({ listConsumptionAccounts: mock.accounts,
  getConsumptionAccount: mock.account, listConsumptionRooms: mock.rooms }));
vi.mock("./consumption-charge.server", () => ({ listImportedConsumptionCharges: mock.charges,
  listPotentialConsumptionDuplicates: mock.manualConsumption }));
vi.mock("./consumption-review.server", () => ({ listConsumptionReviews: mock.reviews,
  listConsumptionExclusions: mock.exclusions, changeConsumptionReview: mock.associate }));
import { syncConsumptionAssociations } from "./consumption-auto-association.server";

const sourceAccount = (id: string, staysId: string | null, total = 1000) => ({
  account_id: id, room_id: "room-1", room_number: "1", version: 2,
  status: "closed_pending_payment", reservation: { stays_id: staysId, link_status: staysId ? "linked" : "unlinked" },
  totals: { total_cents: total },
});

beforeEach(() => {
  Object.values(mock).forEach(method => method.mockReset());
  vi.stubEnv("CONSUMOS_SOURCE", "production");
  vi.stubEnv("CONSUMOS_CHARGE_IMPORT_ENABLED", "true");
  mock.rooms.mockResolvedValue([{ id: "room-1", number: "1", stays_listing_id: "listing-1" }]);
  mock.stays.mockResolvedValue({ state: "connected", complete: true,
    listings: [{ externalId: "listing-1" }], reservations: [
      { externalId: "stay-1", reference: "REF-1", listingId: "listing-1", status: "reserved", currency: "BRL" },
      { externalId: "stay-2", reference: "REF-2", listingId: "listing-2", status: "reserved", currency: "BRL" },
    ] });
  mock.reviews.mockResolvedValue({ state: "connected", reviews: [] });
  mock.charges.mockResolvedValue({ state: "connected", charges: [] });
  mock.manualConsumption.mockResolvedValue({ state: "connected", manualReservationIds: new Set(), extraAmountKeys: new Set() });
  mock.exclusions.mockResolvedValue({ state: "connected", exclusions: [] });
  mock.associate.mockResolvedValue(1);
});
afterEach(() => vi.unstubAllEnvs());

describe("associação automática de consumo", () => {
  it("associa apenas conta positiva com ID Stays e suíte exatos; ignora zero e divergência", async () => {
    const valid = sourceAccount("account-1", "stay-1");
    mock.accounts.mockResolvedValue({ state: "ready", source: "production", accounts: [
      valid, sourceAccount("account-2", null), sourceAccount("account-3", "stay-2"),
      sourceAccount("account-4", "stay-1", 0),
    ] });
    mock.account.mockResolvedValue(valid);
    expect(await syncConsumptionAssociations()).toEqual({ state: "ready", associated: 1, remaining: 0 });
    expect(mock.associate).toHaveBeenCalledOnce();
    expect(mock.associate).toHaveBeenCalledWith(expect.objectContaining({ accountId: "account-1",
      reference: "REF-1", expectedRevision: 0, expectedVersion: 2, expectedTotalCents: 1000 }));
  });

  it("não sobrescreve revisão, cobrança ou exclusão existente", async () => {
    mock.accounts.mockResolvedValue({ state: "ready", source: "production", accounts: [
      sourceAccount("reviewed", "stay-1"), sourceAccount("charged", "stay-1"), sourceAccount("excluded", "stay-1"),
    ] });
    mock.reviews.mockResolvedValue({ state: "connected", reviews: [{ accountId: "reviewed", state: "unlinked" }] });
    mock.charges.mockResolvedValue({ state: "connected", charges: [{ accountId: "charged", status: "active" }] });
    mock.exclusions.mockResolvedValue({ state: "connected", exclusions: [{ accountId: "excluded", excluded: true }] });
    expect(await syncConsumptionAssociations()).toEqual({ state: "ready", associated: 0, remaining: 0 });
    expect(mock.associate).not.toHaveBeenCalled();
  });

  it("não cria cobrança automática quando há consumo manual na reserva", async () => {
    mock.accounts.mockResolvedValue({ state: "ready", source: "production", accounts: [sourceAccount("account-1", "stay-1")] });
    mock.manualConsumption.mockResolvedValue({ state: "connected", manualReservationIds: new Set(["stay-1"]), extraAmountKeys: new Set() });
    expect(await syncConsumptionAssociations()).toEqual({ state: "ready", associated: 0, remaining: 0 });
    expect(mock.associate).not.toHaveBeenCalled();
  });

  it("não duplica extra existente de mesmo valor na reserva", async () => {
    mock.accounts.mockResolvedValue({ state: "ready", source: "production", accounts: [sourceAccount("account-1", "stay-1")] });
    mock.manualConsumption.mockResolvedValue({ state: "connected", manualReservationIds: new Set(),
      extraAmountKeys: new Set(["stay-1:1000"]) });
    expect(await syncConsumptionAssociations()).toEqual({ state: "ready", associated: 0, remaining: 0 });
    expect(mock.associate).not.toHaveBeenCalled();
  });

  it("não grava com cobertura incompleta ou estado local indisponível", async () => {
    mock.accounts.mockResolvedValue({ state: "ready", source: "production", accounts: [sourceAccount("account-1", "stay-1")] });
    mock.stays.mockResolvedValueOnce({ state: "connected", complete: false });
    expect((await syncConsumptionAssociations()).state).toBe("unavailable");
    mock.reviews.mockResolvedValueOnce({ state: "unavailable", reviews: [] });
    expect((await syncConsumptionAssociations()).state).toBe("unavailable");
    expect(mock.associate).not.toHaveBeenCalled();
  });
});

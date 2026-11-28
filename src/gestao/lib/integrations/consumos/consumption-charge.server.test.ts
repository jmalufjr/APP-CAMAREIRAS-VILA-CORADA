import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mock = vi.hoisted(() => ({ snapshot: vi.fn(), account: vi.fn(), rooms: vi.fn(), rpc: vi.fn() }));
vi.mock("server-only", () => ({}));
vi.mock("@/gestao/lib/integrations/stays/stays-hospitality.server", () => ({ getStaysHospitalitySnapshot: mock.snapshot }));
vi.mock("./consumos-client.server", () => ({ getConsumptionAccount: mock.account, listConsumptionRooms: mock.rooms }));
vi.mock("@supabase/supabase-js", () => ({ createClient: () => ({
  from: () => ({ select: () => ({ eq: () => ({ single: async () => ({ data: { id: "synthetic-property" }, error: null }) }) }) }),
  rpc: mock.rpc,
}) }));
import { importConsumptionAccountCharge } from "./consumption-charge.server";

const syntheticAccount = {
  account_id: "00000000-0000-4000-8000-000000000001", room_id: "room-1", room_number: "1",
  version: 3, status: "closed_pending_payment", reservation: { stays_id: "reservation-1", link_status: "linked" },
  items: [{ id: "item-1", category: "minibar", description: "Produto sintético", quantity: 1, total_cents: 3200, service_charge_cents: 0 }],
  totals: { total_cents: 3200 }, updated_at: "2026-09-24T12:00:00Z",
};

describe("importação de uma conta na cobrança local", () => {
  beforeEach(() => {
    mock.snapshot.mockReset(); mock.account.mockReset(); mock.rooms.mockReset(); mock.rpc.mockReset();
    vi.stubEnv("CONSUMOS_CHARGE_IMPORT_ENABLED", "true");
    vi.stubEnv("CONSUMOS_SOURCE", "production");
    vi.stubEnv("SUPABASE_URL", "https://synthetic.invalid");
    vi.stubEnv("SUPABASE_SERVICE_ROLE_KEY", "synthetic-test-only");
    mock.snapshot.mockResolvedValue({ state: "connected", complete: true,
      reservations: [{ reference: "SYNTHETIC", externalId: "reservation-1", listingId: "listing-1", status: "reserved", currency: "BRL", checkOutDate: "2026-09-25" }],
      listings: [{ externalId: "listing-1", internalName: "Synthetic suite" }] });
    mock.account.mockResolvedValue(syntheticAccount);
    mock.rooms.mockResolvedValue([{ id: "room-1", number: "1", stays_listing_id: "listing-1" }]);
    mock.rpc.mockResolvedValue({ data: "synthetic-charge", error: null });
  });
  afterEach(() => vi.unstubAllEnvs());

  it("não importa sem ativação explícita", async () => {
    vi.stubEnv("CONSUMOS_CHARGE_IMPORT_ENABLED", "");
    await expect(importConsumptionAccountCharge("SYNTHETIC", syntheticAccount.account_id, 3, 3200, "qa", "Conta conferida")).rejects.toThrow("CONSUMPTION_IMPORT_DISABLED");
    expect(mock.account).not.toHaveBeenCalled(); expect(mock.rpc).not.toHaveBeenCalled();
  });

  it("bloqueia suíte divergente e conta ainda aberta", async () => {
    mock.rooms.mockResolvedValueOnce([{ id: "room-1", number: "1", stays_listing_id: "other" }]);
    await expect(importConsumptionAccountCharge("SYNTHETIC", syntheticAccount.account_id, 3, 3200, "qa", "Conta conferida")).rejects.toThrow("CONSUMPTION_LINK_UNVERIFIED");
    mock.account.mockResolvedValueOnce({ ...syntheticAccount, status: "open" });
    await expect(importConsumptionAccountCharge("SYNTHETIC", syntheticAccount.account_id, 3, 3200, "qa", "Conta conferida")).rejects.toThrow("CONSUMPTION_ACCOUNT_NOT_CLOSED");
    expect(mock.rpc).not.toHaveBeenCalled();
  });

  it("recusa versão ou valor alterado desde a confirmação", async () => {
    await expect(importConsumptionAccountCharge("SYNTHETIC", syntheticAccount.account_id, 2, 3200, "qa", "Conta conferida")).rejects.toThrow("CONSUMPTION_SOURCE_CHANGED");
    await expect(importConsumptionAccountCharge("SYNTHETIC", syntheticAccount.account_id, 3, 3100, "qa", "Conta conferida")).rejects.toThrow("CONSUMPTION_SOURCE_CHANGED");
    expect(mock.rpc).not.toHaveBeenCalled();
  });

  it("relê o valor na origem e grava somente uma cobrança, nunca um recibo", async () => {
    expect(await importConsumptionAccountCharge("SYNTHETIC", syntheticAccount.account_id, 3, 3200, "qa", "Conta conferida")).toBe("synthetic-charge");
    expect(mock.rpc).toHaveBeenCalledWith("import_consumption_account_charge", expect.objectContaining({
      snapshot: expect.objectContaining({ amount_cents: 3200, source_version: 3, reservation_external_id: "reservation-1" }),
    }));
    expect(mock.rpc).toHaveBeenCalledTimes(1);
  });

  it("aceita reserva escolhida pelo operador somente na mesma suíte", async () => {
    mock.snapshot.mockResolvedValueOnce({ state: "connected", complete: true,
      reservations: [{ reference: "OTHER", externalId: "reservation-2", listingId: "listing-1", status: "reserved", currency: "BRL", checkOutDate: "2026-09-25" }],
      listings: [{ externalId: "listing-1", internalName: "Synthetic suite" }] });
    await importConsumptionAccountCharge("OTHER", syntheticAccount.account_id, 3, 3200, "qa", "Reserva conferida com a conta");
    expect(mock.rpc).toHaveBeenCalledWith("import_consumption_account_charge", expect.objectContaining({
      snapshot: expect.objectContaining({ reservation_external_id: "reservation-2", source_reservation_external_id: "reservation-1" }),
    }));
  });
});

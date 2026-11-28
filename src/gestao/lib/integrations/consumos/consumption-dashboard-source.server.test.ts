import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
const mock = vi.hoisted(() => ({ accounts: vi.fn(), rooms: vi.fn(), configured: vi.fn(), read: vi.fn(), save: vi.fn(), after: vi.fn() }));
vi.mock("next/server", () => ({ after: mock.after }));
vi.mock("../operational-snapshot.server", () => ({ operationalSnapshotConfigured: mock.configured,
  readOperationalSnapshot: mock.read, saveOperationalSnapshot: mock.save }));
vi.mock("./consumos-client.server", () => ({ listConsumptionAccounts: mock.accounts, listConsumptionRooms: mock.rooms }));
import { clearConsumptionDashboardSourceCache, getConsumptionDashboardSourceForPage } from "./consumption-dashboard-source.server";

beforeEach(() => {
  clearConsumptionDashboardSourceCache();
  Object.values(mock).forEach(method => method.mockReset());
  vi.stubEnv("CONSUMOS_SOURCE", "production");
  vi.stubEnv("CONSUMOS_PRODUCTION_SERVICE_TOKEN", "synthetic-token");
  mock.configured.mockReturnValue(true);
  mock.rooms.mockResolvedValue([{ id: "room-synthetic", number: "1", stays_listing_id: null }]);
  mock.accounts.mockResolvedValue({ state: "ready", source: "production", accounts: [] });
  mock.save.mockResolvedValue(true);
});
afterEach(() => vi.unstubAllEnvs());

describe("saved consumption dashboard source", () => {
  it("serves the complete stored view immediately and revalidates actions on submit", async () => {
    mock.read.mockResolvedValue({ observedAt: "2026-10-03T10:00:00Z",
      data: { source: "production", accounts: [{ account_id: "synthetic" }], rooms: [] } });
    const result = await getConsumptionDashboardSourceForPage(new Date("2026-10-03T10:05:00Z"));
    expect(result).toMatchObject({ state: "stored", canOperate: true,
      result: { state: "ready", accounts: [{ account_id: "synthetic" }] } });
    expect(mock.accounts).not.toHaveBeenCalled();
    expect(mock.after).toHaveBeenCalledOnce();
  });

  it("persists only a complete account-and-room response", async () => {
    mock.read.mockResolvedValue(null);
    mock.accounts.mockResolvedValueOnce({ state: "unavailable", source: "production", issue: "page_shape" });
    expect((await getConsumptionDashboardSourceForPage()).result.state).toBe("unavailable");
    expect(mock.save).not.toHaveBeenCalled();
    expect((await getConsumptionDashboardSourceForPage()).result.state).toBe("ready");
    expect(mock.save).toHaveBeenCalledOnce();
  });
});

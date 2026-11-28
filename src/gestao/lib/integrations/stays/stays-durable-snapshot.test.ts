import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
const mock = vi.hoisted(() => ({ configured: vi.fn(), read: vi.fn(), save: vi.fn(), after: vi.fn(), coverage: vi.fn() }));
vi.mock("next/server", () => ({ after: mock.after }));
vi.mock("../operational-snapshot.server", () => ({ operationalSnapshotConfigured: mock.configured,
  readOperationalSnapshot: mock.read, saveOperationalSnapshot: mock.save }));
vi.mock("./stays-client.server", () => ({ StaysApiError: class StaysApiError extends Error {},
  StaysReadOnlyClient: class { getCoverage = mock.coverage; } }));
import { getStaysHospitalitySnapshotForPage } from "./stays-hospitality.server";

const env = { STAYS_INTEGRATION_ENABLED: "true", STAYS_ACCOUNT_URL: "https://synthetic-a.invalid",
  STAYS_LOGIN: "synthetic", STAYS_PASSWORD: "synthetic" };
const now = new Date("2026-10-03T12:00:00Z");
const stored = { state: "connected", complete: true, window: { from: "2026-01-01", to: "2099-12-31" },
  syncedAt: "2026-10-03T11:00:00Z", listings: [], reservations: [],
  metrics: { asOfDate: "2026-10-02" } };

describe("durable Stays page snapshot", () => {
  it("renders a complete saved snapshot before scheduling GET-only refresh", async () => {
    mock.configured.mockReturnValue(true);
    mock.read.mockResolvedValue({ data: stored, observedAt: "2026-10-03T11:00:00Z" });
    const result = await getStaysHospitalitySnapshotForPage(env, now);
    expect(result).toMatchObject({ state: "connected", sourceState: "stored", metrics: { asOfDate: "2026-10-03" } });
    expect(mock.coverage).not.toHaveBeenCalled();
    expect(mock.after).toHaveBeenCalledOnce();
  });
});

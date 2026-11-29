import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
const mock = vi.hoisted(() => ({ configured: vi.fn(), read: vi.fn(), save: vi.fn(), after: vi.fn(), coverage: vi.fn() }));
vi.mock("next/server", () => ({ after: mock.after }));
vi.mock("../operational-snapshot.server", () => ({ operationalSnapshotConfigured: mock.configured,
  readOperationalSnapshot: mock.read, saveOperationalSnapshot: mock.save }));
vi.mock("./stays-client.server", () => ({ StaysApiError: class StaysApiError extends Error {},
  StaysReadOnlyClient: class { getCoverage = mock.coverage; } }));
import { getStaysHospitalitySnapshotForPage } from "./stays-hospitality.server";

const env = { STAYS_BASE_URL: "https://synthetic-a.stays.net",
  STAYS_CLIENT_ID: "synthetic", STAYS_CLIENT_SECRET: "synthetic" };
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

  it("com tela aberta, só volta a baixar a coleção da Stays a cada 3 minutos", async () => {
    const conta = { ...env, STAYS_BASE_URL: "https://synthetic-b.stays.net" };
    const at = (seconds: number) => new Date(now.getTime() + seconds * 1_000);
    mock.after.mockReset(); mock.read.mockReset(); mock.coverage.mockReset();
    mock.configured.mockReturnValue(true);
    // Retrato salvo há 30 s: serve a tela e não agenda leitura nova.
    mock.read.mockResolvedValue({ data: stored, observedAt: at(-30).toISOString() });
    expect(await getStaysHospitalitySnapshotForPage(conta, now)).toMatchObject({ state: "connected", sourceState: "stored" });
    // A tela se atualiza sozinha a cada minuto: 60 s e 120 s depois, nada de chamada nova.
    await getStaysHospitalitySnapshotForPage(conta, at(60));
    await getStaysHospitalitySnapshotForPage(conta, at(120));
    expect(mock.after).not.toHaveBeenCalled();
    // Passados 3 minutos da leitura, agenda UMA atualização em segundo plano e continua mostrando a tela.
    expect(await getStaysHospitalitySnapshotForPage(conta, at(151))).toMatchObject({ state: "connected" });
    expect(mock.after).toHaveBeenCalledOnce();
    expect(mock.coverage).not.toHaveBeenCalled();
    expect(mock.read).toHaveBeenCalledOnce();
  });
});

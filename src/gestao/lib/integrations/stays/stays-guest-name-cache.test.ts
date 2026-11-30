import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
const stays = vi.hoisted(() => ({ guestName: vi.fn(), clients: 0 }));
// Cliente da Stays falso: conta quantas vezes a área pediu o nome de um hóspede.
vi.mock("./stays-client.server", () => ({
  StaysApiError: class extends Error {},
  StaysReadOnlyClient: class {
    constructor() { stays.clients += 1; }
    getReservationPrimaryGuestName(reference: string) { return stays.guestName(reference); }
  },
}));
vi.mock("./stays-connection.server", () => ({
  resolveStaysConnection: (environment: Record<string, string | undefined>) => environment.STAYS_OFF
    ? { state: "disabled", code: "STAYS_DISABLED", reason: "desligada" }
    : { state: "ready", source: "sistema-principal", baseUrl: "https://stays.invalid", login: "login", password: "senha", accountKey: "conta", accountScope: "conta" },
}));
vi.mock("../operational-snapshot.server", () => ({ operationalSnapshotConfigured: () => false, readOperationalSnapshot: vi.fn(), saveOperationalSnapshot: vi.fn() }));

import type { StaysReservationCore } from "./stays-contract";
import { getCachedPrimaryGuestNames, getVisiblePrimaryGuestNames } from "./stays-hospitality.server";

const ENV = {};
const reservation = (externalId: string, primaryGuestName: string | null = null) =>
  ({ externalId, reference: externalId.toUpperCase(), clientId: `client-${externalId}`, primaryGuestName }) as StaysReservationCore;

beforeEach(() => {
  stays.clients = 0;
  stays.guestName.mockReset();
});

describe("nomes de hóspede já buscados na Stays", () => {
  it("devolve só o que outra tela já buscou e ainda vale, sem chamar a Stays", async () => {
    const now = 1_000_000;
    stays.guestName.mockImplementation(async (reference: string) => (reference === "CACHE-A" ? "Hóspede Sintético" : null));
    await getVisiblePrimaryGuestNames([reservation("cache-a"), reservation("cache-b")], ENV, now);
    const calls = stays.guestName.mock.calls.length;
    const clients = stays.clients;

    const names = getCachedPrimaryGuestNames(["cache-a", "cache-b", "cache-c", "cache-a"], ENV, now + 1_000);
    expect([...names]).toEqual([["cache-a", "Hóspede Sintético"]]);
    // Nenhum pedido novo à Stays, nem cliente novo.
    expect(stays.guestName.mock.calls.length).toBe(calls);
    expect(stays.clients).toBe(clients);
  });

  it("nome vencido não volta, e sem a Stays ligada não há nome nenhum", async () => {
    const now = 2_000_000;
    stays.guestName.mockResolvedValue("Pessoa Sintética");
    await getVisiblePrimaryGuestNames([reservation("cache-d")], ENV, now);
    expect(getCachedPrimaryGuestNames(["cache-d"], ENV, now + 60_000).get("cache-d")).toBe("Pessoa Sintética");
    expect(getCachedPrimaryGuestNames(["cache-d"], ENV, now + 11 * 60_000).size).toBe(0);
    expect(getCachedPrimaryGuestNames(["cache-d"], { STAYS_OFF: "1" }, now + 60_000).size).toBe(0);
  });
});

import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
const mock = vi.hoisted(() => ({ configs: [] as Array<Record<string, unknown>>, coverage: vi.fn(), listings: vi.fn() }));
vi.mock("next/server", () => ({ after: vi.fn() }));
vi.mock("../operational-snapshot.server", () => ({ operationalSnapshotConfigured: () => false,
  readOperationalSnapshot: vi.fn(), saveOperationalSnapshot: vi.fn() }));
vi.mock("./stays-client.server", () => ({ StaysApiError: class StaysApiError extends Error {},
  StaysReadOnlyClient: class {
    constructor(config: Record<string, unknown>) { mock.configs.push(config); }
    getCoverage = mock.coverage;
    getListings = mock.listings;
  } }));

import { describeStaysReason, resolveStaysConnection, staysConnectionCacheScope } from "./stays-connection.server";
import { getStaysHospitalitySnapshot, getStaysListings, getStaysReservationDetail } from "./stays-hospitality.server";
import { getStaysConnectionStatus } from "./stays.server";
import { loadAuthorizedRealReservations } from "../../reservations/real-reservations.server";

const principal = { STAYS_BASE_URL: "https://conta-a.stays.net", STAYS_CLIENT_ID: "id-a", STAYS_CLIENT_SECRET: "segredo-a" };
const antiga = { STAYS_ACCOUNT_URL: "https://conta-b.stays.net", STAYS_LOGIN: "login-b", STAYS_PASSWORD: "senha-b" };
const now = new Date("2026-10-03T12:00:00Z");

beforeEach(() => { mock.configs.length = 0; mock.coverage.mockReset(); mock.listings.mockReset(); });

describe("resolveStaysConnection", () => {
  it("usa as variáveis do sistema principal e fica ligada sem STAYS_INTEGRATION_ENABLED", () => {
    expect(resolveStaysConnection(principal)).toEqual({
      state: "ready", source: "sistema-principal", baseUrl: "https://conta-a.stays.net",
      login: "id-a", password: "segredo-a", accountKey: "https://conta-a.stays.net:id-a", accountScope: "conta-a.stays.net",
    });
  });

  it("prefere o sistema principal quando os dois trios existem", () => {
    expect(resolveStaysConnection({ ...antiga, ...principal })).toMatchObject({
      state: "ready", source: "sistema-principal", login: "id-a", accountScope: "conta-a.stays.net",
    });
  });

  it("usa as variáveis antigas da área só quando nenhuma do sistema principal existe", () => {
    expect(resolveStaysConnection(antiga)).toMatchObject({
      state: "ready", source: "area-antiga", baseUrl: "https://conta-b.stays.net", login: "login-b", password: "senha-b",
    });
    expect(resolveStaysConnection({ ...antiga, STAYS_BASE_URL: "  ", STAYS_CLIENT_ID: "", STAYS_CLIENT_SECRET: undefined }))
      .toMatchObject({ state: "ready", source: "area-antiga" });
  });

  it("trio do sistema principal pela metade não troca em silêncio para as credenciais antigas", () => {
    for (const falta of ["STAYS_BASE_URL", "STAYS_CLIENT_ID", "STAYS_CLIENT_SECRET"] as const) {
      const resultado = resolveStaysConnection({ ...antiga, ...principal, [falta]: "" });
      expect(resultado).toMatchObject({ state: "missing", code: "STAYS_CONFIG_MISSING", missing: [falta] });
      expect(JSON.stringify(resultado)).not.toContain("conta-b");
      expect(JSON.stringify(resultado)).not.toContain("senha-b");
    }
  });

  it("continua ligada com STAYS_INTEGRATION_ENABLED=true ou com qualquer outro valor", () => {
    expect(resolveStaysConnection({ ...principal, STAYS_INTEGRATION_ENABLED: "true" }).state).toBe("ready");
    expect(resolveStaysConnection({ ...principal, STAYS_INTEGRATION_ENABLED: "" }).state).toBe("ready");
    expect(resolveStaysConnection({ ...principal, STAYS_INTEGRATION_ENABLED: "0" }).state).toBe("ready");
  });

  it("só desliga com a chave de emergência STAYS_INTEGRATION_ENABLED=false", () => {
    for (const value of ["false", "FALSE", " false "]) {
      const connection = resolveStaysConnection({ ...principal, ...antiga, STAYS_INTEGRATION_ENABLED: value });
      expect(connection).toMatchObject({ state: "disabled", code: "STAYS_DISABLED" });
      expect(connection.state === "disabled" && connection.reason).toContain("STAYS_INTEGRATION_ENABLED=false");
    }
  });

  it("diz quais variáveis faltam, sem mostrar valor nenhum", () => {
    expect(resolveStaysConnection({})).toMatchObject({
      state: "missing", code: "STAYS_CONFIG_MISSING",
      missing: ["STAYS_BASE_URL", "STAYS_CLIENT_ID", "STAYS_CLIENT_SECRET"],
    });
    const partial = resolveStaysConnection({ STAYS_BASE_URL: principal.STAYS_BASE_URL, STAYS_CLIENT_ID: "id-secreto", STAYS_CLIENT_SECRET: "  " });
    expect(partial).toMatchObject({ state: "missing", missing: ["STAYS_CLIENT_SECRET"] });
    expect(partial.state === "missing" && partial.reason).toContain("STAYS_CLIENT_SECRET");
    expect(JSON.stringify(partial)).not.toContain("id-secreto");
  });

  it("recusa endereço que não é https://<conta>.stays.net, sem repetir o valor", () => {
    for (const url of ["http://conta-a.stays.net", "https://exemplo.invalid", "conta-a.stays.net", "https://stays.net.exemplo.com"]) {
      const connection = resolveStaysConnection({ ...principal, STAYS_BASE_URL: url });
      expect(connection).toMatchObject({ state: "invalid", code: "STAYS_CONFIG_INVALID", variable: "STAYS_BASE_URL" });
      expect(JSON.stringify(connection)).not.toContain(url);
    }
  });

  it("normaliza o endereço (barra final, caminho e espaços) para a mesma conta", () => {
    expect(resolveStaysConnection({ ...principal, STAYS_BASE_URL: " https://conta-a.stays.net/ " })).toMatchObject({
      state: "ready", baseUrl: "https://conta-a.stays.net", accountKey: "https://conta-a.stays.net:id-a",
    });
  });

  it("gera trecho de chave de cache sem credencial", () => {
    expect(staysConnectionCacheScope(principal)).toBe("ready:conta-a.stays.net");
    expect(staysConnectionCacheScope({})).toBe("missing");
    expect(staysConnectionCacheScope({ ...principal, STAYS_INTEGRATION_ENABLED: "false" })).toBe("disabled");
  });
});

describe("describeStaysReason", () => {
  it("traduz código técnico e preserva mensagens já legíveis", () => {
    expect(describeStaysReason("STAYS_HTTP_ERROR")).toContain("recusou a consulta");
    expect(describeStaysReason("STAYS_HTTP_ERROR")).toContain("(STAYS_HTTP_ERROR)");
    expect(describeStaysReason("Credenciais da Stays ausentes.")).toBe("Credenciais da Stays ausentes.");
  });
});

describe("leituras da área usam o ponto único de conexão", () => {
  it("consulta a Stays com as credenciais do sistema principal, sem flag de habilitação", async () => {
    mock.coverage.mockResolvedValue({ listings: [], reservations: [], truncated: { listings: false, reservations: false },
      syncedAt: "2026-10-03T12:00:00.000Z", window: { from: "2026-01-01", to: "2099-12-31" } });
    const snapshot = await getStaysHospitalitySnapshot(principal, now);
    expect(snapshot.state).toBe("connected");
    expect(mock.configs[0]).toMatchObject({ baseUrl: "https://conta-a.stays.net", login: "id-a", password: "segredo-a" });
  });

  it("sem credencial não consulta nada e explica o que falta", async () => {
    const snapshot = await getStaysHospitalitySnapshot({}, now);
    expect(snapshot).toMatchObject({ state: "unavailable" });
    expect(snapshot.state !== "connected" && snapshot.reason).toContain("STAYS_BASE_URL");
    await expect(getStaysListings({})).resolves.toEqual([]);
    await expect(getStaysReservationDetail("ABC", {})).resolves.toMatchObject({ state: "unavailable" });
    await expect(getStaysConnectionStatus({} as NodeJS.ProcessEnv, now)).resolves.toEqual({
      state: "unavailable", source: "synthetic", reason: "STAYS_CONFIG_MISSING" });
    expect(mock.configs).toHaveLength(0);
  });

  it("chave de emergência desliga todas as leituras", async () => {
    const off = { ...principal, STAYS_INTEGRATION_ENABLED: "false" };
    await expect(getStaysHospitalitySnapshot(off, now)).resolves.toMatchObject({ state: "disabled" });
    await expect(getStaysListings(off)).resolves.toEqual([]);
    await expect(getStaysConnectionStatus(off as unknown as NodeJS.ProcessEnv, now)).resolves.toEqual({ state: "disabled", source: "synthetic" });
    expect(mock.configs).toHaveLength(0);
  });

  it("carregamento restrito de reservas reais também usa a conexão do sistema principal", async () => {
    const coverage = { listings: [], reservations: [], truncated: { listings: false, reservations: false },
      syncedAt: "2026-10-03T12:00:00.000Z", window: { from: "2026-01-01", to: "2099-12-31" } };
    mock.coverage.mockResolvedValue(coverage);
    const restricted = { VERCEL_ENV: "preview", REAL_DATA_ACCESS_ENABLED: "true" };
    await expect(loadAuthorizedRealReservations({ authorizationMarker: "1", environment: { ...restricted, ...principal }, now }))
      .resolves.toMatchObject({ coverage });
    expect(mock.configs[0]).toMatchObject({ baseUrl: "https://conta-a.stays.net", login: "id-a", password: "segredo-a" });
    await expect(loadAuthorizedRealReservations({ authorizationMarker: "1", environment: restricted, now }))
      .rejects.toThrow("Configuração restrita indisponível.");
  });
});

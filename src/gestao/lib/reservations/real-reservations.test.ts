import { describe, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));

import { loadAuthorizedRealReservations } from "./real-reservations.server";

const preview = {
  VERCEL_ENV: "preview",
  REAL_DATA_ACCESS_ENABLED: "true",
};

describe("carregamento restrito de reservas reais", () => {
  it.each([
    ["produção", "1", { ...preview, VERCEL_ENV: "production" }],
    ["flag desligada", "1", { ...preview, REAL_DATA_ACCESS_ENABLED: "false" }],
    ["marcador ausente", null, preview],
  ])("não consulta a Stays quando bloqueado por %s", async (_case, marker, environment) => {
    const getCoverage = vi.fn();
    await expect(loadAuthorizedRealReservations({
      authorizationMarker: marker,
      environment,
      now: new Date("2026-07-26T12:00:00Z"),
      getCoverage,
    })).resolves.toBeNull();
    expect(getCoverage).not.toHaveBeenCalled();
  });

  it("consulta somente a janela autorizada após as duas validações", async () => {
    const coverage = {
      listings: [],
      reservations: [],
      truncated: { listings: false, reservations: false },
      syncedAt: "2026-07-26T12:00:00.000Z",
      window: { from: "2026-01-01", to: "2099-12-31" },
    };
    const getCoverage = vi.fn(async () => coverage);
    await expect(loadAuthorizedRealReservations({
      authorizationMarker: "1",
      environment: preview,
      now: new Date("2026-07-26T12:00:00Z"),
      getCoverage,
    })).resolves.toEqual({ coverage, window: coverage.window });
    expect(getCoverage).toHaveBeenCalledWith(coverage.window);
  });
});

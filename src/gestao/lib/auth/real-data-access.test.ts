import { describe, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));

import { auditRealDataAccess, authorizeRealDataRequest } from "./real-data-access.server";

const enabled = {
  VERCEL_ENV: "preview",
  REAL_DATA_ACCESS_ENABLED: "true",
  REAL_DATA_ACCESS_USERNAME: "director@example.test",
  REAL_DATA_ACCESS_PASSWORD: "synthetic-strong-password",
};

function basic(user: string, password: string) {
  return `Basic ${Buffer.from(`${user}:${password}`).toString("base64")}`;
}

describe("gate temporário de dados reais", () => {
  it("nega por padrão mesmo com credenciais corretas", () => {
    expect(authorizeRealDataRequest(basic("director@example.test", "synthetic-strong-password"), {
      ...enabled,
      REAL_DATA_ACCESS_ENABLED: "false",
    })).toBe(false);
    expect(authorizeRealDataRequest(basic("director@example.test", "synthetic-strong-password"), {})).toBe(false);
  });

  it("nega sempre em produção mesmo se flags e credenciais forem copiadas", () => {
    expect(authorizeRealDataRequest(
      basic("director@example.test", "synthetic-strong-password"),
      { ...enabled, VERCEL_ENV: "production" },
    )).toBe(false);
  });

  it("nega configuração incompleta e credenciais inválidas", () => {
    expect(authorizeRealDataRequest(null, enabled)).toBe(false);
    expect(authorizeRealDataRequest("Bearer synthetic", enabled)).toBe(false);
    expect(authorizeRealDataRequest(basic("wrong", "synthetic-strong-password"), enabled)).toBe(false);
    expect(authorizeRealDataRequest(basic("director@example.test", "wrong"), enabled)).toBe(false);
    expect(authorizeRealDataRequest(basic("director@example.test", "synthetic-strong-password"), {
      REAL_DATA_ACCESS_ENABLED: "true",
    })).toBe(false);
  });

  it("autoriza somente quando flag e os dois segredos server-side conferem", () => {
    expect(authorizeRealDataRequest(
      basic("director@example.test", "synthetic-strong-password"),
      enabled,
    )).toBe(true);
  });

  it("audita somente campos agregados allowlisted", () => {
    const info = vi.spyOn(console, "info").mockImplementation(() => undefined);
    auditRealDataAccess("loaded", {
      environment: "preview",
      listings: 11,
      reservations: 60,
      window: "2026-06-01/2026-07-26",
    });
    const record = JSON.parse(String(info.mock.calls[0][0]));
    expect(record).toEqual({
      event: "real_data_access",
      outcome: "loaded",
      environment: "preview",
      listings: 11,
      reservations: 60,
      window: "2026-06-01/2026-07-26",
    });
    expect(JSON.stringify(record)).not.toContain("authorization");
    expect(JSON.stringify(record)).not.toContain("guest");
    info.mockRestore();
  });

});

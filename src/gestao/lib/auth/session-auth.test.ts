import { describe, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));

import { allPageKeys } from "./app-access";
import { configuredAdministratorIdentity, createSessionToken, getSessionIdentity, hashPassword, verifyDirectorCredentials, verifySessionToken } from "./session-auth.server";

describe("sessão do Diretor", () => {
  it("valida credenciais sem fallback quando configuração está incompleta", () => {
    const environment = {
      APP_ACCESS_ENABLED: "true",
      APP_ACCESS_USERNAME: "director-test",
      APP_ACCESS_PASSWORD_HASH: hashPassword("synthetic-password", "00112233445566778899aabbccddeeff"),
    };
    expect(verifyDirectorCredentials("director-test", "synthetic-password", environment)).toBe(true);
    expect(verifyDirectorCredentials("  DIRECTOR-TEST ", "synthetic-password", environment)).toBe(true);
    expect(verifyDirectorCredentials("director-test", "wrong", environment)).toBe(false);
    expect(verifyDirectorCredentials("director-test", "synthetic-password", {})).toBe(false);
  });

  it("concede todas as páginas ao administrador configurado", () => {
    const environment = {
      APP_ACCESS_ENABLED: "true",
      APP_ACCESS_USERNAME: "director-test",
      APP_ACCESS_PASSWORD_HASH: hashPassword("synthetic-password", "00112233445566778899aabbccddeeff"),
    };
    expect(configuredAdministratorIdentity("DIRECTOR-TEST", "synthetic-password", environment)).toEqual({
      username: "director-test",
      pageAccess: allPageKeys,
      legacy: true,
    });
    expect(configuredAdministratorIdentity("director-test", "wrong", environment)).toBeNull();
  });

  it("assina, detecta alteração e expira a sessão", () => {
    const now = Date.parse("2026-07-26T12:00:00Z");
    const token = createSessionToken("synthetic-session-secret", now, 60);
    expect(verifySessionToken(token, "synthetic-session-secret", now + 59_000)).toBe(true);
    expect(verifySessionToken(token, "wrong-secret", now)).toBe(false);
    expect(verifySessionToken(`${token}x`, "synthetic-session-secret", now)).toBe(false);
    expect(verifySessionToken(token, "synthetic-session-secret", now + 60_000)).toBe(false);
  });

  it("invalida uma sessão que só tinha páginas retiradas", () => {
    const now = Date.parse("2026-08-26T12:00:00Z");
    const token = createSessionToken("synthetic-session-secret", {
      username: "synthetic-operator",
      pageAccess: ["dashboards" as never],
    }, now, 60);
    expect(getSessionIdentity(token, "synthetic-session-secret", {}, now)).toBeNull();
  });
});

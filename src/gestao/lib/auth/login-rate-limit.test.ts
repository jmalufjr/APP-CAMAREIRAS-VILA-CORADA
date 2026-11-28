import { describe, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));

import { clearLoginFailures, loginAllowed, recordLoginFailure } from "./login-rate-limit.server";

describe("limite de tentativas de login", () => {
  it("bloqueia após cinco falhas e libera após a janela", () => {
    const key = "synthetic-client";
    clearLoginFailures(key);
    for (let attempt = 0; attempt < 5; attempt += 1) recordLoginFailure(key, 1_000);
    expect(loginAllowed(key, 1_001)).toBe(false);
    expect(loginAllowed(key, 1_000 + 15 * 60 * 1_000)).toBe(true);
  });

  it("limpa falhas após autenticação válida", () => {
    const key = "synthetic-success";
    recordLoginFailure(key, 1_000);
    clearLoginFailures(key);
    expect(loginAllowed(key, 1_001)).toBe(true);
  });
});

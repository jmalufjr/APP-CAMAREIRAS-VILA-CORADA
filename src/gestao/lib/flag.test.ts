import { afterEach, describe, expect, it, vi } from "vitest";
import { gestaoEnabled } from "./flag";

describe("chave liga/desliga da area /gestao", () => {
  afterEach(() => vi.unstubAllEnvs());

  it("so liga com o texto exato true", () => {
    vi.stubEnv("GESTAO_ENABLED", "true");
    expect(gestaoEnabled()).toBe(true);
  });

  it("fica desligada com a variavel ausente ou com qualquer outro valor", () => {
    vi.stubEnv("GESTAO_ENABLED", undefined);
    expect(gestaoEnabled()).toBe(false);
    for (const valor of ["", "false", "TRUE", "True", "1", "yes", " true", "true "]) {
      vi.stubEnv("GESTAO_ENABLED", valor);
      expect(gestaoEnabled()).toBe(false);
    }
  });

  it("le a variavel a cada chamada, sem guardar o valor", () => {
    vi.stubEnv("GESTAO_ENABLED", "true");
    expect(gestaoEnabled()).toBe(true);
    vi.stubEnv("GESTAO_ENABLED", "false");
    expect(gestaoEnabled()).toBe(false);
  });
});

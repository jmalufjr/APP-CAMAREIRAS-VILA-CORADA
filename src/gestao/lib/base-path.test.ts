import { describe, expect, it } from "vitest";
import { GESTAO_BASE, gestaoPath, isGestaoPath, stripGestaoPath } from "./base-path";

describe("helper de caminho da area /gestao", () => {
  it("monta a URL real a partir do caminho interno", () => {
    expect(GESTAO_BASE).toBe("/gestao");
    expect(gestaoPath("/")).toBe("/gestao");
    expect(gestaoPath("")).toBe("/gestao");
    expect(gestaoPath("/reservas")).toBe("/gestao/reservas");
    expect(gestaoPath("reservas")).toBe("/gestao/reservas");
    expect(gestaoPath("/api/auth/login")).toBe("/gestao/api/auth/login");
    expect(gestaoPath("/login?error=1")).toBe("/gestao/login?error=1");
    expect(gestaoPath("/fiscal/notas?mes=2026-11#topo")).toBe("/gestao/fiscal/notas?mes=2026-11#topo");
    expect(gestaoPath("/banks/banco-do-brasil-logo.svg")).toBe("/gestao/banks/banco-do-brasil-logo.svg");
  });

  it("devolve o caminho interno a partir da URL real", () => {
    expect(stripGestaoPath("/gestao")).toBe("/");
    expect(stripGestaoPath("/gestao/")).toBe("/");
    expect(stripGestaoPath("/gestao/x")).toBe("/x");
    expect(stripGestaoPath("/gestao/reservas/mapa")).toBe("/reservas/mapa");
    expect(stripGestaoPath("/gestao/api/lotes?x=1")).toBe("/api/lotes?x=1");
    expect(stripGestaoPath("/gestaoX")).toBe("/gestaoX");
    expect(stripGestaoPath("/")).toBe("/");
    expect(stripGestaoPath("/dashboard")).toBe("/dashboard");
  });

  it("reconhece so /gestao e o que esta abaixo dele", () => {
    expect(isGestaoPath("/gestao")).toBe(true);
    expect(isGestaoPath("/gestao/")).toBe(true);
    expect(isGestaoPath("/gestao/x")).toBe(true);
    expect(isGestaoPath("/gestao/reservas/x.png")).toBe(true);
    expect(isGestaoPath("/gestaoX")).toBe(false);
    expect(isGestaoPath("/gestao-nova")).toBe(false);
    expect(isGestaoPath("/")).toBe(false);
    expect(isGestaoPath("")).toBe(false);
    expect(isGestaoPath("/dashboard")).toBe(false);
    expect(isGestaoPath("/api/gestao")).toBe(false);
    expect(isGestaoPath("/Gestao")).toBe(false);
  });

  it("endereco codificado com %XX tambem e reconhecido como a area", () => {
    for (const real of ["/%67estao", "/%67estao/reservas", "/gest%61o/api/lotes", "/gestao%2Freservas", "/gestao%2freservas", "/%67%65%73%74%61%6f/x"]) {
      expect(isGestaoPath(real)).toBe(true);
    }
    expect(stripGestaoPath("/%67estao")).toBe("/");
    expect(stripGestaoPath("/%67estao/reservas")).toBe("/reservas");
    expect(stripGestaoPath("/gestao%2Fapi%2Flotes")).toBe("/api/lotes");
    expect(stripGestaoPath("/gestao/reservas/ABC%20D")).toBe("/reservas/ABC D");
    // fora da area continua fora, e o caminho volta como veio
    expect(isGestaoPath("/%67estaoX")).toBe(false);
    expect(isGestaoPath("/dashboard%2Fgestao")).toBe(false);
    expect(isGestaoPath("/GESTAO/reservas")).toBe(false);
    expect(stripGestaoPath("/dash%62oard")).toBe("/dash%62oard");
    // codificacao dupla nao e desfeita duas vezes; sequencia malformada nao lanca erro
    expect(isGestaoPath("/%2567estao")).toBe(false);
    expect(isGestaoPath("/gestao/%E0%A4%A")).toBe(true);
    expect(isGestaoPath("/%67estao/%E0%A4%A")).toBe(true);
    expect(isGestaoPath("/%")).toBe(false);
  });

  it("ida e volta preserva o caminho interno, com e sem query", () => {
    for (const interno of ["/", "/reservas", "/reservas/ABC-1", "/api/fiscal/sync", "/consumo?mes=2026-11"]) {
      expect(stripGestaoPath(gestaoPath(interno))).toBe(interno);
      expect(isGestaoPath(gestaoPath(interno))).toBe(true);
    }
  });
});

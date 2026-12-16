import { describe, expect, it } from "vitest";

import { desvioDaBorda, mapaDoVidro } from "@/lib/vidro-liquido";

describe("vidro liquido do menu", () => {
  it("entorta mais na beirada e nada no fim da faixa curva", () => {
    const desvio = desvioDaBorda(24, 70);
    expect(desvio.every((valor) => Number.isFinite(valor) && valor >= 0)).toBe(true);
    expect(Math.max(...desvio.slice(0, 32))).toBeGreaterThan(10);
    expect(desvio.at(-1)).toBeLessThan(0.1);
  });

  it("deixa o meio do painel sem desvio e puxa a beirada para dentro", () => {
    const largura = 120;
    const { pontos, escala } = mapaDoVidro({ largura, altura: 200, raio: 26, borda: 24, espessura: 70 });
    const ponto = (x: number, y: number) => [...pontos.slice((y * largura + x) * 4, (y * largura + x) * 4 + 2)];
    expect(ponto(60, 100)).toEqual([128, 128]);
    expect(ponto(largura - 3, 100)[0]).toBeLessThan(100);
    expect(ponto(2, 100)[0]).toBeGreaterThan(156);
    expect(escala).toBeGreaterThan(0);
  });
});

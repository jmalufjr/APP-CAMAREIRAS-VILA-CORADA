import { execFileSync } from "node:child_process";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { ehFaixa, lerCor, paraOklch, temaDeclaracao, traduzir } from "../../../scripts/tema-gestao/postcss-tema-gestao.mjs";

const raiz = path.resolve(__dirname, "../../..");

describe("tema do site na área de gestão", () => {
  it("troca cor fixa por variável do tema, com a cor original como reserva", () => {
    expect(temaDeclaracao("color", "#241f20")).toBe("var(--gt-fg-241f20,#241f20)");
    expect(temaDeclaracao("background", "#fff")).toBe("var(--gt-bg-ffffff,#fff)");
    expect(temaDeclaracao("border", "1px solid #ded7cd")).toBe("1px solid var(--gt-bd-ded7cd,#ded7cd)");
    expect(temaDeclaracao("--wine", "#451525")).toBe("var(--gt-tk-451525,#451525)");
    expect(temaDeclaracao("box-shadow", "0 3px 10px #45152524")).toBe("0 3px 10px var(--gt-sh-45152524,#45152524)");
    expect(temaDeclaracao("color", "rgba(255,255,255,.5)")).toBe("var(--gt-fg-ffffff80,rgba(255,255,255,.5))");
  });

  it("não mexe no que não é cor nem em nome de variável", () => {
    expect(temaDeclaracao("width", "100%")).toBeNull();
    expect(temaDeclaracao("font", "600 10px ui-monospace,monospace")).toBeNull();
    expect(temaDeclaracao("background", "var(--white)")).toBeNull();
    expect(temaDeclaracao("color", "currentColor")).toBeNull();
    expect(temaDeclaracao("background", "url(#a) #fff")).toBeNull();
  });

  it("tons-base da área viram os tons exatos do site em cada tema", () => {
    expect(traduzir("tk", "451525", "claro")).toBe("#5a2025"); // vinho -> bordô (--primary)
    expect(traduzir("bg", "f6f3ed", "claro")).toBe("#f9f9f7"); // papel -> --background
    expect(traduzir("bg", "f6f3ed", "bordo")).toBe("#5a2025");
    expect(traduzir("bg", "ffffff", "bordo")).toBe("#692730"); // cartão -> --card do escuro bordô
    expect(traduzir("bg", "ffffff", "azul")).toBe("#434f72");
    expect(traduzir("fg", "241f20", "azul")).toBe("#f9f9f7");
    expect(traduzir("bg", "451525", "bordo")).toBe("#f9f9f7"); // botão vinho -> --primary do escuro
    expect(traduzir("fg", "ffffff", "bordo")).toBe("#5a2025"); // texto do botão -> --primary-foreground
  });

  it("faixa vinho do mapa vira o tom da barra lateral no escuro, com texto claro", () => {
    const mapa = "src/app/gestao/reservas/mapa/reservation-map.module.css";
    expect(ehFaixa(mapa, ".hero")).toBe(true);
    expect(ehFaixa(mapa, ".mapTable thead th.unitHeading")).toBe(true);
    expect(ehFaixa(mapa, ".toolbar button:focus-visible,.hero a:focus-visible")).toBe(false); // lista mista não é faixa
    expect(ehFaixa("src/gestao/outra-tela.module.css", ".hero")).toBe(false);
    expect(temaDeclaracao("background", "var(--map-wine)", true)).toBe("var(--gt-faixa,var(--map-wine))");
    expect(temaDeclaracao("color", "#fffaf5", true)).toBe("var(--gt-ff-fffaf5,#fffaf5)");
    expect(traduzir("ff", "e4c998", "bordo")).toBe("#e8b85c"); // dourado da faixa -> dourado do escuro
    expect(traduzir("ff", "fffaf5", "claro")).toBe(traduzir("fg", "fffaf5", "claro"));
  });

  it("creme quase neutro no escuro vira o cartão um pouco mais claro, não oliva", () => {
    const hoje = traduzir("bg", "f5ecd9", "bordo");
    const fimDeSemana = traduzir("bg", "f7f1e9", "bordo");
    expect(hoje).not.toBe(fimDeSemana); // as duas colunas continuam distintas
    expect(paraOklch(lerCor(hoje)!).H).toBeLessThan(40); // matiz bordô, longe do oliva (~90)
    expect(paraOklch(lerCor(hoje)!).L).toBeGreaterThan(paraOklch(lerCor("#692730")!).L);
  });

  it("gestao-tema.css está em dia com os CSS da área", () => {
    expect(() => execFileSync(process.execPath, [path.join(raiz, "scripts/tema-gestao/gerar.mjs"), "--conferir"], { stdio: "pipe" })).not.toThrow();
  });
});

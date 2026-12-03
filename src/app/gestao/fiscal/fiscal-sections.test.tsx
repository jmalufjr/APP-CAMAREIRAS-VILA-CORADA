import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

const navigation = vi.hoisted(() => ({ pathname: "/gestao/fiscal" }));
vi.mock("next/navigation", () => ({ usePathname: () => navigation.pathname }));

import { FiscalSectionNav } from "./fiscal-section-nav";
import { activeFiscalSection, fiscalSectionHref, fiscalSections, legacyFiscalRedirect } from "./fiscal-sections";

describe("seções da área fiscal", () => {
  it("são sete, na ordem combinada, cada uma com página própria", () => {
    expect(fiscalSections.map(section => `${section.label} -> ${section.path}`)).toEqual([
      "Visão geral -> /fiscal",
      "Emitir notas -> /fiscal/emissao",
      "Notas emitidas -> /fiscal/emitidas",
      "Notas recebidas -> /fiscal/recebidas",
      "Produtos -> /fiscal/produtos",
      "Contabilidade -> /fiscal/contabilidade",
      "Situação -> /fiscal/situacao",
    ]);
    for (const section of fiscalSections) {
      expect(existsSync(path.resolve(__dirname, "..", `.${section.path}`, "page.tsx")), section.path).toBe(true);
    }
  });

  it("os endereços antigos continuam existindo como página (redirecionamento)", () => {
    for (const legacy of ["notas", "sieg", "cobertura"]) expect(existsSync(path.resolve(__dirname, legacy, "page.tsx")), legacy).toBe(true);
  });

  it("marca a seção de endereço mais específico", () => {
    expect(activeFiscalSection("/gestao/fiscal")).toBe("overview");
    expect(activeFiscalSection("/gestao/fiscal/")).toBe("overview");
    expect(activeFiscalSection("/gestao/fiscal/emissao")).toBe("issue");
    expect(activeFiscalSection("/gestao/fiscal/emitidas?origem=portal")).toBe("issued");
    expect(activeFiscalSection("/gestao/fiscal/recebidas")).toBe("received");
    expect(activeFiscalSection("/gestao/fiscal/produtos")).toBe("products");
    expect(activeFiscalSection("/gestao/fiscal/contabilidade?mes=2026-11")).toBe("accounting");
    expect(activeFiscalSection("/gestao/fiscal/situacao")).toBe("health");
    expect(activeFiscalSection("/gestao/fiscalizacao")).toBeNull();
    expect(activeFiscalSection("/gestao/reservas")).toBeNull();
    expect(fiscalSectionHref("health")).toBe("/gestao/fiscal/situacao");
  });

  it("o seletor do celular mostra as sete seções e marca só a atual, pelo endereço", () => {
    navigation.pathname = "/gestao/fiscal/recebidas";
    const html = renderToStaticMarkup(<FiscalSectionNav />);
    for (const section of fiscalSections) expect(html).toContain(`>${section.label}</a>`);
    expect(html.match(/aria-current="page"/g)).toHaveLength(1);
    expect(html).toMatch(/<a [^>]*aria-current="page"[^>]*href="\/gestao\/fiscal\/recebidas"/);
    // Nada de sigla técnica no seletor.
    expect(html).not.toMatch(/SIEG|ADN|NSU|SEFIN/);
  });

  it("o menu de seis cartões numerados saiu: sem número, sem frase por seção, e a folha dele não existe mais", () => {
    navigation.pathname = "/gestao/fiscal";
    const html = renderToStaticMarkup(<FiscalSectionNav />);
    expect(html).not.toMatch(/>0[1-6]</);
    expect(html).not.toContain("<strong>");
    for (const section of fiscalSections) expect(html).not.toContain(section.detail);
    expect(existsSync(path.resolve(__dirname, "fiscal-layout.module.css"))).toBe(false);
    // No computador ele não é desenhado: a única regra fora de @media é display: none (ver _ui/kit.test.tsx).
    const css = readFileSync(path.resolve(__dirname, "_ui", "fiscal-kit.module.css"), "utf8");
    expect(css.split("@media")[0]).toMatch(/\.switcher \{ display: none; \}/);
  });
});

describe("endereços antigos", () => {
  it("notas emitidas pelo sistema vão para Notas emitidas, com o filtro equivalente", () => {
    expect(legacyFiscalRedirect("notas")).toBe("/gestao/fiscal/emitidas");
    expect(legacyFiscalRedirect("notas", { situacao: "issued" })).toBe("/gestao/fiscal/emitidas?estado=emitida");
    expect(legacyFiscalRedirect("notas", { situacao: "cancelled", pagina: "3" })).toBe("/gestao/fiscal/emitidas?estado=cancelada&pagina=3");
    expect(legacyFiscalRedirect("notas", { situacao: "all" })).toBe("/gestao/fiscal/emitidas");
  });

  it("a consulta ao portal nacional é preservada: emitidas e avisos em Notas emitidas, recebidas na aba de serviços", () => {
    expect(legacyFiscalRedirect("notas", { fonte: "adn" })).toBe("/gestao/fiscal/emitidas?origem=portal");
    expect(legacyFiscalRedirect("notas", { fonte: "adn", tipo: "emitidas", pagina: "2" })).toBe("/gestao/fiscal/emitidas?origem=portal&pagina=2");
    expect(legacyFiscalRedirect("notas", { fonte: "adn", tipo: "eventos" })).toBe("/gestao/fiscal/emitidas?origem=portal&tipo=eventos");
    expect(legacyFiscalRedirect("notas", { fonte: "adn", tipo: "recebidas" })).toBe("/gestao/fiscal/recebidas?aba=nfse");
  });

  it("o retorno do botão antigo de busca cai em Situação com o resultado", () => {
    expect(legacyFiscalRedirect("notas", { fonte: "adn", resultado: "importado" })).toBe("/gestao/fiscal/situacao?resultado=importado");
    expect(legacyFiscalRedirect("notas", { fonte: "adn", resultado: "falha" })).toBe("/gestao/fiscal/situacao?resultado=falha");
    expect(legacyFiscalRedirect("notas", { fonte: "adn", resultado: "<script>" })).toBe("/gestao/fiscal/emitidas?origem=portal");
  });

  it("o acervo importado e a cobertura vão para o Arquivo histórico, com os mesmos filtros", () => {
    expect(legacyFiscalRedirect("sieg")).toBe("/gestao/fiscal/recebidas?aba=arquivo");
    expect(legacyFiscalRedirect("sieg", { modelo: "CTE", papel: "recipient", periodo: "2026-03", pagina: "2" }))
      .toBe("/gestao/fiscal/recebidas?aba=arquivo&modelo=CTE&papel=recipient&mes=2026-03&pagina=2");
    expect(legacyFiscalRedirect("sieg", { modelo: "NFSE", papel: "x", periodo: "2026-13", pagina: "-1" })).toBe("/gestao/fiscal/recebidas?aba=arquivo");
    expect(legacyFiscalRedirect("sieg", { modelo: ["NFE", "CTE"] })).toBe("/gestao/fiscal/recebidas?aba=arquivo&modelo=NFE");
    expect(legacyFiscalRedirect("cobertura")).toBe("/gestao/fiscal/recebidas?aba=arquivo&meses=abertos");
  });
});

import { existsSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { appPages } from "@/gestao/lib/auth/app-access";
import { fiscalSections } from "@/app/gestao/fiscal/fiscal-sections";
import { gestaoPath } from "@/gestao/lib/base-path";
import {
  GESTAO_HOME_PATH,
  activeChildHref,
  gestaoMenuItems,
  gestaoMenuItemsFor,
  isGestaoArea,
} from "./gestao-menu";

const hrefs = gestaoMenuItems.map((item) => item.href);

describe("subitens de Gestão no menu do sistema principal", () => {
  it("lista as telas pedidas, na ordem, com as que antes so existiam na barra da area", () => {
    expect(gestaoMenuItems.map((item) => `${item.section}: ${item.label} -> ${item.href}`)).toEqual([
      "Hospedagem: Reservas -> /gestao/reservas",
      "Hospedagem: Mapa de reservas -> /gestao/reservas/mapa",
      "Hospedagem: Recepção -> /gestao/recepcao",
      "Hospedagem: Consumo -> /gestao/consumo",
      "Hospedagem: Lotes -> /gestao/lotes",
      "Financeiro: Contas -> /gestao/financeiro/contas",
      "Financeiro: Transações -> /gestao/financeiro/transacoes",
      "Financeiro: Conciliação bancária -> /gestao/financeiro/conciliacao",
      "Fiscal: Visão geral -> /gestao/fiscal",
      "Fiscal: Emitir notas -> /gestao/fiscal/emissao",
      "Fiscal: Notas emitidas -> /gestao/fiscal/emitidas",
      "Fiscal: Notas recebidas -> /gestao/fiscal/recebidas",
    ]);
  });

  it("nao repete endereco e mantem cada secao junta", () => {
    expect(new Set(hrefs).size).toBe(hrefs.length);
    const sections = gestaoMenuItems.map((item) => item.section);
    expect(sections.filter((section, index) => section !== sections[index - 1])).toEqual(["Hospedagem", "Financeiro", "Fiscal"]);
  });

  it("cobre toda tela liberada da area (app-access)", () => {
    for (const page of appPages) expect(hrefs).toContain(gestaoPath(page.href));
  });

  it("cada subitem aponta para uma pagina que existe", () => {
    for (const href of hrefs) {
      const file = path.resolve(__dirname, "../../../app", `.${href}`, "page.tsx");
      expect(existsSync(file), href).toBe(true);
    }
  });

  it("chave desligada: nenhum subitem", () => {
    expect(gestaoMenuItemsFor(false)).toEqual([]);
    expect(gestaoMenuItemsFor(true)).toBe(gestaoMenuItems);
  });

  it("os subitens fiscais usam os mesmos nomes e enderecos da barra interna da area", () => {
    const internal = new Map(fiscalSections.map((section) => [gestaoPath(section.path), section.label]));
    const fiscal = gestaoMenuItems.filter((item) => item.section === "Fiscal");
    expect(fiscal.length).toBeLessThanOrEqual(4);
    for (const item of fiscal) expect(internal.get(item.href), item.href).toBe(item.label);
  });

  it("a entrada da area e a primeira tela do menu", () => {
    expect(GESTAO_HOME_PATH).toBe(hrefs[0]);
  });
});

describe("isGestaoArea", () => {
  it("vale para /gestao e abaixo, nunca para vizinhos", () => {
    expect(isGestaoArea("/gestao")).toBe(true);
    expect(isGestaoArea("/gestao/reservas/ABC")).toBe(true);
    expect(isGestaoArea("/gestao-x")).toBe(false);
    expect(isGestaoArea("/dashboard")).toBe(false);
    expect(isGestaoArea("/")).toBe(false);
  });
});

describe("subitem ativo", () => {
  it.each([
    ["/gestao/reservas", "/gestao/reservas"],
    ["/gestao/reservas/ABC123", "/gestao/reservas"],
    ["/gestao/reservas/mapa", "/gestao/reservas/mapa"],
    ["/gestao/recepcao", "/gestao/recepcao"],
    ["/gestao/consumo", "/gestao/consumo"],
    ["/gestao/lotes", "/gestao/lotes"],
    ["/gestao/financeiro/contas", "/gestao/financeiro/contas"],
    ["/gestao/financeiro/transacoes", "/gestao/financeiro/transacoes"],
    ["/gestao/financeiro/conciliacao", "/gestao/financeiro/conciliacao"],
    ["/gestao/fiscal", "/gestao/fiscal"],
    ["/gestao/fiscal/emissao", "/gestao/fiscal/emissao"],
    ["/gestao/fiscal/emitidas", "/gestao/fiscal/emitidas"],
    ["/gestao/fiscal/recebidas", "/gestao/fiscal/recebidas"],
    // Sem subitem proprio: ficam sob "Visão geral".
    ["/gestao/fiscal/produtos", "/gestao/fiscal"],
    ["/gestao/fiscal/situacao", "/gestao/fiscal"],
  ])("%s marca %s", (pathname, expected) => {
    expect(activeChildHref(pathname, hrefs)).toBe(expected);
  });

  it("nao marca nada fora dos subitens nem em endereco parecido", () => {
    expect(activeChildHref("/gestao", hrefs)).toBeNull();
    expect(activeChildHref("/dashboard", hrefs)).toBeNull();
    // "contas-a-receber" nao e "contas"
    expect(activeChildHref("/gestao/financeiro/contas-a-receber", hrefs)).toBeNull();
    expect(activeChildHref("/gestao/reservasX", hrefs)).toBeNull();
  });
});

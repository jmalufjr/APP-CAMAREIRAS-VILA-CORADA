import { describe, expect, it } from "vitest";

import {
  allPageKeys,
  appPages,
  canAccessPath,
  effectivePageAccess,
  normalizePageAccess,
  pagesForPath,
} from "./app-access";

describe("matriz de acesso por página", () => {
  it("mantém cada dashboard como uma permissão independente", () => {
    expect(pagesForPath("/dashboard/hospedagem")).toEqual(["dashboard_lodging"]);
    expect(pagesForPath("/dashboard/bar")).toEqual(["dashboard_bar"]);
    expect(pagesForPath("/dashboard/consolidado")).toEqual(["dashboard_consolidated"]);
  });

  it("descarta permissões de páginas retiradas de sessões existentes", () => {
    expect(normalizePageAccess(["reservations", "dashboards", "unknown"])).toEqual([
      "reservations", "consumption",
    ]);
  });

  it("garante acesso total e coerente para administradores", () => {
    expect(effectivePageAccess("administrator", ["overview"])).toEqual(allPageKeys);
    expect(effectivePageAccess("operator", ["overview", "invalid"])).toEqual([]);
  });

  it("limita inclusive administradores às páginas operacionais", () => {
    expect(allPageKeys).toEqual(["reservations", "reception", "consumption", "financial_accounts", "financial_receipts", "batches", "fiscal_documents"]);
    for (const path of ["/bar", "/bar/pdv", "/dashboard/bar", "/hospedagem/despesas", "/hospedagem/indices", "/integracoes", "/usuarios", "/api/users"]) {
      expect(canAccessPath(["overview", "users", "bar_hub", ...allPageKeys], path)).toBe(false);
    }
  });

  it("isola o arquivo fiscal das permissões operacionais e financeiras", () => {
    expect(appPages.find(page => page.key === "fiscal_documents")?.href).toBe("/fiscal/emissao");
    expect(canAccessPath(["fiscal_documents"], "/fiscal/sieg")).toBe(true);
    expect(canAccessPath(["fiscal_documents"], "/api/fiscal/sieg/00000000-0000-0000-0000-000000000000/xml")).toBe(true);
    expect(canAccessPath(["fiscal_documents"], "/fiscal/notas")).toBe(true);
    expect(canAccessPath(["fiscal_documents"], "/fiscal")).toBe(true);
    expect(canAccessPath(["fiscal_documents"], "/fiscal/cobertura")).toBe(true);
    expect(canAccessPath(["fiscal_documents"], "/fiscal/emissao")).toBe(true);
    expect(canAccessPath(["fiscal_documents"], "/api/fiscal/sync")).toBe(true);
    expect(canAccessPath(["reservations", "financial_receipts"], "/fiscal/notas")).toBe(false);
    expect(canAccessPath(["reservations", "financial_receipts"], "/api/fiscal/sync")).toBe(false);
  });

  it("abre Consumo para quem já pode consultar Reservas, sem acesso financeiro", () => {
    expect(normalizePageAccess(["reservations"])).toEqual(["reservations", "consumption"]);
    expect(canAccessPath(normalizePageAccess(["reservations"]), "/consumo")).toBe(true);
    expect(canAccessPath(["financial_receipts"], "/consumo")).toBe(false);
  });

  it("separa cadastro de contas da gestão de entradas", () => {
    expect(canAccessPath(["financial_accounts"], "/financeiro/contas")).toBe(true);
    expect(canAccessPath(["financial_accounts"], "/api/financeiro/contas")).toBe(true);
    expect(canAccessPath(["financial_receipts"], "/financeiro/contas")).toBe(false);
    expect(canAccessPath(["financial_accounts"], "/financeiro/contas-a-receber")).toBe(false);
    expect(canAccessPath(["financial_accounts"], "/financeiro/transacoes")).toBe(false);
    expect(canAccessPath(["financial_accounts"], "/financeiro/conciliacao")).toBe(false);
    expect(canAccessPath(["financial_receipts"], "/financeiro/transacoes")).toBe(true);
    expect(canAccessPath(["financial_receipts"], "/financeiro/conciliacao")).toBe(true);
    expect(appPages.find(page => page.key === "financial_receipts")?.label).toBe("Transações");
  });

  it("mantém as transações acessíveis somente pela permissão de Reservas", () => {
    const receivablePath = "/api/reservations/ABC/receivables/receivable-id";
    expect(canAccessPath(["reservations"], receivablePath)).toBe(true);
    expect(canAccessPath(["lodging_revenue"], receivablePath)).toBe(false);
    expect(canAccessPath(["financial_receipts"], receivablePath)).toBe(false);
  });

  it("mantém o mapa e a consulta de calendário no escopo de Reservas", () => {
    expect(canAccessPath(["reservations"], "/reservas/mapa")).toBe(true);
    expect(canAccessPath(["reservations"], "/api/reservations/map")).toBe(true);
    expect(canAccessPath(["consumption"], "/reservas/mapa")).toBe(false);
    expect(canAccessPath(["consumption"], "/api/reservations/map")).toBe(false);
  });

  it("protege a recepção com permissão própria", () => {
    expect(pagesForPath("/recepcao")).toEqual(["reception"]);
    expect(canAccessPath(["reception"], "/recepcao")).toBe(true);
    expect(canAccessPath(["reservations"], "/recepcao")).toBe(false);
    expect(appPages.find(page => page.key === "reception")?.group).toBe("Hospedagem");
  });

  it("retira Receita de Hospedagem e protege a página de Lotes com permissão própria", () => {
    expect(appPages.find(page => page.key === "batches")?.group).toBe("Hospedagem");
    expect(normalizePageAccess(["reservations", "lodging_revenue"])).toEqual(["reservations", "consumption"]);
    expect(canAccessPath(allPageKeys, "/hospedagem/receita")).toBe(false);
    expect(canAccessPath(["batches"], "/lotes")).toBe(true);
    expect(canAccessPath(["reservations"], "/lotes")).toBe(false);
    expect(canAccessPath(["batches"], "/api/lotes/opcoes")).toBe(true);
    expect(canAccessPath(["financial_receipts"], "/api/lotes")).toBe(false);
  });

  it("trata telemetria como recurso compartilhado apenas por sessões autenticadas", () => {
    expect(pagesForPath("/api/observability/performance")).toEqual([]);
    expect(canAccessPath(["reservations"], "/api/observability/performance")).toBe(true);
  });
});

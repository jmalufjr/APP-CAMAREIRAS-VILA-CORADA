import { describe, expect, it } from "vitest";
import { accountantCatalog, type AccountantCatalogProduct } from "./nfce-accountant-catalog";
import { ACCOUNTANT_CATALOG_VERSION } from "./notes-contract";
import {
  SERVICE_CHARGE_ROW_MESSAGE, catalogOptions, catalogRowState, findCatalogRow, serviceChargeRowFor, isConsumptionCategory, normalizeProductName, resolveClassification, suggestCatalogRow,
} from "./product-map";

const row = (sourceRow: number, section: string, description: string, extra: Partial<AccountantCatalogProduct> = {}): AccountantCatalogProduct => ({
  sourceRow, section, description, referencePriceCents: 1000, unit: "UN", ncm: "22011000", cest: "0300504", cfop: "5405", icmsOrigin: "0",
  csosn: "500", pisCst: "04", cofinsCst: "04", accountantNote: "", clarificationPending: false, ...extra });
const PRODUCT = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";

describe("accountant catalog rows", () => {
  it("offers every row of the versioned catalog under frigobar or bar, flagging the ones that cannot be used yet", () => {
    const options = catalogOptions();
    expect(options).toHaveLength(accountantCatalog.length);
    expect(options.filter(option => option.category === "minibar").length).toBe(accountantCatalog.filter(product => product.section === "Frigobar").length);
    // Americano, Água de Coco e Taxa de rolha foram liberados pela direção em 14/12/2026: nenhuma linha fica de fora.
    expect(options.filter(option => option.state !== "ready")).toEqual([]);
    // A taxa de rolha é serviço: pronta, mas fora da nota como item (com a frase própria).
    const services = options.filter(option => option.serviceCharge);
    expect(services.map(option => [option.sourceRow, option.state, option.stateMessage])).toEqual([[38, "ready", SERVICE_CHARGE_ROW_MESSAGE]]);
    expect(options.filter(option => !option.serviceCharge).every(option => option.stateMessage === null)).toBe(true);
  });

  it("separates a pending row from one with malformed codes", () => {
    expect(catalogRowState(row(1, "Frigobar", "Pronto"))).toBe("ready");
    expect(catalogRowState(row(1, "Frigobar", "Sem CEST", { cest: null }))).toBe("ready");
    expect(catalogRowState(row(1, "Frigobar", "Pendente", { clarificationPending: true }))).toBe("pending");
    expect(catalogRowState(row(1, "Frigobar", "Sem NCM", { ncm: null }))).toBe("incomplete");
    expect(catalogRowState(row(1, "Frigobar", "CFOP errado", { cfop: "6102" }))).toBe("incomplete");
    // Serviço liberado (taxa de rolha) não tem códigos de mercadoria e está pronto; ainda pendente, continua pendente.
    const corkage = { ncm: null, cest: null, cfop: null, icmsOrigin: null, csosn: null, pisCst: null, cofinsCst: null, nfceTreatment: "service_charge" as const };
    expect(catalogRowState(row(1, "Bar da piscina", "Taxa de rolha", corkage))).toBe("ready");
    expect(catalogRowState(row(1, "Bar da piscina", "Taxa de rolha", { ...corkage, clarificationPending: true }))).toBe("pending");
  });

  it("finds a row only inside the product's own origin", () => {
    const catalog = [row(7, "Frigobar", "Água sem gás"), row(31, "Bar da piscina", "Água sem gás")];
    expect(findCatalogRow("minibar", 7, catalog)?.sourceRow).toBe(7);
    expect(findCatalogRow("minibar", 31, catalog)).toBeNull();
    expect(findCatalogRow("pool_bar", 31, catalog)?.sourceRow).toBe(31);
    expect(findCatalogRow("pool_bar", 99, catalog)).toBeNull();
    expect(isConsumptionCategory("minibar")).toBe(true);
    expect(isConsumptionCategory("bar")).toBe(false);
  });

  it("resolves the classification of an approved link or says why it cannot be used", () => {
    const catalog = [row(7, "Frigobar", "Água sem gás"), row(22, "Bar da piscina", "Em dúvida", { clarificationPending: true, ncm: null }),
      row(23, "Bar da piscina", "Incompleto", { csosn: null })];
    const current = { catalogVersion: ACCOUNTANT_CATALOG_VERSION };
    expect(resolveClassification("minibar", PRODUCT, { ...current, catalogSourceRow: 7 }, catalog)).toMatchObject({ ok: true, classification: { ncm: "22011000", cfop: "5405", unit: "UN" } });
    expect(resolveClassification("pool_bar", PRODUCT, { ...current, catalogSourceRow: 22 }, catalog)).toEqual({ ok: false, reason: "pending", catalogDescription: "Em dúvida" });
    expect(resolveClassification("pool_bar", PRODUCT, { ...current, catalogSourceRow: 23 }, catalog)).toEqual({ ok: false, reason: "incomplete", catalogDescription: "Incompleto" });
    expect(resolveClassification("pool_bar", PRODUCT, { ...current, catalogSourceRow: 7 }, catalog)).toEqual({ ok: false, reason: "missing", catalogDescription: null });
    expect(resolveClassification("minibar", PRODUCT, { catalogVersion: "2025-12-31", catalogSourceRow: 7 }, catalog)).toEqual({ ok: false, reason: "outdated", catalogDescription: null });
  });

  it("resolves Americano and Água de Coco from the real catalog with the direction's codes, and never classifies the corkage fee", () => {
    const current = { catalogVersion: ACCOUNTANT_CATALOG_VERSION };
    expect(resolveClassification("pool_bar", PRODUCT, { ...current, catalogSourceRow: 22 })).toEqual({ ok: true, classification: {
      catalogVersion: ACCOUNTANT_CATALOG_VERSION, catalogSourceRow: 22, catalogDescription: "Americano", unit: "COPO", ncm: "22089000", cest: "0202300",
      cfop: "5101", icmsOrigin: "0", csosn: "102", pisCst: "49", cofinsCst: "49" } });
    expect(resolveClassification("pool_bar", PRODUCT, { ...current, catalogSourceRow: 30 })).toEqual({ ok: true, classification: {
      catalogVersion: ACCOUNTANT_CATALOG_VERSION, catalogSourceRow: 30, catalogDescription: "Água de Coco", unit: "UN", ncm: "20098921", cest: null,
      cfop: "5101", icmsOrigin: "0", csosn: "102", pisCst: "49", cofinsCst: "49" } });
    expect(resolveClassification("pool_bar", PRODUCT, { ...current, catalogSourceRow: 38 }))
      .toEqual({ ok: false, reason: "service_charge", catalogDescription: "Taxa de rolha (inclui balde de gelo e taças)" });
    expect(serviceChargeRowFor("pool_bar", { ...current, catalogSourceRow: 38 })?.sourceRow).toBe(38);
    expect(serviceChargeRowFor("pool_bar", { ...current, catalogSourceRow: 23 })).toBeNull();
    expect(serviceChargeRowFor("pool_bar", { catalogVersion: "2025-12-31", catalogSourceRow: 38 })).toBeNull();
  });
});

describe("name suggestion (never a link by itself)", () => {
  it("compares names without accents, punctuation or the gim/gin spelling", () => {
    expect(normalizeProductName("  Água   SEM gás ")).toBe("agua sem gas");
    expect(normalizeProductName("Gim Tônica à moda da casa (Tanqueray)")).toBe(normalizeProductName("Gin Tonica a moda da casa"));
    expect(normalizeProductName("Bolinho de Bacalhau (10un)")).toBe("bolinho de bacalhau");
  });

  it("suggests the exact homonym inside the same origin only", () => {
    expect(suggestCatalogRow("minibar", "Água sem gás")).toMatchObject({ sourceRow: 7, match: "exact", state: "ready" });
    expect(suggestCatalogRow("pool_bar", "Água sem gás")).toMatchObject({ sourceRow: 31, match: "exact" });
    expect(suggestCatalogRow("pool_bar", "Gim Tônica à moda da casa (Tanqueray)")).toMatchObject({ sourceRow: 28, match: "exact" });
    expect(suggestCatalogRow("pool_bar", "Americano")).toMatchObject({ sourceRow: 22, state: "ready" });
    // a sugestão avisa quando a linha ainda está com a contabilidade
    const waiting = [row(22, "Bar da piscina", "Americano", { clarificationPending: true })];
    expect(suggestCatalogRow("pool_bar", "Americano", waiting)).toMatchObject({ sourceRow: 22, state: "pending" });
  });

  it("suggests a clearly similar row and stays silent when there is no clear candidate", () => {
    expect(suggestCatalogRow("pool_bar", "Cerveja Longneck")).toMatchObject({ sourceRow: 36, match: "similar" });
    expect(suggestCatalogRow("pool_bar", "Sobremesa do dia")).toBeNull();
    expect(suggestCatalogRow("minibar", "")).toBeNull();
    const tied = [row(1, "Bar da piscina", "Suco de laranja"), row(2, "Bar da piscina", "Suco de uva")];
    expect(suggestCatalogRow("pool_bar", "Suco", tied)).toBeNull();
    const twins = [row(1, "Bar da piscina", "Refrigerante"), row(2, "Bar da piscina", "Refrigerante")];
    expect(suggestCatalogRow("pool_bar", "Refrigerante", twins)).toBeNull();
  });
});

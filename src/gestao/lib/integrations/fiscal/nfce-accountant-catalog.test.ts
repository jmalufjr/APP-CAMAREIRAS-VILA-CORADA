import { describe, expect, it } from "vitest";
import { accountantCatalog, getAccountantCatalogSummary, isServiceChargeRow } from "./nfce-accountant-catalog";

describe("NFC-e accountant catalog snapshot", () => {
  it("preserves all 32 accountant rows without using the spreadsheet row as a product ID", () => {
    expect(getAccountantCatalogSummary()).toEqual({ total: 32, filled: 32, pending: 0, minibar: 5, poolBar: 27 });
    expect(new Set(accountantCatalog.map(product => product.sourceRow)).size).toBe(32);
    expect(accountantCatalog.every(product => !Object.hasOwn(product, "sourceProductId"))).toBe(true);
    expect(accountantCatalog.every(product => Number.isSafeInteger(product.referencePriceCents))).toBe(true);
  });

  it("records the direction's decisions of 14/12/2026 for Americano, Água de Coco and Taxa de rolha", () => {
    const americano = accountantCatalog.find(product => product.description === "Americano");
    const caipirinha = accountantCatalog.find(product => product.description === "Caipirinha")!;
    const coconut = accountantCatalog.find(product => product.description === "Água de Coco");
    const corkage = accountantCatalog.find(product => product.description.startsWith("Taxa de rolha"))!;
    const fiscal = ({ unit, ncm, cest, cfop, icmsOrigin, csosn, pisCst, cofinsCst }: typeof caipirinha) => ({ unit, ncm, cest, cfop, icmsOrigin, csosn, pisCst, cofinsCst });
    expect(fiscal(americano!)).toEqual(fiscal(caipirinha));
    expect(americano).toMatchObject({ ncm: "22089000", cest: "0202300", cfop: "5101", unit: "COPO", clarificationPending: false });
    expect(coconut).toMatchObject({ ncm: "20098921", cest: null, cfop: "5101", csosn: "102", pisCst: "49", cofinsCst: "49", clarificationPending: false });
    // Taxa de rolha é serviço: nunca ganha NCM nem vira item da nota.
    expect(corkage).toMatchObject({ ncm: null, cfop: null, clarificationPending: false, nfceTreatment: "service_charge" });
    expect(isServiceChargeRow(corkage)).toBe(true);
    expect(accountantCatalog.filter(isServiceChargeRow).map(product => product.sourceRow)).toEqual([38]);
    expect(accountantCatalog.some(product => product.clarificationPending)).toBe(false);
  });
});

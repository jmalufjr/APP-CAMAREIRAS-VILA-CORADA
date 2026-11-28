import { describe, expect, it } from "vitest";
import { accountantCatalog, getAccountantCatalogSummary } from "./nfce-accountant-catalog";

describe("NFC-e accountant catalog snapshot", () => {
  it("preserves all 32 accountant rows without using the spreadsheet row as a product ID", () => {
    expect(getAccountantCatalogSummary()).toEqual({ total: 32, filled: 29, pending: 3, minibar: 5, poolBar: 27 });
    expect(new Set(accountantCatalog.map(product => product.sourceRow)).size).toBe(32);
    expect(accountantCatalog.every(product => !Object.hasOwn(product, "sourceProductId"))).toBe(true);
    expect(accountantCatalog.every(product => Number.isSafeInteger(product.referencePriceCents))).toBe(true);
  });

  it("keeps the corrected items out of automatic issuance", () => {
    const americano = accountantCatalog.find(product => product.description === "Americano");
    const coconut = accountantCatalog.find(product => product.description === "Água de Coco");
    const corkage = accountantCatalog.find(product => product.description.startsWith("Taxa de rolha"));
    expect(americano).toMatchObject({ ncm: null, clarificationPending: true });
    expect(coconut).toMatchObject({ ncm: "20098921", clarificationPending: true });
    expect(corkage).toMatchObject({ ncm: null, cfop: null, clarificationPending: true });
  });
});

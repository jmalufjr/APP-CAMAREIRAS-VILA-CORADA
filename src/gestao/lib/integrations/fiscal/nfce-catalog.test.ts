import { describe, expect, it } from "vitest";
import { assessNfceCatalogProduct, assertNfceCatalogProductReady, type NfceCatalogProduct } from "./nfce-catalog";

const readyProduct: NfceCatalogProduct = {
  sourceProductId: "synthetic-product-id",
  description: "Produto sintético",
  unit: "UN",
  priceCents: 1234,
  ncm: "12345678",
  cest: null,
  cfop: "5102",
  icmsOrigin: "0",
  csosn: "102",
  pisCst: "49",
  cofinsCst: "49",
  accountantApproved: true,
  clarificationPending: false,
};

describe("NFC-e fiscal catalog gate", () => {
  it("accepts a structurally complete product tied to a stable source ID", () => {
    expect(assessNfceCatalogProduct(readyProduct)).toEqual([]);
    expect(() => assertNfceCatalogProductReady(readyProduct)).not.toThrow();
  });

  it("blocks a tax classification without a trustworthy source product ID", () => {
    const product = { ...readyProduct, sourceProductId: null };
    expect(assessNfceCatalogProduct(product)).toContain("SOURCE_PRODUCT_ID_MISSING");
    expect(() => assertNfceCatalogProductReady(product)).toThrow("NFCE_CATALOG_PRODUCT_NOT_READY");
  });

  it("blocks unresolved accountant notes and missing fiscal codes", () => {
    const product = { ...readyProduct, ncm: "", cfop: "", clarificationPending: true };
    expect(assessNfceCatalogProduct(product)).toEqual(expect.arrayContaining([
      "NCM_INVALID", "CFOP_INVALID", "CLARIFICATION_PENDING",
    ]));
  });

  it("rejects malformed codes without making tax-law assumptions", () => {
    expect(assessNfceCatalogProduct({ ...readyProduct, cest: "123", priceCents: 12.5 }))
      .toEqual(expect.arrayContaining(["CEST_INVALID", "PRICE_INVALID"]));
  });
});

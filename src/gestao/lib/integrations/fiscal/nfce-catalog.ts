/**
 * Technical gate for a fiscal product imported from an accountant-approved catalog.
 * It validates structure and source identity, not the correctness of the tax advice.
 */
export type NfceCatalogProduct = {
  sourceProductId: string | null;
  description: string;
  unit: string;
  priceCents: number;
  ncm: string;
  cest: string | null;
  cfop: string;
  icmsOrigin: string;
  csosn: string;
  pisCst: string;
  cofinsCst: string;
  accountantApproved: boolean;
  clarificationPending: boolean;
};

export type NfceCatalogIssue =
  | "SOURCE_PRODUCT_ID_MISSING"
  | "DESCRIPTION_MISSING"
  | "UNIT_MISSING"
  | "PRICE_INVALID"
  | "NCM_INVALID"
  | "CEST_INVALID"
  | "CFOP_INVALID"
  | "ICMS_ORIGIN_INVALID"
  | "CSOSN_INVALID"
  | "PIS_CST_INVALID"
  | "COFINS_CST_INVALID"
  | "ACCOUNTANT_APPROVAL_MISSING"
  | "CLARIFICATION_PENDING";

export function assessNfceCatalogProduct(product: NfceCatalogProduct): NfceCatalogIssue[] {
  const issues: NfceCatalogIssue[] = [];

  // A stable source ID is mandatory: labels can repeat or change in the bar app.
  if (!product.sourceProductId?.trim()) issues.push("SOURCE_PRODUCT_ID_MISSING");
  if (!product.description.trim()) issues.push("DESCRIPTION_MISSING");
  if (!product.unit.trim()) issues.push("UNIT_MISSING");
  if (!Number.isSafeInteger(product.priceCents) || product.priceCents < 0) issues.push("PRICE_INVALID");
  if (!/^\d{8}$/.test(product.ncm)) issues.push("NCM_INVALID");
  if (product.cest !== null && product.cest !== "" && !/^\d{7}$/.test(product.cest)) issues.push("CEST_INVALID");
  if (!/^5\d{3}$/.test(product.cfop)) issues.push("CFOP_INVALID");
  if (!/^\d$/.test(product.icmsOrigin)) issues.push("ICMS_ORIGIN_INVALID");
  if (!/^\d{3}$/.test(product.csosn)) issues.push("CSOSN_INVALID");
  if (!/^\d{2}$/.test(product.pisCst)) issues.push("PIS_CST_INVALID");
  if (!/^\d{2}$/.test(product.cofinsCst)) issues.push("COFINS_CST_INVALID");
  if (!product.accountantApproved) issues.push("ACCOUNTANT_APPROVAL_MISSING");
  if (product.clarificationPending) issues.push("CLARIFICATION_PENDING");

  return issues;
}

export function assertNfceCatalogProductReady(product: NfceCatalogProduct): void {
  if (assessNfceCatalogProduct(product).length > 0) {
    throw new Error("NFCE_CATALOG_PRODUCT_NOT_READY");
  }
}

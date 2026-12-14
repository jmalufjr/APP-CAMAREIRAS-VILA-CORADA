import snapshot from "./data/nfce-accountant-catalog-2026-11-08.json";

export type AccountantCatalogProduct = {
  sourceRow: number;
  section: string;
  description: string;
  referencePriceCents: number;
  unit: string;
  ncm: string | null;
  cest: string | null;
  cfop: string | null;
  icmsOrigin: string | null;
  csosn: string | null;
  pisCst: string | null;
  cofinsCst: string | null;
  accountantNote: string;
  clarificationPending: boolean;
  /**
   * "service_charge" = a linha é SERVIÇO, não mercadoria (ex.: taxa de rolha). Nunca vira item da nota de consumo nem
   * ganha NCM: segue a mesma regra da taxa de serviço de 10% (fora da nota ou em outras despesas, vOutro).
   */
  nfceTreatment?: "service_charge";
};

/** Linha liberada que é serviço (fica fora da nota como item e soma na taxa de serviço). */
export function isServiceChargeRow(product: Pick<AccountantCatalogProduct, "nfceTreatment" | "clarificationPending">): boolean {
  return product.nfceTreatment === "service_charge" && !product.clarificationPending;
}

/** Accountant-supplied snapshot. It is never an emission catalog or a name-based product mapping. */
export const accountantCatalog = snapshot.products as AccountantCatalogProduct[];

/** A linha ainda não serve: a contabilidade não liberou ou faltam códigos (serviço liberado não precisa de códigos). */
export function isCatalogRowPending(product: AccountantCatalogProduct): boolean {
  if (product.clarificationPending) return true;
  if (isServiceChargeRow(product)) return false;
  return !product.ncm || !product.cfop;
}

export function getAccountantCatalogSummary() {
  return {
    total: accountantCatalog.length,
    filled: accountantCatalog.filter(product => !isCatalogRowPending(product)).length,
    pending: accountantCatalog.filter(isCatalogRowPending).length,
    minibar: accountantCatalog.filter(product => product.section === "Frigobar").length,
    poolBar: accountantCatalog.filter(product => product.section === "Bar da piscina").length,
  };
}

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
};

/** Accountant-supplied snapshot. It is never an emission catalog or a name-based product mapping. */
export const accountantCatalog = snapshot.products as AccountantCatalogProduct[];

export function getAccountantCatalogSummary() {
  return {
    total: accountantCatalog.length,
    filled: accountantCatalog.filter(product => !product.clarificationPending && product.ncm && product.cfop).length,
    pending: accountantCatalog.filter(product => product.clarificationPending || !product.ncm || !product.cfop).length,
    minibar: accountantCatalog.filter(product => product.section === "Frigobar").length,
    poolBar: accountantCatalog.filter(product => product.section === "Bar da piscina").length,
  };
}

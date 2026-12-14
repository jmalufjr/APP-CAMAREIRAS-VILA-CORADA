/**
 * Vínculo entre o produto real (frigobar ou bar da piscina) e a linha da tabela da contabilidade.
 * Só regras puras: sem banco e sem rede. O vínculo que vale para emitir é sempre o APROVADO POR UMA PESSOA,
 * gravado com o id do produto; o nome só serve para SUGERIR, nunca para casar sozinho.
 */
import { accountantCatalog, isServiceChargeRow, type AccountantCatalogProduct } from "./nfce-accountant-catalog";
import { assessNfceCatalogProduct } from "./nfce-catalog";
import { ACCOUNTANT_CATALOG_VERSION, type ConsumptionCategory, type NfceItemClassification } from "./notes-contract";

export const CONSUMPTION_CATEGORY_LABELS: Record<ConsumptionCategory, string> = { minibar: "Frigobar", pool_bar: "Bar da piscina" };
/** Seção da planilha da contabilidade que corresponde a cada origem do produto. */
const CATEGORY_SECTIONS: Record<ConsumptionCategory, string> = { minibar: "Frigobar", pool_bar: "Bar da piscina" };

export type CatalogRowState = "ready" | "pending" | "incomplete";
export type CatalogOption = {
  sourceRow: number;
  category: ConsumptionCategory;
  description: string;
  unit: string;
  referencePriceCents: number;
  state: CatalogRowState;
  /** Frase curta para a tela quando a linha ainda não serve para emitir. */
  stateMessage: string | null;
  /** Códigos fiscais, para a área "Detalhes". */
  ncm: string | null;
  cest: string | null;
  cfop: string | null;
  csosn: string | null;
  /** true = linha de serviço (ex.: taxa de rolha): fica fora da nota como item e soma na taxa de serviço. */
  serviceCharge: boolean;
};
export type CatalogSuggestion = { sourceRow: number; description: string; match: "exact" | "similar"; state: CatalogRowState };

export function isConsumptionCategory(value: unknown): value is ConsumptionCategory {
  return value === "minibar" || value === "pool_bar";
}

function categoryOf(product: AccountantCatalogProduct): ConsumptionCategory | null {
  if (product.section === CATEGORY_SECTIONS.minibar) return "minibar";
  if (product.section === CATEGORY_SECTIONS.pool_bar) return "pool_bar";
  return null;
}

/** A linha da contabilidade pedida, só quando pertence à mesma origem do produto (frigobar x bar). */
export function findCatalogRow(category: ConsumptionCategory, sourceRow: number, catalog: readonly AccountantCatalogProduct[] = accountantCatalog) {
  return catalog.find(product => product.sourceRow === sourceRow && categoryOf(product) === category) ?? null;
}

/** Problemas técnicos da linha (formato dos códigos). A pendência da contabilidade é tratada à parte. */
function structuralIssues(product: AccountantCatalogProduct, sourceProductId = "catalog") {
  return assessNfceCatalogProduct({
    sourceProductId, description: product.description, unit: product.unit, priceCents: product.referencePriceCents,
    ncm: product.ncm ?? "", cest: product.cest, cfop: product.cfop ?? "", icmsOrigin: product.icmsOrigin ?? "",
    csosn: product.csosn ?? "", pisCst: product.pisCst ?? "", cofinsCst: product.cofinsCst ?? "",
    // O arquivo inteiro veio da contabilidade; o que ela ainda não liberou está marcado linha a linha.
    accountantApproved: true, clarificationPending: false,
  });
}

export function catalogRowState(product: AccountantCatalogProduct): CatalogRowState {
  if (product.clarificationPending) return "pending";
  // Serviço liberado não tem códigos de mercadoria: está pronto, só que fora da nota como item.
  if (isServiceChargeRow(product)) return "ready";
  return structuralIssues(product).length ? "incomplete" : "ready";
}

const STATE_MESSAGES: Record<CatalogRowState, string | null> = {
  ready: null,
  pending: "A contabilidade ainda não liberou este item.",
  incomplete: "A classificação fiscal deste item está incompleta.",
};
/** Frase da linha de serviço (taxa de rolha) para a tela de Produtos. */
export const SERVICE_CHARGE_ROW_MESSAGE = "Serviço: fica fora da nota como item e entra junto com a taxa de serviço de 10%.";

export function catalogOptions(catalog: readonly AccountantCatalogProduct[] = accountantCatalog): CatalogOption[] {
  const options: CatalogOption[] = [];
  for (const product of catalog) {
    const category = categoryOf(product);
    if (!category) continue;
    const state = catalogRowState(product);
    const serviceCharge = isServiceChargeRow(product);
    options.push({ sourceRow: product.sourceRow, category, description: product.description, unit: product.unit,
      referencePriceCents: product.referencePriceCents, state, stateMessage: serviceCharge ? SERVICE_CHARGE_ROW_MESSAGE : STATE_MESSAGES[state],
      ncm: product.ncm, cest: product.cest, cfop: product.cfop, csosn: product.csosn, serviceCharge });
  }
  return options;
}

/**
 * Classificação fiscal pronta para a nota, ou o motivo de não servir.
 * "outdated": o vínculo aponta para uma versão antiga da tabela; "missing": a linha não existe nesta origem;
 * "service_charge": a linha é serviço (taxa de rolha) e nunca vira item da nota (ver serviceChargeRowFor).
 */
export function resolveClassification(category: ConsumptionCategory, productId: string, link: { catalogVersion: string; catalogSourceRow: number },
  catalog: readonly AccountantCatalogProduct[] = accountantCatalog,
): { ok: true; classification: NfceItemClassification } | { ok: false; reason: "outdated" | "missing" | "pending" | "incomplete" | "service_charge"; catalogDescription: string | null } {
  if (link.catalogVersion !== ACCOUNTANT_CATALOG_VERSION) return { ok: false, reason: "outdated", catalogDescription: null };
  const product = findCatalogRow(category, link.catalogSourceRow, catalog);
  if (!product) return { ok: false, reason: "missing", catalogDescription: null };
  if (product.clarificationPending) return { ok: false, reason: "pending", catalogDescription: product.description };
  if (isServiceChargeRow(product)) return { ok: false, reason: "service_charge", catalogDescription: product.description };
  if (structuralIssues(product, productId).length) return { ok: false, reason: "incomplete", catalogDescription: product.description };
  return { ok: true, classification: {
    catalogVersion: link.catalogVersion, catalogSourceRow: product.sourceRow, catalogDescription: product.description,
    unit: product.unit.trim(), ncm: product.ncm!, cest: product.cest?.trim() ? product.cest.trim() : null, cfop: product.cfop!,
    icmsOrigin: product.icmsOrigin!, csosn: product.csosn!, pisCst: product.pisCst!, cofinsCst: product.cofinsCst!,
  } };
}

/**
 * A linha de serviço (taxa de rolha) a que o vínculo APROVADO aponta, na versão atual da tabela; null quando o vínculo
 * é de mercadoria, de versão antiga, ou a linha ainda aguarda a contabilidade.
 */
export function serviceChargeRowFor(category: ConsumptionCategory, link: { catalogVersion: string; catalogSourceRow: number },
  catalog: readonly AccountantCatalogProduct[] = accountantCatalog): AccountantCatalogProduct | null {
  if (link.catalogVersion !== ACCOUNTANT_CATALOG_VERSION) return null;
  const product = findCatalogRow(category, link.catalogSourceRow, catalog);
  return product && isServiceChargeRow(product) ? product : null;
}

/** Só para comparar nomes: sem acento, sem pontuação, minúsculas; "gim" e "gin" contam como a mesma palavra. */
export function normalizeProductName(value: string): string {
  return value.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase()
    .replace(/\([^)]*\)/g, " ").replace(/[^a-z0-9]+/g, " ").replace(/\bgim\b/g, "gin").replace(/\s+/g, " ").trim();
}
const STOP_WORDS = new Set(["de", "da", "do", "das", "dos", "a", "o", "e", "com", "c", "sem", "ao", "na", "no", "moda", "casa", "un"]);
function nameTokens(value: string): string[] {
  return normalizeProductName(value).split(" ").filter(token => token && !STOP_WORDS.has(token));
}

/**
 * SUGESTÃO por nome, só dentro da mesma origem (frigobar x bar). Nunca vira vínculo sozinha: a tela mostra e a
 * pessoa confirma. Sem candidato claro (nenhum parecido, ou dois empatados) não sugere nada.
 */
export function suggestCatalogRow(category: ConsumptionCategory, productName: string,
  catalog: readonly AccountantCatalogProduct[] = accountantCatalog): CatalogSuggestion | null {
  const candidates = catalog.filter(product => categoryOf(product) === category);
  const wanted = normalizeProductName(productName);
  if (!wanted) return null;
  const exact = candidates.filter(product => normalizeProductName(product.description) === wanted);
  if (exact.length === 1) return { sourceRow: exact[0].sourceRow, description: exact[0].description, match: "exact", state: catalogRowState(exact[0]) };
  if (exact.length > 1) return null;
  const tokens = new Set(nameTokens(productName));
  if (!tokens.size) return null;
  const scored = candidates.map(product => {
    const other = new Set(nameTokens(product.description));
    const shared = [...tokens].filter(token => other.has(token)).length;
    const union = new Set([...tokens, ...other]).size;
    return { product, score: union ? shared / union : 0 };
  }).filter(entry => entry.score >= 0.5).sort((a, b) => b.score - a.score || a.product.sourceRow - b.product.sourceRow);
  if (!scored.length || (scored.length > 1 && scored[0].score === scored[1].score)) return null;
  const best = scored[0].product;
  return { sourceRow: best.sourceRow, description: best.description, match: "similar", state: catalogRowState(best) };
}

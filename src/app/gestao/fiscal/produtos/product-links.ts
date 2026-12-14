import type { ConsumptionCategory, ProductMapStatus } from "@/gestao/lib/integrations/fiscal/notes-contract";

/**
 * Regras puras da seção "Produtos": leitura tolerante da resposta de /gestao/api/fiscal/produtos/vinculos,
 * sugestão de linha da planilha contábil pelo nome e estado de cada produto. A sugestão NUNCA vira vínculo
 * sozinha: ela só preenche a tela; quem confirma é uma pessoa.
 */

export type CatalogLine = {
  sourceRow: number;
  section: string;
  description: string;
  unit: string;
  referencePriceCents: number;
  ncm: string | null;
  cest: string | null;
  cfop: string | null;
  icmsOrigin: string | null;
  csosn: string | null;
  pisCst: string | null;
  cofinsCst: string | null;
  accountantNote: string;
  /** true = a contabilidade ainda não fechou a classificação desta linha. */
  pending: boolean;
  /** true = linha de serviço (ex.: taxa de rolha): pronta, mas fica fora da nota como item (segue a taxa de serviço). */
  serviceCharge?: boolean;
};

/** Selo da linha de serviço (taxa de rolha) na tela de Produtos. */
export const SERVICE_CHARGE_LABEL = "Serviço — fora da nota como item";
export const SERVICE_CHARGE_DESCRIPTION = "Não é mercadoria: não entra como item da nota de consumo; segue a regra da taxa de serviço de 10%.";

export type ProductLink = {
  catalogSourceRow: number;
  catalogVersion: string | null;
  status: ProductMapStatus;
  revision: number;
  actor: string | null;
  updatedAt: string | null;
};
export type RealProduct = {
  category: ConsumptionCategory;
  productId: string;
  name: string;
  /** false = produto fora do cardápio hoje; null = a rota não informou. */
  active: boolean | null;
  priceCents: number | null;
  link: ProductLink | null;
  /**
   * Revisão do vínculo para a próxima gravação (0 = nunca vinculado). A rota manda na linha do produto, e ela
   * continua valendo depois de um vínculo removido; por isso não pode ser lida só de dentro de "link".
   */
  revision: number;
  /** Situação calculada pela rota (ready, pending_accountant, needs_relink, unlinked), quando ela informa. */
  routeState: "ready" | "pending_accountant" | "needs_relink" | "unlinked" | null;
  /** Sugestão enviada pela rota, quando houver. */
  suggestedRow: number | null;
  suggestedExact: boolean | null;
};

export const CATEGORY_LABELS: Record<ConsumptionCategory, string> = { minibar: "Frigobar", pool_bar: "Bar da piscina" };
/** Nome da seção da planilha contábil que corresponde a cada categoria de produto. */
const CATEGORY_SECTIONS: Record<ConsumptionCategory, string> = { minibar: "Frigobar", pool_bar: "Bar da piscina" };
export const CATEGORIES: readonly ConsumptionCategory[] = ["minibar", "pool_bar"];

export function productKey(product: Pick<RealProduct, "category" | "productId">): string {
  return `${product.category}:${product.productId.toLowerCase()}`;
}

type Raw = Record<string, unknown>;
const isObject = (value: unknown): value is Raw => !!value && typeof value === "object" && !Array.isArray(value);
const pick = (row: Raw, ...names: string[]) => names.map(name => row[name]).find(value => value !== undefined && value !== null);
const text = (value: unknown) => typeof value === "string" && value.trim() ? value.trim() : null;
const integer = (value: unknown) => {
  const number = typeof value === "string" && /^\d{1,9}$/.test(value) ? Number(value) : value;
  return typeof number === "number" && Number.isSafeInteger(number) && number >= 0 ? number : null;
};
function category(value: unknown): ConsumptionCategory | null {
  const name = typeof value === "string" ? value.toLowerCase().replace(/[^a-z]/g, "") : "";
  if (name === "minibar" || name === "frigobar") return "minibar";
  if (name === "poolbar" || name === "bar" || name === "bardapiscina") return "pool_bar";
  return null;
}

function readLink(item: Raw): ProductLink | null {
  const nested = pick(item, "link", "mapping", "vinculo", "entry", "map");
  const source = isObject(nested) ? nested : nested === undefined && pick(item, "catalogSourceRow", "catalog_source_row") !== undefined ? item : null;
  if (!source) return null;
  const row = integer(pick(source, "catalogSourceRow", "catalog_source_row", "sourceRow"));
  if (row === null) return null;
  return {
    catalogSourceRow: row,
    catalogVersion: text(pick(source, "catalogVersion", "catalog_version")),
    status: pick(source, "status") === "removed" ? "removed" : "approved",
    revision: integer(pick(source, "revision")) ?? 0,
    actor: text(pick(source, "actor", "approvedBy", "approved_by")),
    updatedAt: text(pick(source, "updatedAt", "updated_at", "approvedAt", "approved_at")),
  };
}

/**
 * Converte a resposta da rota em produtos. Aceita os nomes de campo em camelCase ou snake_case e a lista em
 * "products", "items" ou "entries". Devolve null quando a resposta não tem lista de produtos reconhecível.
 */
export function normalizeProductLinks(body: unknown): { products: RealProduct[]; catalogVersion: string | null } | null {
  if (!isObject(body)) return null;
  const list = pick(body, "products", "items", "entries", "data");
  if (!Array.isArray(list)) return null;
  const seen = new Set<string>();
  const products: RealProduct[] = [];
  for (const item of list) {
    if (!isObject(item)) continue;
    const kind = category(pick(item, "category", "categoria"));
    const productId = text(pick(item, "productId", "product_id", "id"));
    const name = text(pick(item, "name", "productName", "product_name", "description"));
    if (!kind || !productId || !name) continue;
    const key = productKey({ category: kind, productId });
    if (seen.has(key)) continue;
    seen.add(key);
    const suggestion = pick(item, "suggestion", "sugestao", "suggested");
    const active = pick(item, "active", "isActive", "is_active");
    const link = readLink(item);
    const state = pick(item, "state");
    products.push({
      category: kind, productId, name: name.slice(0, 200),
      active: typeof active === "boolean" ? active : null,
      priceCents: integer(pick(item, "priceCents", "price_cents")),
      link,
      revision: integer(pick(item, "revision")) ?? link?.revision ?? 0,
      routeState: state === "ready" || state === "pending_accountant" || state === "needs_relink" || state === "unlinked" ? state : null,
      suggestedRow: isObject(suggestion) ? integer(pick(suggestion, "sourceRow", "catalogSourceRow", "catalog_source_row"))
        : integer(suggestion) ?? integer(pick(item, "suggestedSourceRow", "suggested_source_row")),
      // A rota manda match "exact" | "similar"; "exact" (booleano) é o formato antigo, ainda aceito.
      suggestedExact: !isObject(suggestion) ? null : typeof suggestion.exact === "boolean" ? suggestion.exact
        : suggestion.match === "exact" ? true : suggestion.match === "similar" ? false : null,
    });
  }
  return { products, catalogVersion: text(pick(body, "catalogVersion", "catalog_version")) };
}

/** Nome sem acento, sem pontuação e em minúsculas, para comparar. */
export function comparableName(value: string): string {
  return value.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
}

export type Suggestion = { sourceRow: number; exact: boolean };

/**
 * Linha da planilha mais parecida com o nome do produto, dentro da seção da mesma categoria.
 * "exact" só quando o nome é igual (sem acento e pontuação) a uma única linha; parecido exige pelo menos
 * metade das palavras em comum. Sem candidata clara, devolve null.
 */
export function suggestCatalogLine(product: Pick<RealProduct, "category" | "name">, catalog: readonly CatalogLine[]): Suggestion | null {
  const name = comparableName(product.name);
  if (!name) return null;
  const lines = catalog.filter(line => line.section === CATEGORY_SECTIONS[product.category]);
  const same = lines.filter(line => comparableName(line.description) === name);
  if (same.length === 1) return { sourceRow: same[0].sourceRow, exact: true };
  if (same.length > 1) return null;
  const words = new Set(name.split(" ").filter(word => word.length > 1));
  if (!words.size) return null;
  let best: { line: CatalogLine; score: number } | null = null;
  let tie = false;
  for (const line of lines) {
    const other = new Set(comparableName(line.description).split(" ").filter(word => word.length > 1));
    const common = [...words].filter(word => other.has(word)).length;
    const score = common / (words.size + other.size - common);
    if (score < 0.5) continue;
    if (!best || score > best.score) { best = { line, score }; tie = false; }
    else if (score === best.score) tie = true;
  }
  return best && !tie ? { sourceRow: best.line.sourceRow, exact: false } : null;
}

export type ProductState = "approved" | "blocked" | "stale" | "suggested" | "none";
export type ProductView = {
  product: RealProduct;
  key: string;
  state: ProductState;
  /** Linha confirmada (approved, blocked) ou sugerida (suggested). */
  line: CatalogLine | null;
  /** Para "suggested": o nome bate exatamente? */
  exact: boolean;
};

/**
 * Estado de cada produto para a tela:
 * approved = vínculo confirmado numa linha pronta; blocked = confirmado numa linha que a contabilidade ainda não
 * fechou (a nota inteira fica bloqueada); stale = vínculo aponta para linha que não existe mais na planilha ou
 * para uma versão antiga dela (precisa ser refeito);
 * suggested = sem vínculo, com sugestão; none = sem vínculo e sem sugestão.
 */
export function describeProduct(product: RealProduct, catalog: readonly CatalogLine[]): ProductView {
  const key = productKey(product);
  const byRow = (row: number | null) => (row === null ? null : catalog.find(line => line.sourceRow === row) ?? null);
  if (product.link?.status === "approved") {
    const line = byRow(product.link.catalogSourceRow);
    // "needs_relink" = a rota conferiu e o vínculo aponta para uma versão antiga da planilha: tem de ser refeito.
    return { product, key, state: !line || product.routeState === "needs_relink" ? "stale" : line.pending ? "blocked" : "approved", line, exact: false };
  }
  const fromRoute = byRow(product.suggestedRow);
  const local = fromRoute ? null : suggestCatalogLine(product, catalog);
  const line = fromRoute ?? byRow(local?.sourceRow ?? null);
  if (!line) return { product, key, state: "none", line: null, exact: false };
  const exact = fromRoute ? product.suggestedExact ?? comparableName(fromRoute.description) === comparableName(product.name) : local!.exact;
  return { product, key, state: "suggested", line, exact };
}

/** Produtos que o botão "Confirmar todos os que batem exatamente" confirma: nome igual e linha já liberada. */
export function exactMatches(views: readonly ProductView[]): ProductView[] {
  return views.filter(view => view.state === "suggested" && view.exact && view.line !== null && !view.line.pending);
}

export type ProductFilter = "todos" | "pendentes" | "confirmados" | "bloqueados";
export function matchesProductFilter(view: ProductView, filter: ProductFilter): boolean {
  if (filter === "confirmados") return view.state === "approved";
  if (filter === "bloqueados") return view.state === "blocked";
  if (filter === "pendentes") return view.state === "suggested" || view.state === "none" || view.state === "stale";
  return true;
}

export function productCounts(views: readonly ProductView[]) {
  return {
    total: views.length,
    approved: views.filter(view => view.state === "approved").length,
    blocked: views.filter(view => view.state === "blocked").length,
    pending: views.filter(view => view.state === "suggested" || view.state === "none" || view.state === "stale").length,
    exact: exactMatches(views).length,
  };
}

// ---------------------------------------------------------------------------------------------------------------
// Abas da lista: o filtro vai no endereço (?situacao=...), para valer o botão voltar e o link direto
// ---------------------------------------------------------------------------------------------------------------

export const PRODUCT_FILTER_PARAM = "situacao";
export const PRODUCT_FILTERS: ReadonlyArray<{ key: ProductFilter; label: string }> = [
  { key: "todos", label: "Todos" }, { key: "pendentes", label: "Falta confirmar" },
  { key: "confirmados", label: "Confirmados" }, { key: "bloqueados", label: "Bloqueados" },
];

/** Aba pedida no endereço; qualquer valor desconhecido (ou ausente) é "todos". */
export function productFilterFromParam(value: string | null | undefined): ProductFilter {
  return PRODUCT_FILTERS.find(filter => filter.key === value)?.key ?? "todos";
}

/** Endereço de uma aba, a partir do endereço da página (sem o filtro). "todos" é o endereço limpo. */
export function productFilterHref(base: string, filter: ProductFilter): string {
  return filter === "todos" ? base : `${base}?${PRODUCT_FILTER_PARAM}=${filter}`;
}

/** Quantos produtos cada aba mostra. */
export function productFilterCount(counts: ReturnType<typeof productCounts>, filter: ProductFilter): number {
  return filter === "confirmados" ? counts.approved : filter === "bloqueados" ? counts.blocked : filter === "pendentes" ? counts.pending : counts.total;
}

/** O selo de cada produto: o nome curto, a cor e a frase completa (para leitor de tela e para quem passa o mouse). */
export function productStatus(state: ProductState): { label: string; tone: "ok" | "warn" | "bad"; description: string } {
  if (state === "approved") return { label: "Confirmado", tone: "ok", description: "Pronto para sair na nota de consumo" };
  if (state === "blocked") return { label: "Bloqueado", tone: "bad", description: "A linha aguarda a contabilidade e a nota com este produto não sai" };
  return { label: "Falta confirmar", tone: "warn", description: "Sem confirmação, a nota de consumo com este produto não sai" };
}

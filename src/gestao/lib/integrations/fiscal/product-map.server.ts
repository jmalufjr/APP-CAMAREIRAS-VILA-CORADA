import "server-only";
import { createClient } from "@supabase/supabase-js";
import { listConsumptionProducts, type ConsumptionProduct } from "@/gestao/lib/integrations/consumos/consumption-raw-lines.server";
import {
  ACCOUNTANT_CATALOG_VERSION, productMapKey,
  type ConsumptionCategory, type ProductMapEntry, type ProductMapRow,
} from "./notes-contract";
import { listProductMap } from "./notes-read.server";
import {
  CONSUMPTION_CATEGORY_LABELS, SERVICE_CHARGE_ROW_MESSAGE, catalogOptions, findCatalogRow, isConsumptionCategory, resolveClassification, suggestCatalogRow,
  type CatalogOption, type CatalogSuggestion,
} from "./product-map";

/**
 * Vínculo APROVADO POR PESSOA entre o produto real (frigobar ou bar) e o item da tabela da contabilidade.
 * A tela mostra uma sugestão por nome; nada é vinculado sozinho. O que fica gravado é o id do produto, a linha
 * da tabela e quem aprovou; remover não apaga (status "removed"), e cada mudança fica no histórico do banco.
 */

const PROPERTY_NAME = "Vila Corada";
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export type ProductLinkState = "ready" | "pending_accountant" | "needs_relink" | "unlinked";
export const PRODUCT_LINK_STATE_LABELS: Record<ProductLinkState, string> = {
  ready: "Pronto para a nota",
  pending_accountant: "Aguardando a contabilidade",
  needs_relink: "Refazer o vínculo",
  unlinked: "Sem vínculo",
};
/** Selo do produto ligado a uma linha de serviço (taxa de rolha). */
export const SERVICE_CHARGE_LINK_LABEL = "Serviço — fora da nota como item";
const STATE_MESSAGES: Record<ProductLinkState, string | null> = {
  ready: null,
  pending_accountant: "A contabilidade ainda não liberou o item escolhido. Contas com este produto ficam sem nota até lá.",
  needs_relink: "O vínculo ficou desatualizado. Escolha de novo o item da tabela da contabilidade.",
  unlinked: "Escolha o item da tabela da contabilidade que corresponde a este produto. Sem isso, contas com ele ficam sem nota.",
};

export type ProductLinkRow = {
  category: ConsumptionCategory;
  categoryLabel: string;
  productId: string;
  name: string;
  priceCents: number;
  /** false = produto fora do cardápio hoje (pode aparecer em contas antigas). */
  active: boolean;
  group: string | null;
  /** Revisão do vínculo para a próxima gravação; 0 = nunca vinculado. */
  revision: number;
  state: ProductLinkState;
  stateLabel: string;
  stateMessage: string | null;
  /** Vínculo aprovado em vigor. */
  link: { catalogSourceRow: number; catalogVersion: string; catalogDescription: string | null; approvedBy: string; approvedAt: string; note: string | null } | null;
  /** Sugestão por nome, só quando não há vínculo aprovado. Precisa de confirmação de uma pessoa. */
  suggestion: CatalogSuggestion | null;
};
export type ProductLinksView = {
  products: ProductLinkRow[];
  /** Vínculos aprovados de produtos que não existem mais no cardápio. */
  orphans: { category: ConsumptionCategory; productId: string; name: string; revision: number }[];
  catalog: CatalogOption[];
  catalogVersion: string;
  summary: { total: number; ready: number; pendingAccountant: number; needsRelink: number; unlinked: number };
};

export type ProductMapErrorCode = "INVALID_INPUT" | "PRODUCT_NOT_FOUND" | "CATALOG_ROW_INVALID" | "PRODUCT_MAP_CHANGED" | "LINK_NOT_FOUND"
  | "SOURCE_UNAVAILABLE" | "FISCAL_UNAVAILABLE";
const ERROR_MESSAGES: Record<ProductMapErrorCode, string> = {
  INVALID_INPUT: "Pedido inválido. Atualize a página e tente de novo.",
  PRODUCT_NOT_FOUND: "Este produto não existe mais no cardápio. Atualize a página.",
  CATALOG_ROW_INVALID: "Escolha um item da tabela da contabilidade da mesma origem do produto (frigobar ou bar).",
  PRODUCT_MAP_CHANGED: "Este vínculo acabou de ser alterado por outra pessoa. Atualize a página antes de continuar.",
  LINK_NOT_FOUND: "Este produto não tem vínculo aprovado para remover.",
  SOURCE_UNAVAILABLE: "Não foi possível ler os produtos do cardápio agora. Nada foi alterado; tente de novo em instantes.",
  FISCAL_UNAVAILABLE: "Não foi possível consultar os vínculos agora. Nada foi alterado; tente de novo em instantes.",
};
export class ProductMapError extends Error {
  constructor(readonly code: ProductMapErrorCode) { super(code); this.name = "ProductMapError"; }
}
export function productMapErrorMessage(error: unknown): { code: string; message: string } {
  const code: ProductMapErrorCode = error instanceof ProductMapError ? error.code : "FISCAL_UNAVAILABLE";
  return { code, message: ERROR_MESSAGES[code] };
}

async function context() {
  if (!process.env.SUPABASE_URL || !process.env.SUPABASE_SERVICE_ROLE_KEY) throw new ProductMapError("FISCAL_UNAVAILABLE");
  const db = createClient(process.env.SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY,
    { db: { schema: "gestao" }, auth: { persistSession: false, autoRefreshToken: false } });
  const { data, error } = await db.from("properties").select("id").eq("name", PROPERTY_NAME).single();
  const id = (data as { id?: unknown } | null)?.id;
  if (error || typeof id !== "string") throw new ProductMapError("FISCAL_UNAVAILABLE");
  return { db, property: id };
}

function rowFor(product: ConsumptionProduct, entry: ProductMapEntry | undefined): ProductLinkRow {
  const base = { category: product.category, categoryLabel: CONSUMPTION_CATEGORY_LABELS[product.category], productId: product.productId,
    name: product.name, priceCents: product.priceCents, active: product.active, group: product.group, revision: entry?.revision ?? 0 };
  if (!entry || entry.status !== "approved") {
    return { ...base, state: "unlinked", stateLabel: PRODUCT_LINK_STATE_LABELS.unlinked, stateMessage: STATE_MESSAGES.unlinked, link: null,
      suggestion: suggestCatalogRow(product.category, product.name) };
  }
  const resolved = resolveClassification(product.category, product.productId, entry);
  // Linha de serviço (taxa de rolha) liberada está pronta: só que fica fora da nota como item (soma na taxa de serviço).
  const serviceCharge = !resolved.ok && resolved.reason === "service_charge";
  const state: ProductLinkState = resolved.ok || serviceCharge ? "ready" : resolved.reason === "pending" ? "pending_accountant" : "needs_relink";
  return { ...base, state, stateLabel: serviceCharge ? SERVICE_CHARGE_LINK_LABEL : PRODUCT_LINK_STATE_LABELS[state],
    stateMessage: serviceCharge ? SERVICE_CHARGE_ROW_MESSAGE : STATE_MESSAGES[state], suggestion: null,
    link: { catalogSourceRow: entry.catalogSourceRow, catalogVersion: entry.catalogVersion,
      catalogDescription: resolved.ok ? resolved.classification.catalogDescription : resolved.catalogDescription,
      approvedBy: entry.actor, approvedAt: entry.updatedAt, note: entry.note } };
}

/** Produtos reais do cardápio com o vínculo em vigor, a situação de cada um e a sugestão por nome. */
export async function listProductLinks(): Promise<ProductLinksView> {
  const [products, links] = await Promise.all([listConsumptionProducts(), listProductMap({ includeRemoved: true })]);
  if (products.state !== "ready") throw new ProductMapError("SOURCE_UNAVAILABLE");
  if (!links.available) throw new ProductMapError("FISCAL_UNAVAILABLE");
  const byKey = new Map(links.entries.map(entry => [productMapKey(entry.category, entry.productId), entry]));
  const known = new Set(products.products.map(product => productMapKey(product.category, product.productId)));
  const order = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);
  const rows = products.products.map(product => rowFor(product, byKey.get(productMapKey(product.category, product.productId))))
    .sort((a, b) => order(a.category, b.category) || Number(b.active) - Number(a.active) || a.name.localeCompare(b.name, "pt-BR") || order(a.productId, b.productId));
  const count = (state: ProductLinkState) => rows.filter(row => row.state === state).length;
  return {
    products: rows,
    orphans: links.entries.filter(entry => entry.status === "approved" && !known.has(productMapKey(entry.category, entry.productId)))
      .map(entry => ({ category: entry.category, productId: entry.productId, name: entry.productName, revision: entry.revision })),
    catalog: catalogOptions(), catalogVersion: ACCOUNTANT_CATALOG_VERSION,
    summary: { total: rows.length, ready: count("ready"), pendingAccountant: count("pending_accountant"), needsRelink: count("needs_relink"), unlinked: count("unlinked") },
  };
}

export type ProductLinkInput = { category: unknown; productId: unknown; expectedRevision: unknown; note?: unknown; actor: string };

function parse(input: ProductLinkInput) {
  const noteGiven = input.note !== undefined && input.note !== null;
  const note = typeof input.note === "string" ? input.note.replace(/[\u0000-\u001f\u007f]/g, " ").replace(/\s+/g, " ").trim() : "";
  if (!isConsumptionCategory(input.category) || typeof input.productId !== "string" || !UUID.test(input.productId)
    || typeof input.expectedRevision !== "number" || !Number.isSafeInteger(input.expectedRevision) || input.expectedRevision < 0
    || (noteGiven && typeof input.note !== "string") || note.length > 300
    || typeof input.actor !== "string" || !input.actor.trim() || input.actor.length > 120)
    throw new ProductMapError("INVALID_INPUT");
  return { category: input.category, productId: input.productId.toLowerCase(), expectedRevision: input.expectedRevision,
    note: note || null, actor: input.actor.trim() };
}
function entryOf(row: ProductMapRow): ProductMapEntry {
  return { category: row.category, productId: row.product_id, catalogVersion: row.catalog_version, catalogSourceRow: Number(row.catalog_source_row),
    productName: row.product_name, status: row.status, revision: Number(row.revision), actor: row.actor, note: row.note, updatedAt: row.updated_at };
}
type MapDb = Awaited<ReturnType<typeof context>>["db"];
async function currentRow(db: MapDb, property: string, category: ConsumptionCategory, productId: string): Promise<ProductMapRow | null> {
  const { data, error } = await db.from("fiscal_product_map").select("*").eq("property_id", property).eq("category", category).eq("product_id", productId).maybeSingle();
  if (error) throw new ProductMapError("FISCAL_UNAVAILABLE");
  return data as ProductMapRow | null;
}

/**
 * Aprova (ou troca) o vínculo de um produto. O nome gravado é o do cardápio de agora, lido no servidor; o que a
 * tela manda é só o id do produto e a linha escolhida. Pode apontar para um item que a contabilidade ainda não
 * liberou: o vínculo fica registrado, mas a nota continua bloqueada até a liberação.
 */
export async function approveProductLink(input: ProductLinkInput & { catalogSourceRow: unknown }): Promise<ProductMapEntry> {
  const parsed = parse(input);
  if (typeof input.catalogSourceRow !== "number" || !Number.isSafeInteger(input.catalogSourceRow)) throw new ProductMapError("INVALID_INPUT");
  const catalogRow = findCatalogRow(parsed.category, input.catalogSourceRow);
  if (!catalogRow) throw new ProductMapError("CATALOG_ROW_INVALID");
  const products = await listConsumptionProducts();
  if (products.state !== "ready") throw new ProductMapError("SOURCE_UNAVAILABLE");
  const product = products.products.find(item => item.category === parsed.category && item.productId === parsed.productId);
  if (!product) throw new ProductMapError("PRODUCT_NOT_FOUND");
  const productName = product.name.replace(/[\u0000-\u001f\u007f]/g, " ").replace(/\s+/g, " ").trim().slice(0, 200) || "Produto sem nome";
  const { db, property } = await context();
  const current = await currentRow(db, property, parsed.category, parsed.productId);
  if ((current?.revision ?? 0) !== parsed.expectedRevision) throw new ProductMapError("PRODUCT_MAP_CHANGED");
  const values = { catalog_version: ACCOUNTANT_CATALOG_VERSION, catalog_source_row: catalogRow.sourceRow, product_name: productName,
    status: "approved" as const, actor: parsed.actor, note: parsed.note };
  const result = current
    ? await db.from("fiscal_product_map").update({ ...values, revision: current.revision + 1 })
        .eq("property_id", property).eq("category", parsed.category).eq("product_id", parsed.productId).eq("revision", current.revision).select("*").single()
    : await db.from("fiscal_product_map").insert({ ...values, revision: 1, property_id: property, category: parsed.category, product_id: parsed.productId })
        .select("*").single();
  // Linha que mudou no meio (ou criada por outra pessoa) faz a gravação falhar: nunca sobrescrever às cegas.
  if (result.error || !result.data) throw new ProductMapError("PRODUCT_MAP_CHANGED");
  return entryOf(result.data as ProductMapRow);
}

/** Remove o vínculo de um produto (status "removed"). Contas com ele voltam a ficar bloqueadas até novo vínculo. */
export async function removeProductLink(input: ProductLinkInput): Promise<ProductMapEntry> {
  const parsed = parse(input);
  const { db, property } = await context();
  const current = await currentRow(db, property, parsed.category, parsed.productId);
  if (!current || current.status !== "approved") throw new ProductMapError("LINK_NOT_FOUND");
  if (current.revision !== parsed.expectedRevision) throw new ProductMapError("PRODUCT_MAP_CHANGED");
  const { data, error } = await db.from("fiscal_product_map").update({ status: "removed", revision: current.revision + 1, actor: parsed.actor, note: parsed.note })
    .eq("property_id", property).eq("category", parsed.category).eq("product_id", parsed.productId).eq("revision", current.revision).select("*").single();
  if (error || !data) throw new ProductMapError("PRODUCT_MAP_CHANGED");
  return entryOf(data as ProductMapRow);
}

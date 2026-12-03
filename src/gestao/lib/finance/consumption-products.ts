import type { ConsumptionChargeItem } from "./receipt-distributions";
import { SERVICE_CHARGE_RATE } from "@/lib/room-bills";

/**
 * Consumo na reserva só com produtos do cardápio (pedido de 03/12/2026): o frigobar e o bar da piscina cadastrados
 * no aplicativo de consumo. O preço vem do cadastro, nunca digitado; o total é a soma. Os itens gravados levam o id
 * "minibar:<produto>" / "pool_bar:<produto>", o mesmo da conta do aplicativo, e por isso podem sair na nota de consumo.
 * Funções puras, usadas pela tela e pelo servidor: a conferência de verdade é no servidor, com o cardápio lido na hora.
 */
export type CatalogProduct = { category: ConsumptionChargeItem["category"]; productId: string; name: string; priceCents: number; active: boolean; group?: string | null };
/** Produto escolhido na tela: o produto, a quantidade e o preço unitário que a pessoa viu (conferido no servidor). */
export type ProductPick = { category: ConsumptionChargeItem["category"]; productId: string; quantity: number; unitCents: number };

export const MAX_PICK_QUANTITY = 999;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const productItemId = (category: ConsumptionChargeItem["category"], productId: string) => `${category}:${productId.toLowerCase()}`;
export const CATEGORY_LABEL: Record<ConsumptionChargeItem["category"], string> = { minibar: "Frigobar", pool_bar: "Bar da piscina" };
const sameItem = (a: Pick<ConsumptionChargeItem, "quantity" | "totalCents">, b: Pick<ConsumptionChargeItem, "quantity" | "totalCents">) =>
  a.quantity === b.quantity && a.totalCents === b.totalCents;

/** Lê a lista de produtos escolhidos que veio da tela; null = pedido torto (produto repetido, quantidade ou preço inválidos). */
export function parseProductPicks(value: unknown): ProductPick[] | null {
  if (!Array.isArray(value) || value.length < 1 || value.length > 200) return null;
  const seen = new Set<string>();
  const picks: ProductPick[] = [];
  for (const raw of value) {
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
    const row = raw as Record<string, unknown>;
    if ((row.category !== "minibar" && row.category !== "pool_bar") || typeof row.productId !== "string" || !UUID.test(row.productId)
      || !Number.isSafeInteger(row.quantity) || Number(row.quantity) < 1 || Number(row.quantity) > MAX_PICK_QUANTITY
      || !Number.isSafeInteger(row.unitCents) || Number(row.unitCents) < 1) return null;
    const key = productItemId(row.category, row.productId);
    if (seen.has(key)) return null;
    seen.add(key);
    picks.push({ category: row.category, productId: row.productId.toLowerCase(), quantity: Number(row.quantity), unitCents: Number(row.unitCents) });
  }
  return picks;
}

/** Descrição da cobrança: os produtos em uma linha ("2× Água, 1× Cerveja"), cortada em 200 letras. */
export function productsDescription(items: readonly Pick<ConsumptionChargeItem, "description" | "quantity">[]): string {
  const text = items.map(item => `${item.quantity}× ${item.description}`).join(", ");
  return text.length <= 200 ? text : `${text.slice(0, 199).trimEnd()}…`;
}

export type PricedProducts = { ok: true; items: ConsumptionChargeItem[]; amountCents: number; description: string }
  | { ok: false; code: "PRODUCT_UNAVAILABLE" | "PRODUCT_PRICE_CHANGED" };
/**
 * Produtos escolhidos → itens da cobrança. O preço unitário que a pessoa viu tem de ser o do cardápio de agora, ou,
 * na edição, o que já estava gravado para aquele produto (editar só a data não muda o preço de um consumo antigo).
 * Produto novo precisa estar ativo no cardápio; um que já estava gravado continua valendo mesmo que tenha saído.
 */
export function priceProductPicks(picks: readonly ProductPick[], catalog: readonly CatalogProduct[],
  saved: readonly ConsumptionChargeItem[] | null = null): PricedProducts {
  const byKey = new Map(catalog.map(product => [productItemId(product.category, product.productId), product]));
  const savedByKey = new Map((saved ?? []).map(item => [item.id.toLowerCase(), item]));
  const items: ConsumptionChargeItem[] = [];
  let amountCents = 0;
  for (const pick of picks) {
    const key = productItemId(pick.category, pick.productId);
    const product = byKey.get(key);
    const previous = savedByKey.get(key);
    const previousUnit = previous && previous.quantity > 0 && previous.totalCents % previous.quantity === 0 ? previous.totalCents / previous.quantity : null;
    if ((!product || !product.active) && previousUnit === null) return { ok: false, code: "PRODUCT_UNAVAILABLE" };
    const allowed = new Set<number>();
    if (product?.active && Number.isSafeInteger(product.priceCents) && product.priceCents > 0) allowed.add(product.priceCents);
    if (previousUnit !== null) allowed.add(previousUnit);
    if (!allowed.has(pick.unitCents)) return { ok: false, code: "PRODUCT_PRICE_CHANGED" };
    const name = (product?.name ?? previous?.description ?? "").replace(/\s+/g, " ").trim().slice(0, 200);
    if (!name) return { ok: false, code: "PRODUCT_UNAVAILABLE" };
    const totalCents = pick.unitCents * pick.quantity;
    amountCents += totalCents;
    if (!Number.isSafeInteger(amountCents)) return { ok: false, code: "PRODUCT_UNAVAILABLE" };
    items.push({ id: key, category: pick.category, description: name, quantity: pick.quantity, totalCents });
  }
  return { ok: true, items, amountCents, description: productsDescription(items) };
}

/**
 * Taxa de serviço do bar na correção de uma conta do aplicativo: a conta original cobrou os 10% do bar? (algum item
 * do bar veio com taxa). Assim, item do bar mudado ou incluído leva a mesma taxa, pela mesma conta do aplicativo
 * (arredondada por item); conta com a taxa isenta continua sem ela. Frigobar nunca tem taxa.
 */
export const accountChargesPoolFee = (sourceItems: readonly ConsumptionChargeItem[]) =>
  sourceItems.some(item => item.category === "pool_bar" && Number(item.serviceChargeCents) > 0);
/** Valor de um item corrigido: preço unitário × quantidade, mais os 10% quando é do bar e a conta cobra a taxa. */
export function correctedItemTotal(category: ConsumptionChargeItem["category"], unitCents: number, quantity: number, poolFee: boolean): number {
  const gross = unitCents * quantity;
  return category === "pool_bar" && poolFee ? gross + Math.round(gross * SERVICE_CHARGE_RATE) : gross;
}
/** Preço unitário (sem a taxa) que a conta original cobrou do item; null quando não dá para saber com exatidão. */
export function sourceUnitCents(item: ConsumptionChargeItem): number | null {
  const net = item.totalCents - (Number(item.serviceChargeCents) > 0 ? Number(item.serviceChargeCents) : 0);
  return item.quantity > 0 && net > 0 && net % item.quantity === 0 ? net / item.quantity : null;
}

/**
 * Correção dos itens de uma conta que veio do aplicativo: cada item tem de ser um produto do cardápio. Um item igual
 * ao original do aplicativo, ou igual ao da correção anterior, fica como está (mesmo que o produto tenha saído do
 * cardápio ou mudado de preço). Um item mudado ou novo vale preço unitário × quantidade (+10% do bar, quando a conta
 * cobra a taxa), com o preço de hoje do cardápio ou o preço unitário que a conta original cobrou daquele produto.
 * O nome sai do cardápio. Resultado: os itens prontos, ou o motivo da recusa.
 */
export function checkCorrectedItems(items: readonly ConsumptionChargeItem[], sourceItems: readonly ConsumptionChargeItem[],
  catalog: readonly CatalogProduct[], currentItems: readonly ConsumptionChargeItem[] | null = null):
  { ok: true; items: ConsumptionChargeItem[] } | { ok: false; code: "PRODUCT_UNAVAILABLE" | "LEGACY_LOCAL_ITEM" } {
  const byKey = new Map(catalog.map(product => [productItemId(product.category, product.productId), product]));
  const original = new Map(sourceItems.map(item => [item.id.toLowerCase(), item]));
  const current = new Map((currentItems ?? []).map(item => [item.id.toLowerCase(), item]));
  const poolFee = accountChargesPoolFee(sourceItems);
  const result: ConsumptionChargeItem[] = [];
  for (const item of items) {
    const id = item.id.toLowerCase();
    const [category, productId] = id.split(":");
    if (category === "local") return { ok: false, code: "LEGACY_LOCAL_ITEM" };
    if ((category !== "minibar" && category !== "pool_bar") || category !== item.category || !UUID.test(productId ?? "")) return { ok: false, code: "PRODUCT_UNAVAILABLE" };
    const source = original.get(id);
    const unchanged = (source && sameItem(source, item) ? source : null) ?? (current.get(id) && sameItem(current.get(id)!, item) ? current.get(id)! : null);
    if (unchanged) { result.push({ id, category: item.category, description: unchanged.description, quantity: item.quantity, totalCents: item.totalCents }); continue; }
    const product = byKey.get(id);
    const units = new Set<number>();
    if (product?.active && product.priceCents > 0) units.add(product.priceCents);
    const sourceUnit = source ? sourceUnitCents(source) : null;
    if (sourceUnit !== null) units.add(sourceUnit);
    if (item.quantity < 1 || ![...units].some(unit => correctedItemTotal(item.category, unit, item.quantity, poolFee) === item.totalCents))
      return { ok: false, code: "PRODUCT_UNAVAILABLE" };
    const name = (product?.name ?? source?.description ?? "").replace(/\s+/g, " ").trim().slice(0, 200);
    result.push({ id, category: item.category, description: name || item.description, quantity: item.quantity, totalCents: item.totalCents });
  }
  return { ok: true, items: result };
}

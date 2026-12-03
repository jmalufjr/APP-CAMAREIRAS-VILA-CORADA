import { describe, expect, it } from "vitest";
import { accountChargesPoolFee, checkCorrectedItems, correctedItemTotal, parseProductPicks, priceProductPicks, productsDescription,
  sourceUnitCents, type CatalogProduct } from "./consumption-products";
import { itemizedConsumptionLines } from "@/gestao/lib/integrations/fiscal/consumption-note-routing";

/** Consumo na reserva só com produtos do cardápio (pedido de 03/12/2026). Tudo sintético. */
const WATER = "0f0e0d0c-0b0a-4908-8706-050403020100";
const BEER = "1f0e0d0c-0b0a-4908-8706-050403020100";
const OLD = "2f0e0d0c-0b0a-4908-8706-050403020100";
const catalog: CatalogProduct[] = [
  { category: "minibar", productId: WATER, name: "Água  sintética", priceCents: 600, active: true },
  { category: "pool_bar", productId: BEER, name: "Cerveja sintética", priceCents: 1500, active: true, group: "Bebidas" },
  { category: "minibar", productId: OLD, name: "Produto antigo", priceCents: 900, active: false },
];
const water = (quantity: number, unitCents = 600) => ({ category: "minibar" as const, productId: WATER, quantity, unitCents });
const beer = (quantity: number, unitCents = 1500) => ({ category: "pool_bar" as const, productId: BEER, quantity, unitCents });

describe("produtos escolhidos na tela", () => {
  it("só produto do cardápio, sem repetir, quantidade inteira de 1 a 999 e com o preço que a pessoa viu", () => {
    expect(parseProductPicks([{ ...water(2), productId: WATER.toUpperCase() }])).toEqual([water(2)]);
    for (const wrong of [[], null, "x", [water(1000)], [{ ...water(1), productId: "x" }], [water(1), water(2)], [{ ...water(1), unitCents: 0 }],
      [{ category: "minibar", productId: WATER, quantity: 1 }]])
      expect(parseProductPicks(wrong)).toBeNull();
  });
  it("preço e nome do cardápio; total é a soma; os itens saem na nota de consumo", () => {
    const priced = priceProductPicks([water(2), beer(1)], catalog);
    expect(priced).toEqual({ ok: true, amountCents: 2700, description: "2× Água sintética, 1× Cerveja sintética", items: [
      { id: `minibar:${WATER}`, category: "minibar", description: "Água sintética", quantity: 2, totalCents: 1200 },
      { id: `pool_bar:${BEER}`, category: "pool_bar", description: "Cerveja sintética", quantity: 1, totalCents: 1500 }] });
    if (priced.ok) expect(itemizedConsumptionLines(priced.items, priced.amountCents)).toHaveLength(2);
  });
  it("preço diferente do cardápio (mudou com a tela aberta): recusa com o motivo certo", () => {
    expect(priceProductPicks([water(1, 550)], catalog)).toEqual({ ok: false, code: "PRODUCT_PRICE_CHANGED" });
  });
  it("produto inativo ou inexistente: recusa", () => {
    expect(priceProductPicks([{ category: "minibar", productId: OLD, quantity: 1, unitCents: 900 }], catalog)).toEqual({ ok: false, code: "PRODUCT_UNAVAILABLE" });
    expect(priceProductPicks([{ category: "pool_bar", productId: WATER, quantity: 1, unitCents: 600 }], catalog)).toEqual({ ok: false, code: "PRODUCT_UNAVAILABLE" });
  });
  it("na edição, o preço gravado continua valendo, mesmo com o produto fora do cardápio ou com preço novo", () => {
    const saved = [{ id: `minibar:${OLD}`, category: "minibar" as const, description: "Produto antigo", quantity: 1, totalCents: 800 },
      { id: `minibar:${WATER}`, category: "minibar" as const, description: "Água", quantity: 2, totalCents: 1000 }];
    const priced = priceProductPicks([{ category: "minibar", productId: OLD, quantity: 3, unitCents: 800 }, water(2, 500)], catalog, saved);
    expect(priced).toMatchObject({ ok: true, amountCents: 3400 });
    // O preço de hoje também vale.
    expect(priceProductPicks([water(2, 600)], catalog, saved)).toMatchObject({ ok: true, amountCents: 1200 });
  });
  it("descrição longa é cortada em 200 letras", () => {
    const text = productsDescription(Array.from({ length: 30 }, (_, index) => ({ description: `Produto ${index}`, quantity: 1 })));
    expect(text.length).toBeLessThanOrEqual(200);
    expect(text.endsWith("…")).toBe(true);
  });
});

describe("correção dos itens de uma conta do aplicativo", () => {
  const source = [{ id: `minibar:${OLD}`, category: "minibar" as const, description: "Produto antigo", quantity: 2, totalCents: 1600 }];
  it("item original igual fica como estava, mesmo fora do cardápio; mudando a quantidade, vale o preço unitário cobrado", () => {
    expect(checkCorrectedItems(source, source, catalog)).toEqual({ ok: true, items: source });
    expect(checkCorrectedItems([{ ...source[0], quantity: 1, totalCents: 800 }], source, catalog)).toEqual({ ok: true, items: [{ ...source[0], quantity: 1, totalCents: 800 }] });
  });
  it("item novo só do cardápio ativo e pelo preço do cadastro", () => {
    expect(checkCorrectedItems([{ id: `pool_bar:${BEER}`, category: "pool_bar", description: "x", quantity: 2, totalCents: 3000 }], source, catalog))
      .toEqual({ ok: true, items: [{ id: `pool_bar:${BEER}`, category: "pool_bar", description: "Cerveja sintética", quantity: 2, totalCents: 3000 }] });
    expect(checkCorrectedItems([{ id: `pool_bar:${BEER}`, category: "pool_bar", description: "x", quantity: 2, totalCents: 2000 }], source, catalog)).toMatchObject({ ok: false });
    expect(checkCorrectedItems([{ id: `pool_bar:${WATER}`, category: "pool_bar", description: "x", quantity: 1, totalCents: 600 }], source, catalog)).toMatchObject({ ok: false });
  });
  it("item digitado à mão numa correção antiga: recusa com o motivo próprio", () => {
    expect(checkCorrectedItems([{ id: "local:1", category: "minibar", description: "Livre", quantity: 1, totalCents: 100 }], source, catalog))
      .toEqual({ ok: false, code: "LEGACY_LOCAL_ITEM" });
  });
  it("conta que cobra os 10% do bar: item do bar mudado ou novo leva a taxa, sempre igual (nunca por acaso de divisão)", () => {
    // 3 × R$ 7,77 = 2331 + 233 de taxa = 2564 (não divide por 3).
    const poolSource = [{ id: `pool_bar:${BEER}`, category: "pool_bar" as const, description: "Cerveja", quantity: 3, totalCents: 2564, serviceChargeCents: 233 }];
    expect(accountChargesPoolFee(poolSource)).toBe(true);
    expect(sourceUnitCents(poolSource[0])).toBe(777);
    expect(correctedItemTotal("pool_bar", 777, 4, true)).toBe(3108 + 311);
    expect(checkCorrectedItems([{ ...poolSource[0], quantity: 4, totalCents: 3419 }], poolSource, catalog)).toMatchObject({ ok: true });
    // Sem a taxa, não: a conta cobra os 10%.
    expect(checkCorrectedItems([{ ...poolSource[0], quantity: 4, totalCents: 3108 }], poolSource, catalog)).toMatchObject({ ok: false });
    // Pelo preço de hoje do cardápio também vale, com a taxa: 1 × 1500 + 150.
    expect(checkCorrectedItems([{ ...poolSource[0], quantity: 1, totalCents: 1650 }], poolSource, catalog)).toMatchObject({ ok: true });
    // Frigobar nunca leva taxa.
    expect(correctedItemTotal("minibar", 600, 2, true)).toBe(1200);
  });
  it("recorreção: item que ficou como na correção anterior vale como está, mesmo com o preço do cardápio mudado", () => {
    const current = [{ id: `minibar:${OLD}`, category: "minibar" as const, description: "Produto antigo", quantity: 3, totalCents: 2700 }];
    expect(checkCorrectedItems(current, source, catalog)).toMatchObject({ ok: false });
    expect(checkCorrectedItems(current, source, catalog, current)).toEqual({ ok: true, items: current });
  });
});

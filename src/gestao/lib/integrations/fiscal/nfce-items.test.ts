import { describe, expect, it } from "vitest";
import type { AccountantCatalogProduct } from "./nfce-accountant-catalog";
import {
  allocateServiceFee, classifyNfceItem, formatBrl, groupNfceLines, nfceItemCode, nfceItemInputs, nfceItemsHash, nfcePayment,
  nfcePaymentInputs, onlyServiceChargeLines, sealedNfceItems, splitServiceChargeItems, type RawNfceLine, splitCourtesyItems,
} from "./nfce-items";
import { ACCOUNTANT_CATALOG_VERSION, productMapKey, type ProductMapEntry } from "./notes-contract";

const WATER = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const SNACK = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const DRINK = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";

const catalog: AccountantCatalogProduct[] = [
  { sourceRow: 7, section: "Frigobar", description: "Água sem gás", referencePriceCents: 500, unit: "UN", ncm: "22011000", cest: "0300504",
    cfop: "5405", icmsOrigin: "0", csosn: "500", pisCst: "04", cofinsCst: "04", accountantNote: "", clarificationPending: false },
  { sourceRow: 12, section: "Bar da piscina", description: "Bolinho sintético", referencePriceCents: 6000, unit: "PORC", ncm: "16042090", cest: "",
    cfop: "5101", icmsOrigin: "0", csosn: "102", pisCst: "49", cofinsCst: "49", accountantNote: "", clarificationPending: false },
  { sourceRow: 22, section: "Bar da piscina", description: "Item em dúvida", referencePriceCents: 3500, unit: "UN", ncm: null, cest: null,
    cfop: "5101", icmsOrigin: "0", csosn: "102", pisCst: "49", cofinsCst: "49", accountantNote: "", clarificationPending: true },
  { sourceRow: 31, section: "Bar da piscina", description: "Água sem gás", referencePriceCents: 500, unit: "UN", ncm: "22011000", cest: "0300504",
    cfop: "5405", icmsOrigin: "0", csosn: "500", pisCst: "04", cofinsCst: "04", accountantNote: "", clarificationPending: false },
  { sourceRow: 38, section: "Bar da piscina", description: "Taxa de rolha sintética", referencePriceCents: 2500, unit: "UN", ncm: null, cest: null,
    cfop: null, icmsOrigin: null, csosn: null, pisCst: null, cofinsCst: null, accountantNote: "", clarificationPending: false, nfceTreatment: "service_charge" },
];
const CORKAGE = "dddddddd-dddd-4ddd-8ddd-dddddddddddd";
const link = (category: "minibar" | "pool_bar", productId: string, catalogSourceRow: number, extra: Partial<ProductMapEntry> = {}): [string, ProductMapEntry] =>
  [productMapKey(category, productId), { category, productId, catalogVersion: ACCOUNTANT_CATALOG_VERSION, catalogSourceRow, productName: "sintético",
    status: "approved", revision: 1, actor: "synthetic", note: null, updatedAt: "2026-11-20T12:00:00Z", ...extra }];

describe("NFC-e items from raw consumption lines", () => {
  it("merges lines only when product AND price are the same, keeping exact unit prices", () => {
    const lines: RawNfceLine[] = [
      { category: "pool_bar", productId: SNACK, description: "Bolinho", quantity: 1, unitPriceCents: 6000 },
      { category: "pool_bar", productId: SNACK, description: "Bolinho", quantity: 2, unitPriceCents: 6000 },
      // mesmo produto em outra comanda, com o preço já reajustado: vira outro item
      { category: "pool_bar", productId: SNACK, description: "Bolinho", quantity: 1, unitPriceCents: 6500 },
      { category: "minibar", productId: WATER, description: "  Água   sem gás ", quantity: 3, unitPriceCents: 500 },
    ];
    const items = groupNfceLines(lines);
    expect(items.map(item => [item.lineNumber, item.category, item.description, item.quantity, item.unitPriceCents, item.totalCents])).toEqual([
      [1, "minibar", "Água sem gás", 3, 500, 1500],
      [2, "pool_bar", "Bolinho", 3, 6000, 18000],
      [3, "pool_bar", "Bolinho", 1, 6500, 6500],
    ]);
    // cada item fecha sozinho: total = quantidade x unitário, sem média
    for (const item of items) expect(item.totalCents).toBe(item.quantity * item.unitPriceCents);
    expect(items.reduce((sum, item) => sum + item.totalCents, 0)).toBe(26000);
  });

  it("is deterministic whatever the order of the lines, and never merges frigobar with bar", () => {
    const lines: RawNfceLine[] = [
      { category: "pool_bar", productId: WATER, description: "Água sem gás", quantity: 1, unitPriceCents: 500 },
      { category: "minibar", productId: WATER, description: "Água sem gás", quantity: 1, unitPriceCents: 500 },
      { category: "pool_bar", productId: DRINK, description: "Drinque", quantity: 2, unitPriceCents: 3000 },
    ];
    expect(groupNfceLines([...lines].reverse())).toEqual(groupNfceLines(lines));
    expect(groupNfceLines(lines)).toHaveLength(3);
  });

  it("refuses fractional or negative quantities and prices instead of rounding them", () => {
    const base = { category: "minibar" as const, productId: WATER, description: "Água" };
    expect(() => groupNfceLines([{ ...base, quantity: 1.5, unitPriceCents: 500 }])).toThrow("NFCE_LINE_INVALID");
    expect(() => groupNfceLines([{ ...base, quantity: 0, unitPriceCents: 500 }])).toThrow("NFCE_LINE_INVALID");
    expect(() => groupNfceLines([{ ...base, quantity: 1, unitPriceCents: 499.5 }])).toThrow("NFCE_LINE_INVALID");
    expect(() => groupNfceLines([{ ...base, quantity: 1, unitPriceCents: -1 }])).toThrow("NFCE_LINE_INVALID");
  });

  it("derives a stable product code from origin and id, never from the name", () => {
    expect(nfceItemCode("minibar", WATER)).toBe("FRG-AAAAAAAAAAAA4AAA8AAAAAAAAAAAAAAA");
    expect(nfceItemCode("pool_bar", WATER)).toBe("BAR-AAAAAAAAAAAA4AAA8AAAAAAAAAAAAAAA");
    expect(nfceItemCode("minibar", WATER).length).toBeLessThanOrEqual(60);
  });
});

describe("fiscal classification comes only from a link approved by a person", () => {
  const [water] = groupNfceLines([{ category: "minibar", productId: WATER, description: "Água sem gás", quantity: 1, unitPriceCents: 500 }]);
  const [snack] = groupNfceLines([{ category: "pool_bar", productId: SNACK, description: "Americano", quantity: 1, unitPriceCents: 3500 }]);

  it("blocks a product without an approved link, naming the product and where to fix it", () => {
    const item = classifyNfceItem(water, new Map(), catalog);
    expect(item.classification).toBeNull();
    expect(item.blocks).toEqual([{ code: "PRODUCT_UNMAPPED", productId: WATER, productName: "Água sem gás", href: "/gestao/fiscal/produtos",
      message: "Falta vincular o produto Água sem gás (frigobar)." }]);
  });

  it("never matches by name: a homonym linked only in the bar does not classify the frigobar product", () => {
    const item = classifyNfceItem(water, new Map([link("pool_bar", WATER, 31)]), catalog);
    expect(item.classification).toBeNull();
    expect(item.blocks[0].code).toBe("PRODUCT_UNMAPPED");
  });

  it("classifies with the accountant's codes when the link is approved and the row is ready", () => {
    const item = classifyNfceItem(water, new Map([link("minibar", WATER, 7)]), catalog);
    expect(item.blocks).toEqual([]);
    expect(item.classification).toEqual({ catalogVersion: ACCOUNTANT_CATALOG_VERSION, catalogSourceRow: 7, catalogDescription: "Água sem gás",
      unit: "UN", ncm: "22011000", cest: "0300504", cfop: "5405", icmsOrigin: "0", csosn: "500", pisCst: "04", cofinsCst: "04" });
    // CEST vazio na planilha vira "sem CEST", não texto vazio
    expect(classifyNfceItem(snack, new Map([link("pool_bar", SNACK, 12)]), catalog).classification?.cest).toBeNull();
  });

  it("blocks a product linked to a row the accountant has not cleared", () => {
    const item = classifyNfceItem(snack, new Map([link("pool_bar", SNACK, 22)]), catalog);
    expect(item.classification).toBeNull();
    expect(item.blocks).toMatchObject([{ code: "PRODUCT_PENDING_REVIEW", productId: SNACK,
      message: "Aguardando classificação da contabilidade: Americano." }]);
  });

  it("blocks removed links, links to another origin's row and links to an old catalog version", () => {
    expect(classifyNfceItem(water, new Map([link("minibar", WATER, 7, { status: "removed" })]), catalog).blocks[0].code).toBe("PRODUCT_UNMAPPED");
    // linha 31 é do bar: não serve para um produto do frigobar
    expect(classifyNfceItem(water, new Map([link("minibar", WATER, 31)]), catalog).blocks[0].code).toBe("PRODUCT_CLASSIFICATION_INVALID");
    expect(classifyNfceItem(water, new Map([link("minibar", WATER, 7, { catalogVersion: "2025-01-01" })]), catalog).blocks[0])
      .toMatchObject({ code: "PRODUCT_CLASSIFICATION_INVALID", message: expect.stringContaining("desatualizado") });
  });

  it("blocks a zero-priced item even when it is linked", () => {
    const [free] = groupNfceLines([{ category: "minibar", productId: WATER, description: "Água sem gás", quantity: 1, unitPriceCents: 0 }]);
    const item = classifyNfceItem(free, new Map([link("minibar", WATER, 7)]), catalog);
    expect(item.blocks).toMatchObject([{ code: "PRODUCT_CLASSIFICATION_INVALID", message: expect.stringContaining("preço zero") }]);
  });
});

describe("cortesia (item de valor zero)", () => {
  it("fica fora da nota; os itens cobrados são renumerados e a soma não muda", () => {
    const grouped = groupNfceLines([
      { category: "pool_bar", productId: SNACK, description: "Drink de boas-vindas", quantity: 2, unitPriceCents: 0 },
      { category: "minibar", productId: WATER, description: "Água sem gás", quantity: 3, unitPriceCents: 500 },
      { category: "pool_bar", productId: SNACK, description: "Bolinho", quantity: 1, unitPriceCents: 6000 },
    ]);
    const { charged, courtesy } = splitCourtesyItems(grouped);
    expect(courtesy).toEqual([{ description: "Drink de boas-vindas", quantity: 2 }]);
    expect(charged.map(item => item.lineNumber)).toEqual([1, 2]);
    expect(charged.every(item => item.unitPriceCents > 0)).toBe(true);
    expect(charged.reduce((sum, item) => sum + item.totalCents, 0)).toBe(grouped.reduce((sum, item) => sum + item.totalCents, 0));
    // sem cortesia, nada muda
    expect(splitCourtesyItems(charged)).toEqual({ charged, courtesy: [] });
    // só cortesia: não sobra item para a nota
    expect(splitCourtesyItems(grouped.filter(item => item.unitPriceCents === 0)).charged).toEqual([]);
  });
});

describe("taxa de rolha (linha de serviço): nunca item da nota", () => {
  const grouped = groupNfceLines([
    { category: "pool_bar", productId: CORKAGE, description: "Taxa de rolha", quantity: 2, unitPriceCents: 2500 },
    { category: "pool_bar", productId: SNACK, description: "Bolinho", quantity: 1, unitPriceCents: 6000 },
    { category: "minibar", productId: WATER, description: "Água sem gás", quantity: 1, unitPriceCents: 500 },
  ]);
  const links = new Map([link("minibar", WATER, 7), link("pool_bar", SNACK, 12), link("pool_bar", CORKAGE, 38)]);

  it("separa a rolha das mercadorias, renumera as mercadorias e soma o valor do serviço", () => {
    const { goods, serviceCharges, serviceChargeCents } = splitServiceChargeItems(grouped, links, catalog);
    expect(goods.map(item => [item.lineNumber, item.description])).toEqual([[1, "Água sem gás"], [2, "Bolinho"]]);
    expect(serviceCharges).toEqual([{ description: "Taxa de rolha", quantity: 2, totalCents: 5000 }]);
    expect(serviceChargeCents).toBe(5000);
    // as mercadorias se classificam normalmente; a rolha, se chegasse à classificação, bloquearia (nunca vira item)
    expect(goods.map(item => classifyNfceItem(item, links, catalog).blocks)).toEqual([[], []]);
    const corkage = grouped.find(item => item.productId === CORKAGE)!;
    expect(classifyNfceItem(corkage, links, catalog)).toMatchObject({ classification: null, blocks: [{ code: "PRODUCT_CLASSIFICATION_INVALID" }] });
  });

  it("vínculo removido, de versão antiga ou linha ainda pendente: não é tratado como serviço", () => {
    const pendingCatalog = catalog.map(row => row.sourceRow === 38 ? { ...row, clarificationPending: true } : row);
    for (const [map, rows] of [
      [new Map([link("pool_bar", CORKAGE, 38, { status: "removed" })]), catalog],
      [new Map([link("pool_bar", CORKAGE, 38, { catalogVersion: "2025-01-01" })]), catalog],
      [new Map([link("pool_bar", CORKAGE, 38)]), pendingCatalog],
    ] as const) expect(splitServiceChargeItems(grouped, map, rows).serviceChargeCents).toBe(0);
  });

  it("reconhece a conta só com serviço (cortesia de valor zero não conta)", () => {
    expect(onlyServiceChargeLines([{ category: "pool_bar", productId: CORKAGE, totalCents: 2500 }, { category: "pool_bar", productId: SNACK, totalCents: 0 }], links, catalog)).toBe(true);
    expect(onlyServiceChargeLines([{ category: "pool_bar", productId: CORKAGE, totalCents: 2500 }, { category: "pool_bar", productId: SNACK, totalCents: 6000 }], links, catalog)).toBe(false);
    expect(onlyServiceChargeLines([], links, catalog)).toBe(false);
  });
});

describe("service fee, payment and fingerprint", () => {
  it("spreads the service fee over bar items only and always sums to the exact fee", () => {
    const items = [
      { category: "minibar" as const, totalCents: 1500 },
      { category: "pool_bar" as const, totalCents: 3333 },
      { category: "pool_bar" as const, totalCents: 3333 },
      { category: "pool_bar" as const, totalCents: 3334 },
    ];
    const shares = allocateServiceFee(items, 1000);
    expect(shares[0]).toBe(0);
    expect(shares.reduce((sum, value) => sum + value, 0)).toBe(1000);
    expect(shares).toEqual([0, 333, 333, 334]);
    expect(allocateServiceFee(items, 0)).toEqual([0, 0, 0, 0]);
    for (const fee of [1, 7, 999, 1001]) expect(allocateServiceFee(items, fee).reduce((sum, value) => sum + value, 0)).toBe(fee);
  });

  it("maps each payment method of the account to the note's payment code and refuses unknown ones", () => {
    expect(nfcePayment("dinheiro")).toMatchObject({ tPag: "01", label: "Dinheiro" });
    expect(nfcePayment("cartao_credito")).toMatchObject({ tPag: "03", tpIntegra: "2" });
    expect(nfcePayment("cartao_debito")).toMatchObject({ tPag: "04", tpIntegra: "2" });
    // PIX estático (QR fixo da pousada): código 20, sem o grupo do cartão.
    expect(nfcePayment("pix")).toMatchObject({ tPag: "20", label: "PIX" });
    expect(nfcePayment("pix").tpIntegra).toBeUndefined();
    expect(nfcePayment("boleto")).toMatchObject({ tPag: "15" });
    expect(nfcePayment("transferencia_bancaria")).toMatchObject({ tPag: "18" });
    expect(nfcePayment("cheque").tPag).toBeNull();
    expect(nfcePayment(null)).toMatchObject({ tPag: null, label: "Forma de pagamento não registrada" });
    expect(nfcePaymentInputs(nfcePayment("pix"), 2500)).toEqual([{ tPag: "20", amountCents: 2500 }]);
    expect(nfcePaymentInputs(nfcePayment("cartao_debito"), 2500)).toEqual([{ tPag: "04", amountCents: 2500, tpIntegra: "2" }]);
    expect(nfcePaymentInputs(nfcePayment("dinheiro"), 2500)).toEqual([{ tPag: "01", amountCents: 2500 }]);
    expect(() => nfcePaymentInputs(nfcePayment("cheque"), 2500)).toThrow("NFCE_PAYMENT_UNSUPPORTED");
  });

  it("builds sealed items and core inputs, with the fee share only in voutro mode", () => {
    const links = new Map([link("minibar", WATER, 7), link("pool_bar", SNACK, 12)]);
    const items = groupNfceLines([
      { category: "minibar", productId: WATER, description: "Água sem gás", quantity: 2, unitPriceCents: 500 },
      { category: "pool_bar", productId: SNACK, description: "Bolinho", quantity: 1, unitPriceCents: 6000 },
    ]).map(item => classifyNfceItem(item, links, catalog));
    const excluded = sealedNfceItems(items, "excluded", 600);
    expect(excluded.every(item => item.otherCents === undefined)).toBe(true);
    expect(excluded[1]).toMatchObject({ category: "pool_bar", productId: SNACK, quantity: 1, unitPriceCents: 6000, totalCents: 6000, unit: "PORC", ncm: "16042090", cest: null, cfop: "5101" });
    expect(excluded[1]).not.toHaveProperty("catalogDescription");
    const voutro = sealedNfceItems(items, "voutro", 600);
    expect(voutro.map(item => item.otherCents)).toEqual([undefined, 600]);
    expect(nfceItemInputs(voutro)[1]).toEqual({ code: nfceItemCode("pool_bar", SNACK), description: "Bolinho", ncm: "16042090", cest: null, cfop: "5101",
      unit: "PORC", quantity: 1, unitPriceCents: 6000, totalCents: 6000, icmsOrigin: "0", csosn: "102", pisCst: "49", cofinsCst: "49", otherCents: 600 });
    expect(() => sealedNfceItems([classifyNfceItem(items[0], new Map(), catalog)], "excluded", 0)).toThrow("NFCE_ITEM_UNCLASSIFIED");
  });

  it("changes the fingerprint whenever anything the person confirmed changes", () => {
    const links = new Map([link("minibar", WATER, 7)]);
    const build = (quantity: number, unitPriceCents: number, map = links) => groupNfceLines([{ category: "minibar", productId: WATER, description: "Água sem gás", quantity, unitPriceCents }])
      .map(item => classifyNfceItem(item, map, catalog));
    const base = { accountId: "DDDDDDDD-dddd-4ddd-8ddd-dddddddddddd", serviceFeeMode: "excluded" as const, serviceFeeCents: 0, amountCents: 1000, tPag: "17" };
    const hash = nfceItemsHash({ ...base, items: build(2, 500) });
    expect(hash).toMatch(/^[0-9a-f]{64}$/);
    expect(nfceItemsHash({ ...base, accountId: base.accountId.toLowerCase(), items: build(2, 500) })).toBe(hash);
    expect(nfceItemsHash({ ...base, items: build(3, 500) })).not.toBe(hash);
    expect(nfceItemsHash({ ...base, items: build(2, 501) })).not.toBe(hash);
    expect(nfceItemsHash({ ...base, tPag: "01", items: build(2, 500) })).not.toBe(hash);
    expect(nfceItemsHash({ ...base, serviceFeeMode: "voutro", items: build(2, 500) })).not.toBe(hash);
    // trocar o vínculo do produto muda a classificação e, com ela, o hash
    expect(nfceItemsHash({ ...base, items: build(2, 500, new Map()) })).not.toBe(hash);
  });

  it("formats money the Brazilian way for the messages", () => {
    expect(formatBrl(0)).toBe("R$ 0,00");
    expect(formatBrl(123456)).toBe("R$ 1.234,56");
    expect(formatBrl(100000000)).toBe("R$ 1.000.000,00");
  });
});

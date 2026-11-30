import { describe, expect, it } from "vitest";
import {
  couponFromPurchaseRow, filterPurchaseCoupons, findAccessKey, isValidAccessKey, mergePurchaseCoupons, purchaseCouponTotals,
  purchaseEntryPath, readPurchaseDocument, type PurchaseCouponSourceRow,
} from "./purchase-coupons";

// Chaves sintéticas (CNPJ 11.222.333/0001-81), com o dígito de conferência certo.
const COUPON_KEY = "23261111222333000181650010000045211123456784"; // modelo 65, série 1, número 4521
const OTHER_COUPON_KEY = "23261011222333000181650020000000771876543210"; // modelo 65, série 2, número 77
const INVOICE_KEY = "23261111222333000181550010000009001111122224"; // modelo 55 (nota de compra)
const FREIGHT_KEY = "23261111222333000181570010000000101333344449"; // modelo 57 (frete)
const QR_LINK = `http://nfce.sefaz.ce.gov.br/pages/ShowNFCe.html?p=${COUPON_KEY}|2|1|1|0A1B2C3D4E5F`;
const EXPENSE = "11111111-1111-4111-8111-111111111111";
const PURCHASE = "22222222-2222-4222-8222-222222222222";

const row = (extra: Partial<PurchaseCouponSourceRow> = {}): PurchaseCouponSourceRow => ({
  origin: "expense", id: EXPENSE, date: "2026-11-12", supplierName: "Mercado Sintético", supplierDocument: null,
  documentNumber: null, totalAmount: 184.9, link: null, notes: null, ...extra,
});

describe("chave de 44 números", () => {
  it("só vale com 44 dígitos, estado e mês plausíveis e dígito de conferência certo", () => {
    expect(isValidAccessKey(COUPON_KEY)).toBe(true);
    expect(isValidAccessKey(INVOICE_KEY)).toBe(true);
    expect(isValidAccessKey(`${COUPON_KEY.slice(0, 43)}5`)).toBe(false);
    expect(isValidAccessKey(COUPON_KEY.slice(0, 43))).toBe(false);
    expect(isValidAccessKey(`99${COUPON_KEY.slice(2)}`)).toBe(false);
    expect(isValidAccessKey("0".repeat(44))).toBe(false);
  });

  it("é achada no link do QR code, digitada inteira ou em blocos como vem impressa", () => {
    expect(findAccessKey(QR_LINK)).toBe(COUPON_KEY);
    expect(findAccessKey(`  ${COUPON_KEY}  `)).toBe(COUPON_KEY);
    expect(findAccessKey(`cupom ${COUPON_KEY.replace(/(\d{4})(?=\d)/g, "$1 ")} do mercado`)).toBe(COUPON_KEY);
    expect(findAccessKey(`https://www.sefaz.rs.gov.br/NFCE/NFCE-COM.aspx?chNFe=${OTHER_COUPON_KEY}&nVersao=100`)).toBe(OTHER_COUPON_KEY);
  });

  it("número comum, sequência maior que 44 ou texto qualquer não viram chave", () => {
    expect(findAccessKey("4521")).toBeNull();
    expect(findAccessKey(`9${COUPON_KEY}`)).toBeNull();
    expect(findAccessKey(`${COUPON_KEY}0`)).toBeNull();
    expect(findAccessKey("comprado no mercado da esquina, pago em dinheiro, sem cupom")).toBeNull();
    expect(findAccessKey(null)).toBeNull();
    expect(findAccessKey("1".repeat(5000))).toBeNull();
  });
});

describe("que documento foi gravado na compra", () => {
  it("o modelo vem da chave: 65 é cupom, 55 é nota de compra, o resto não é reconhecido", () => {
    expect(readPurchaseDocument([QR_LINK])).toEqual({
      kind: "nfce", accessKey: COUPON_KEY, number: "4521", series: "1", issuerDocument: "11222333000181", consultUrl: QR_LINK,
    });
    expect(readPurchaseDocument([null, INVOICE_KEY]).kind).toBe("nfe");
    expect(readPurchaseDocument([FREIGHT_KEY]).kind).toBe("other");
    expect(readPurchaseDocument(["4521", "pago no pix"])).toEqual({ kind: "other", accessKey: null, number: null, series: null, issuerDocument: null, consultUrl: null });
  });

  it("sem chave, só é cupom quando o link é de consulta de NFC-e num portal do governo", () => {
    expect(readPurchaseDocument(["https://nfce.sefaz.ce.gov.br/pages/consulta.html"])).toMatchObject({ kind: "nfce", accessKey: null, number: null });
    expect(readPurchaseDocument(["https://www.sefaz.rs.gov.br/NFE/consulta"]).kind).toBe("other");
    expect(readPurchaseDocument(["https://nfce.exemplo.com.br/cupom"])).toMatchObject({ kind: "other", consultUrl: null });
  });

  it("o endereço de consulta só é devolvido quando é de portal do governo", () => {
    expect(readPurchaseDocument([`https://loja.exemplo.com/nota?p=${COUPON_KEY}`])).toMatchObject({ kind: "nfce", consultUrl: null });
    expect(readPurchaseDocument([`javascript:alert(1)//nfce.sefaz.ce.gov.br ${COUPON_KEY}`]).consultUrl).toBeNull();
    expect(readPurchaseDocument([`https://usuario:senha@nfce.sefaz.ce.gov.br/x?p=${COUPON_KEY}`]).consultUrl).toBeNull();
    expect(readPurchaseDocument([`https://nfce.sefaz.ce.gov.br.exemplo.com/x?p=${COUPON_KEY}`]).consultUrl).toBeNull();
  });
});

describe("lançamento de compra vira cupom", () => {
  it("lançamento antigo com o link do QR code: fornecedor, número, valor e o caminho do lançamento", () => {
    expect(couponFromPurchaseRow(row({ link: QR_LINK, supplierDocument: "11.222.333/0001-81", documentNumber: "000004521" }))).toEqual({
      id: `expense:${EXPENSE}`, origin: "expense", recordId: EXPENSE, date: "2026-11-12", supplierName: "Mercado Sintético",
      supplierDocument: "11222333000181", number: "4521", series: "1", amountCents: 18490, accessKey: COUPON_KEY, consultUrl: QR_LINK,
      entryPath: `/historico/compras/${EXPENSE}/editar`,
    });
  });

  it("lançamento atual com a chave no número da nota ou nas observações; o CNPJ vem da chave", () => {
    const fromNumber = couponFromPurchaseRow(row({ origin: "purchase", id: PURCHASE, documentNumber: OTHER_COUPON_KEY, date: "2026-10-03", totalAmount: "52.00" }));
    expect(fromNumber).toMatchObject({ id: `purchase:${PURCHASE}`, number: "77", series: "2", amountCents: 5200, supplierDocument: "11222333000181",
      consultUrl: null, entryPath: "/contabil/compras/relatorio?mes=2026-10" });
    expect(couponFromPurchaseRow(row({ origin: "purchase", id: PURCHASE, notes: `cupom ${QR_LINK}` }))?.accessKey).toBe(COUPON_KEY);
  });

  it("nota de compra, número curto ou lançamento fora do formato não entram na lista de cupons", () => {
    expect(couponFromPurchaseRow(row({ link: INVOICE_KEY }))).toBeNull();
    expect(couponFromPurchaseRow(row({ documentNumber: "4521" }))).toBeNull();
    expect(couponFromPurchaseRow(row({ link: QR_LINK, id: "abc" }))).toBeNull();
    expect(couponFromPurchaseRow(row({ link: QR_LINK, date: "12/11/2026" }))).toBeNull();
  });

  it("sem chave vale o número digitado; valor ausente ou estranho fica vazio, nunca zero inventado", () => {
    const coupon = couponFromPurchaseRow(row({ link: "https://nfce.sefaz.ce.gov.br/pages/consulta.html", documentNumber: " 4521 ", totalAmount: null }));
    expect(coupon).toMatchObject({ number: "4521", series: null, accessKey: null, amountCents: null, supplierDocument: null });
    expect(couponFromPurchaseRow(row({ link: QR_LINK, totalAmount: "abc" }))?.amountCents).toBeNull();
    expect(couponFromPurchaseRow(row({ link: QR_LINK, totalAmount: -3 }))?.amountCents).toBeNull();
  });

  it("os caminhos são do sistema principal, fora da área de gestão", () => {
    expect(purchaseEntryPath("expense", EXPENSE, "2026-11-12")).toBe(`/historico/compras/${EXPENSE}/editar`);
    expect(purchaseEntryPath("purchase", PURCHASE, "2026-11-12")).toBe("/contabil/compras/relatorio?mes=2026-11");
  });
});

describe("lista de cupons", () => {
  const first = couponFromPurchaseRow(row({ link: QR_LINK }))!;
  const second = couponFromPurchaseRow(row({ origin: "purchase", id: PURCHASE, date: "2026-11-20", supplierName: "Padaria Aurora", documentNumber: OTHER_COUPON_KEY, totalAmount: 40 }))!;
  const repeated = couponFromPurchaseRow(row({ origin: "purchase", id: PURCHASE, date: "2026-11-12", notes: COUPON_KEY }))!;

  it("o mesmo cupom lançado nos dois cadastros aparece uma vez; a ordem é do mais recente para o mais antigo", () => {
    expect(mergePurchaseCoupons([first, repeated, second]).map(coupon => coupon.id)).toEqual([second.id, first.id]);
  });

  it("busca por fornecedor sem acento, por CNPJ, por número ou por chave", () => {
    const all = [first, second];
    expect(filterPurchaseCoupons(all, "sintetico").map(coupon => coupon.id)).toEqual([first.id]);
    expect(filterPurchaseCoupons(all, "PADARIA")).toEqual([second]);
    expect(filterPurchaseCoupons(all, "4521")).toEqual([first]);
    expect(filterPurchaseCoupons(all, "11.222.333")).toHaveLength(2);
    expect(filterPurchaseCoupons(all, "45")).toEqual([]);
    expect(filterPurchaseCoupons(all, "  ")).toHaveLength(2);
  });

  it("CPF nunca entra na busca: fornecedor pessoa física não é achado pelo CPF, e uma busca que é um CPF não acha nada", () => {
    // CPF sintético de exemplo, com os dígitos de conferência certos.
    const CPF = "52998224725";
    const person = couponFromPurchaseRow(row({ origin: "purchase", id: PURCHASE, supplierName: "Feirante Sintético", supplierDocument: "529.982.247-25", documentNumber: OTHER_COUPON_KEY, totalAmount: 30 }))!;
    expect(person.supplierDocument).toBe(CPF);
    for (const search of [CPF, "529.982.247-25", "52998224", "982247"]) expect(filterPurchaseCoupons([person], search), search).toEqual([]);
    // Pelo nome, continua achando.
    expect(filterPurchaseCoupons([person], "feirante")).toEqual([person]);
    // CNPJ do fornecedor continua valendo.
    expect(filterPurchaseCoupons([first], "11222333000181")).toEqual([first]);
  });

  it("totais somam os valores conhecidos", () => {
    expect(purchaseCouponTotals([first, second, { ...second, id: "x", amountCents: null }])).toEqual({ count: 3, amountCents: 22490 });
    expect(purchaseCouponTotals([])).toEqual({ count: 0, amountCents: 0 });
  });
});

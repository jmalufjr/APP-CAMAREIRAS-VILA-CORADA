import { DOMParser, type Element } from "@xmldom/xmldom";
import { describe, expect, it } from "vitest";
import { isValidNfceAccessKey } from "./access-key";
import { NFCE_PAYMENT_BY_METHOD, nfcePaymentForMethod, nfcePaymentInput, nfcePaymentLabel } from "./payments";
import { fiscalText, isValidCpf, lineTotalCents } from "./text";
import { HOMOLOGATION_ITEM_TEXT, HOMOLOGATION_RECIPIENT_TEXT, buildNfceXml, nfceEmitterProblems } from "./xml";
import { NFE, SYNTHETIC_CPF, URL_QR, buildInput, drinkItem, snackItem, syntheticEmitter, waterItem } from "./nfce.test-fixture";
import { SYNTHETIC_CNPJ } from "../certificate.test-fixture";

const parse = (xml: string) => new DOMParser({ onError: () => { throw new Error("XML"); } }).parseFromString(xml, "text/xml").documentElement!;
const kids = (parent: Element) => Array.from(parent.childNodes).filter(node => node.nodeType === 1).map(node => node as Element);
const names = (parent: Element) => kids(parent).map(node => node.localName);
const child = (parent: Element, name: string) => {
  const found = kids(parent).filter(node => node.localName === name);
  if (found.length !== 1) throw new Error(`esperava um <${name}>, achei ${found.length}`);
  return found[0];
};
const path = (parent: Element, route: string) => route.split("/").reduce((current, name) => child(current, name), parent);
const text = (parent: Element, route: string) => path(parent, route).textContent;

describe("XML da NFC-e (NF-e 4.00, modelo 65)", () => {
  it("segue a ordem exata das tags do leiaute, numa linha só e sem assinatura", () => {
    const { xml, accessKey } = buildNfceXml(buildInput());
    expect(xml).not.toMatch(/[\r\n\t]|>\s+</);
    expect(xml.startsWith(`<NFe xmlns="${NFE}"><infNFe versao="4.00" Id="NFe${accessKey}">`)).toBe(true);
    expect(xml).not.toContain("<?xml");
    expect(xml).not.toContain("Signature");
    expect(xml).not.toContain("infNFeSupl");
    expect(isValidNfceAccessKey(accessKey)).toBe(true);
    expect(accessKey).toBe(`2426111122233300018165001000000007148291735${accessKey[43]}`);

    const root = parse(xml);
    expect(root.namespaceURI).toBe(NFE);
    expect(names(root)).toEqual(["infNFe"]);
    const info = child(root, "infNFe");
    expect(names(info)).toEqual(["ide", "emit", "det", "det", "det", "total", "transp", "pag"]);
    expect(names(child(info, "ide"))).toEqual(["cUF", "cNF", "natOp", "mod", "serie", "nNF", "dhEmi", "tpNF", "idDest", "cMunFG", "tpImp", "tpEmis", "cDV", "tpAmb",
      "finNFe", "indFinal", "indPres", "procEmi", "verProc"]);
    expect(names(child(info, "emit"))).toEqual(["CNPJ", "xNome", "xFant", "enderEmit", "IE", "CRT"]);
    expect(names(path(info, "emit/enderEmit"))).toEqual(["xLgr", "nro", "xBairro", "cMun", "xMun", "UF", "CEP", "cPais", "xPais"]);
    const [water, drink, snack] = kids(info).filter(node => node.localName === "det");
    expect(names(water)).toEqual(["prod", "imposto"]);
    expect(names(child(water, "prod"))).toEqual(["cProd", "cEAN", "xProd", "NCM", "CEST", "CFOP", "uCom", "qCom", "vUnCom", "vProd", "cEANTrib", "uTrib", "qTrib", "vUnTrib", "indTot"]);
    // Sem CEST no catálogo, a tag não existe (nunca vazia).
    expect(names(child(snack, "prod"))).toEqual(["cProd", "cEAN", "xProd", "NCM", "CFOP", "uCom", "qCom", "vUnCom", "vProd", "cEANTrib", "uTrib", "qTrib", "vUnTrib", "indTot"]);
    expect(names(child(drink, "imposto"))).toEqual(["ICMS", "PIS", "COFINS"]);
    expect(names(path(info, "total/ICMSTot"))).toEqual(["vBC", "vICMS", "vICMSDeson", "vFCP", "vBCST", "vST", "vFCPST", "vFCPSTRet", "vProd", "vFrete", "vSeg", "vDesc",
      "vII", "vIPI", "vIPIDevol", "vPIS", "vCOFINS", "vOutro", "vNF"]);
    expect(names(child(info, "transp"))).toEqual(["modFrete"]);
    expect(names(path(info, "pag/detPag"))).toEqual(["tPag", "vPag", "card"]);
  });

  it("preenche a identificação como a nota autorizada em homologação", () => {
    const { xml, accessKey } = buildNfceXml(buildInput());
    const ide = path(parse(xml), "infNFe/ide");
    const expected: Record<string, string> = { cUF: "24", cNF: "48291735", natOp: "VENDA DE MERCADORIA", mod: "65", serie: "1", nNF: "7", dhEmi: "2026-11-29T12:00:00-03:00", tpNF: "1",
      idDest: "1", cMunFG: "2414209", tpImp: "4", tpEmis: "1", cDV: accessKey[43], tpAmb: "2", finNFe: "1", indFinal: "1", indPres: "1", procEmi: "0", verProc: "VilaCorada-Gestao-1" };
    for (const [name, value] of Object.entries(expected)) expect(text(ide, name), name).toBe(value);
    const emit = path(parse(xml), "infNFe/emit");
    expect(text(emit, "CNPJ")).toBe(SYNTHETIC_CNPJ);
    expect(text(emit, "enderEmit/cPais")).toBe("1058");
    expect(text(emit, "enderEmit/xPais")).toBe("BRASIL");
    expect(text(emit, "CRT")).toBe("1");
    expect(text(path(parse(xml), "infNFe"), "transp/modFrete")).toBe("9");
    // Série e número vão sem zeros no XML e com zeros na chave.
    const other = buildNfceXml(buildInput({ series: 12, number: 345, environment: "production", softwareVersion: "Teste 2" }));
    expect(other.accessKey.slice(22, 34)).toBe("012000000345");
    expect(text(path(parse(other.xml), "infNFe/ide"), "serie")).toBe("12");
    expect(text(path(parse(other.xml), "infNFe/ide"), "nNF")).toBe("345");
    expect(text(path(parse(other.xml), "infNFe/ide"), "tpAmb")).toBe("1");
    expect(text(path(parse(other.xml), "infNFe/ide"), "verProc")).toBe("Teste 2");
  });

  it("usa ICMSSN500 ou ICMSSN102 conforme o CSOSN e PISNT/COFINSNT ou PISOutr/COFINSOutr conforme o CST", () => {
    const info = path(parse(buildNfceXml(buildInput()).xml), "infNFe");
    const [water, drink] = kids(info).filter(node => node.localName === "det");
    expect(names(path(water, "imposto/ICMS"))).toEqual(["ICMSSN500"]);
    expect(names(path(water, "imposto/ICMS/ICMSSN500"))).toEqual(["orig", "CSOSN"]);
    expect(text(water, "imposto/ICMS/ICMSSN500/CSOSN")).toBe("500");
    expect(names(path(water, "imposto/PIS"))).toEqual(["PISNT"]);
    expect(text(water, "imposto/PIS/PISNT/CST")).toBe("04");
    expect(names(path(water, "imposto/COFINS"))).toEqual(["COFINSNT"]);
    expect(names(path(drink, "imposto/ICMS"))).toEqual(["ICMSSN102"]);
    expect(names(path(drink, "imposto/ICMS/ICMSSN102"))).toEqual(["orig", "CSOSN"]);
    expect(text(drink, "imposto/ICMS/ICMSSN102/CSOSN")).toBe("102");
    expect(names(path(drink, "imposto/PIS/PISOutr"))).toEqual(["CST", "vBC", "pPIS", "vPIS"]);
    expect(kids(path(drink, "imposto/PIS/PISOutr")).map(node => node.textContent)).toEqual(["49", "0.00", "0.00", "0.00"]);
    expect(names(path(drink, "imposto/COFINS/COFINSOutr"))).toEqual(["CST", "vBC", "pCOFINS", "vCOFINS"]);
    expect(kids(path(drink, "imposto/COFINS/COFINSOutr")).map(node => node.textContent)).toEqual(["49", "0.00", "0.00", "0.00"]);

    for (const cst of ["04", "05", "06", "07", "08", "09"]) {
      expect(buildNfceXml(buildInput({ items: [{ ...waterItem, pisCst: cst, cofinsCst: cst }], payments: [{ tPag: "01", amountCents: 1000 }] })).xml).toContain(`<PISNT><CST>${cst}</CST></PISNT>`);
    }
    for (const cst of ["49", "99"]) {
      const xml = buildNfceXml(buildInput({ items: [{ ...waterItem, pisCst: cst, cofinsCst: cst }], payments: [{ tPag: "01", amountCents: 1000 }] })).xml;
      expect(xml).toContain(`<PISOutr><CST>${cst}</CST><vBC>0.00</vBC><pPIS>0.00</pPIS><vPIS>0.00</vPIS></PISOutr>`);
      expect(xml).toContain(`<COFINSOutr><CST>${cst}</CST><vBC>0.00</vBC><pCOFINS>0.00</pCOFINS><vCOFINS>0.00</vCOFINS></COFINSOutr>`);
    }
    for (const csosn of ["103", "300", "400"]) {
      expect(buildNfceXml(buildInput({ items: [{ ...waterItem, csosn }], payments: [{ tPag: "01", amountCents: 1000 }] })).xml).toContain(`<ICMSSN102><orig>0</orig><CSOSN>${csosn}</CSOSN></ICMSSN102>`);
    }
  });

  it("arredonda vProd = round(qCom x vUnCom, 2) e fecha vNF como soma dos itens", () => {
    // 3 x 28,90 = 86,70 ; 1,5 x 3,33 = 4,995 -> 5,00 ; 0,333 x 10,01 = 3,33333 -> 3,33
    expect(lineTotalCents(3, 2890)).toBe(8670);
    expect(lineTotalCents(1.5, 333)).toBe(500);
    expect(lineTotalCents(0.333, 1001)).toBe(333);
    expect(lineTotalCents(0.1 + 0.2, 1000)).toBe(300);
    const items = [
      { ...waterItem, quantity: 1.5, unitPriceCents: 333, totalCents: 500 },
      { ...drinkItem, quantity: 0.333, unitPriceCents: 1001, totalCents: 333 },
      { ...snackItem, quantity: 7, unitPriceCents: 1999, totalCents: 13993 },
    ];
    const info = path(parse(buildNfceXml(buildInput({ items, payments: [{ tPag: "01", amountCents: 14826 }] })).xml), "infNFe");
    const details = kids(info).filter(node => node.localName === "det");
    expect(details.map(detail => [text(detail, "prod/qCom"), text(detail, "prod/vUnCom"), text(detail, "prod/vProd")])).toEqual([
      ["1.5000", "3.33", "5.00"], ["0.3330", "10.01", "3.33"], ["7.0000", "19.99", "139.93"]]);
    for (const detail of details) {
      expect(text(detail, "prod/qTrib")).toBe(text(detail, "prod/qCom"));
      expect(text(detail, "prod/vUnTrib")).toBe(text(detail, "prod/vUnCom"));
      expect(text(detail, "prod/uTrib")).toBe(text(detail, "prod/uCom"));
      expect(text(detail, "prod/cEAN")).toBe("SEM GTIN");
      expect(text(detail, "prod/indTot")).toBe("1");
      // Regra da SEFAZ: |vProd - qCom x vUnCom| <= 0,01
      expect(Math.abs(Number(text(detail, "prod/vProd")) - Number(text(detail, "prod/qCom")) * Number(text(detail, "prod/vUnCom")))).toBeLessThanOrEqual(0.01);
    }
    expect(details.map(detail => detail.getAttribute("nItem"))).toEqual(["1", "2", "3"]);
    const sum = details.reduce((total, detail) => total + Math.round(Number(text(detail, "prod/vProd")) * 100), 0);
    expect(sum).toBe(14826);
    expect(text(info, "total/ICMSTot/vProd")).toBe("148.26");
    expect(text(info, "total/ICMSTot/vOutro")).toBe("0.00");
    expect(text(info, "total/ICMSTot/vNF")).toBe("148.26");
    expect(text(info, "pag/detPag/vPag")).toBe("148.26");
    // Todo o resto do total é zero: Simples Nacional sem destaque de imposto.
    for (const name of ["vBC", "vICMS", "vICMSDeson", "vFCP", "vBCST", "vST", "vFCPST", "vFCPSTRet", "vFrete", "vSeg", "vDesc", "vII", "vIPI", "vIPIDevol", "vPIS", "vCOFINS"]) {
      expect(text(info, `total/ICMSTot/${name}`), name).toBe("0.00");
    }
  });

  it("recusa item cujo total não é o arredondamento de quantidade x unitário, e pagamento que não fecha com a nota", () => {
    expect(() => buildNfceXml(buildInput({ items: [{ ...waterItem, totalCents: 1001 }], payments: [{ tPag: "01", amountCents: 1001 }] }))).toThrow("NFCE_ITEM_TOTAL_INVALID");
    expect(() => buildNfceXml(buildInput({ items: [{ ...waterItem, quantity: 1.5, unitPriceCents: 333, totalCents: 499 }], payments: [{ tPag: "01", amountCents: 499 }] }))).toThrow("NFCE_ITEM_TOTAL_INVALID");
    expect(() => buildNfceXml(buildInput({ items: [{ ...waterItem, quantity: 0, totalCents: 0 }] }))).toThrow("NFCE_ITEM_QUANTITY_INVALID");
    expect(() => buildNfceXml(buildInput({ items: [{ ...waterItem, quantity: 1.00001 }] }))).toThrow("NFCE_ITEM_QUANTITY_INVALID");
    expect(() => buildNfceXml(buildInput({ items: [{ ...waterItem, unitPriceCents: 0, totalCents: 0 }], payments: [{ tPag: "01", amountCents: 1 }] }))).toThrow("NFCE_ITEM_TOTAL_INVALID");
    expect(() => buildNfceXml(buildInput({ payments: [{ tPag: "17", amountCents: 16169 }] }))).toThrow("NFCE_PAYMENT_TOTAL_INVALID");
    expect(() => buildNfceXml(buildInput({ payments: [{ tPag: "17", amountCents: 16171 }] }))).toThrow("NFCE_PAYMENT_TOTAL_INVALID");
    expect(() => buildNfceXml(buildInput({ items: [] }))).toThrow("NFCE_ITEMS_INVALID");
    expect(() => buildNfceXml(buildInput({ payments: [] }))).toThrow("NFCE_PAYMENTS_INVALID");
  });

  it("recusa classificação fiscal que o emissor não sabe representar", () => {
    const one = (item: Partial<typeof waterItem>) => () => buildNfceXml(buildInput({ items: [{ ...waterItem, ...item }], payments: [{ tPag: "01", amountCents: 1000 }] }));
    expect(one({ csosn: "101" })).toThrow("NFCE_ITEM_CSOSN_UNSUPPORTED");
    expect(one({ csosn: "900" })).toThrow("NFCE_ITEM_CSOSN_UNSUPPORTED");
    expect(one({ csosn: "" })).toThrow("NFCE_ITEM_CSOSN_UNSUPPORTED");
    expect(one({ pisCst: "01" })).toThrow("NFCE_ITEM_PIS_CST_UNSUPPORTED");
    expect(one({ cofinsCst: "01" })).toThrow("NFCE_ITEM_COFINS_CST_UNSUPPORTED");
    expect(one({ icmsOrigin: "9" })).toThrow("NFCE_ITEM_ICMS_ORIGIN_INVALID");
    expect(one({ ncm: "2201" })).toThrow("NFCE_ITEM_NCM_INVALID");
    expect(one({ cest: "123" })).toThrow("NFCE_ITEM_CEST_INVALID");
    // Substituição tributária (CSOSN 500) sem CEST é rejeitada pela SEFAZ.
    expect(one({ cest: null })).toThrow("NFCE_ITEM_CEST_REQUIRED");
    expect(one({ cfop: "6102" })).toThrow("NFCE_ITEM_CFOP_INVALID");
    expect(one({ code: "" })).toThrow("NFCE_ITEM_CODE_INVALID");
    expect(one({ code: "com espaco" })).toThrow("NFCE_ITEM_CODE_INVALID");
    expect(one({ description: "   " })).toThrow("NFCE_ITEM_DESCRIPTION_INVALID");
    expect(one({ unit: "" })).toThrow("NFCE_ITEM_UNIT_INVALID");
  });

  it("em homologação troca a descrição do item 1 pelo texto oficial; em produção mantém a descrição real", () => {
    const homologation = path(parse(buildNfceXml(buildInput()).xml), "infNFe");
    const descriptions = (info: Element) => kids(info).filter(node => node.localName === "det").map(detail => text(detail, "prod/xProd"));
    expect(HOMOLOGATION_ITEM_TEXT).toBe("NOTA FISCAL EMITIDA EM AMBIENTE DE HOMOLOGACAO - SEM VALOR FISCAL");
    expect(descriptions(homologation)).toEqual([HOMOLOGATION_ITEM_TEXT, "Caipirinha de limão", "Isca de peixe"]);
    const production = path(parse(buildNfceXml(buildInput({ environment: "production" })).xml), "infNFe");
    expect(descriptions(production)).toEqual(["Água mineral sem gás 500 ml", "Caipirinha de limão", "Isca de peixe"]);
    expect(text(production, "ide/tpAmb")).toBe("1");
  });

  it("identifica o consumidor só pelo CPF; em homologação o nome é o texto oficial", () => {
    const production = path(parse(buildNfceXml(buildInput({ environment: "production", consumerCpf: SYNTHETIC_CPF })).xml), "infNFe");
    expect(names(production).slice(0, 4)).toEqual(["ide", "emit", "dest", "det"]);
    expect(names(child(production, "dest"))).toEqual(["CPF", "indIEDest"]);
    expect(text(production, "dest/CPF")).toBe(SYNTHETIC_CPF);
    expect(text(production, "dest/indIEDest")).toBe("9");
    const homologation = path(parse(buildNfceXml(buildInput({ consumerCpf: "111.444.777-35" })).xml), "infNFe");
    expect(names(child(homologation, "dest"))).toEqual(["CPF", "xNome", "indIEDest"]);
    expect(text(homologation, "dest/CPF")).toBe(SYNTHETIC_CPF);
    expect(text(homologation, "dest/xNome")).toBe(HOMOLOGATION_RECIPIENT_TEXT);
    expect(HOMOLOGATION_RECIPIENT_TEXT).toBe("NF-E EMITIDA EM AMBIENTE DE HOMOLOGACAO - SEM VALOR FISCAL");
    for (const empty of [undefined, null, ""]) expect(buildNfceXml(buildInput({ consumerCpf: empty })).xml).not.toContain("<dest>");
    expect(() => buildNfceXml(buildInput({ consumerCpf: "11144477734" }))).toThrow("NFCE_CONSUMER_CPF_INVALID");
    expect(() => buildNfceXml(buildInput({ consumerCpf: "11111111111" }))).toThrow("NFCE_CONSUMER_CPF_INVALID");
    expect(isValidCpf(SYNTHETIC_CPF)).toBe(true);
  });

  it("no modo 'voutro' leva a taxa de serviço rateada em vOutro e soma no valor da nota", () => {
    const items = [waterItem, { ...drinkItem, otherCents: 867 }, { ...snackItem, otherCents: 650 }];
    const info = path(parse(buildNfceXml(buildInput({ items, payments: [{ tPag: "03", amountCents: 17687 }] })).xml), "infNFe");
    const [water, drink, snack] = kids(info).filter(node => node.localName === "det");
    expect(names(child(water, "prod"))).not.toContain("vOutro");
    expect(names(child(drink, "prod")).slice(-3)).toEqual(["vUnTrib", "vOutro", "indTot"]);
    expect(text(drink, "prod/vOutro")).toBe("8.67");
    expect(text(snack, "prod/vOutro")).toBe("6.50");
    expect(text(info, "total/ICMSTot/vProd")).toBe("161.70");
    expect(text(info, "total/ICMSTot/vOutro")).toBe("15.17");
    expect(text(info, "total/ICMSTot/vNF")).toBe("176.87");
    expect(text(info, "pag/detPag/vPag")).toBe("176.87");
    expect(() => buildNfceXml(buildInput({ items, payments: [{ tPag: "03", amountCents: 16170 }] }))).toThrow("NFCE_PAYMENT_TOTAL_INVALID");
    expect(() => buildNfceXml(buildInput({ items: [{ ...waterItem, otherCents: -1 }] }))).toThrow("NFCE_ITEM_OTHER_INVALID");
  });

  it("mapeia a forma de pagamento para tPag (PIX estático = 20) e põe o grupo card (tpIntegra=2) só em cartão", () => {
    expect(Object.fromEntries(Object.entries(NFCE_PAYMENT_BY_METHOD).map(([method, value]) => [method, value.tPag]))).toEqual({
      pix: "20", cartao_credito: "03", cartao_debito: "04", dinheiro: "01", boleto: "15", transferencia_bancaria: "18" });
    expect(Object.fromEntries(Object.entries(NFCE_PAYMENT_BY_METHOD).filter(([, value]) => value.tpIntegra).map(([method, value]) => [method, value.tpIntegra])))
      .toEqual({ cartao_credito: "2", cartao_debito: "2" });
    expect(nfcePaymentForMethod("cheque")).toBeNull();
    expect(nfcePaymentForMethod(null)).toBeNull();
    expect(nfcePaymentForMethod("toString")).toBeNull();
    expect(nfcePaymentInput("pix", 100)).toEqual({ tPag: "20", amountCents: 100 });
    expect(nfcePaymentInput("cartao_credito", 100)).toEqual({ tPag: "03", amountCents: 100, tpIntegra: "2" });
    expect(nfcePaymentInput("dinheiro", 100)).toEqual({ tPag: "01", amountCents: 100 });
    expect(nfcePaymentLabel("20")).toBe("PIX");
    expect(nfcePaymentLabel("17")).toBe("PIX");
    expect(nfcePaymentLabel("03")).toBe("Cartão de crédito");
    // PIX estático da pousada: sem credenciadora e sem maquininha, sai sem o grupo do cartão.
    expect(buildNfceXml(buildInput({ payments: [nfcePaymentInput("pix", 16170)!] })).xml).toContain("<detPag><tPag>20</tPag><vPag>161.70</vPag></detPag>");

    for (const method of Object.keys(NFCE_PAYMENT_BY_METHOD)) {
      const payment = nfcePaymentInput(method, 16170)!;
      const detPag = path(parse(buildNfceXml(buildInput({ payments: [payment] })).xml), "infNFe/pag/detPag");
      const card = ["cartao_credito", "cartao_debito"].includes(method);
      expect(names(detPag), method).toEqual(card ? ["tPag", "vPag", "card"] : ["tPag", "vPag"]);
      expect(text(detPag, "tPag")).toBe(payment.tPag);
      expect(text(detPag, "vPag")).toBe("161.70");
      if (card) {
        expect(names(child(detPag, "card"))).toEqual(["tpIntegra"]);
        expect(text(detPag, "card/tpIntegra")).toBe("2");
      }
    }
    // Sem tpIntegra informado, cartão (e o PIX dinâmico, 17) continuam saindo com o grupo (2 = não integrado).
    expect(buildNfceXml(buildInput({ payments: [{ tPag: "17", amountCents: 16170 }] })).xml).toContain("<detPag><tPag>17</tPag><vPag>161.70</vPag><card><tpIntegra>2</tpIntegra></card></detPag>");
    expect(buildNfceXml(buildInput({ payments: [{ tPag: "04", amountCents: 16170 }] })).xml).toContain("<detPag><tPag>04</tPag><vPag>161.70</vPag><card><tpIntegra>2</tpIntegra></card></detPag>");
    // Dois pagamentos que somam a nota.
    const split = path(parse(buildNfceXml(buildInput({ payments: [{ tPag: "01", amountCents: 6170 }, { tPag: "17", amountCents: 10000 }] })).xml), "infNFe/pag");
    expect(kids(split).map(node => node.localName)).toEqual(["detPag", "detPag"]);
    expect(() => buildNfceXml(buildInput({ payments: [{ tPag: "03", amountCents: 16170, tpIntegra: "1" }] }))).toThrow("NFCE_PAYMENT_INTEGRATION_UNSUPPORTED");
    expect(() => buildNfceXml(buildInput({ payments: [{ tPag: "99", amountCents: 16170 }] }))).toThrow("NFCE_PAYMENT_TYPE_UNSUPPORTED");
    expect(() => buildNfceXml(buildInput({ payments: [{ tPag: "90", amountCents: 16170 }] }))).toThrow("NFCE_PAYMENT_TYPE_UNSUPPORTED");
    expect(() => buildNfceXml(buildInput({ payments: [{ tPag: "01", amountCents: 0 }, { tPag: "17", amountCents: 16170 }] }))).toThrow("NFCE_PAYMENT_AMOUNT_INVALID");
  });

  it("aceita infAdic com a referência da reserva e recusa o que parece dado pessoal", () => {
    const info = path(parse(buildNfceXml(buildInput({ additionalInfo: "  Reserva AB12C \n suíte 04  " })).xml), "infNFe");
    expect(names(info).slice(-2)).toEqual(["pag", "infAdic"]);
    expect(names(child(info, "infAdic"))).toEqual(["infCpl"]);
    expect(text(info, "infAdic/infCpl")).toBe("Reserva AB12C suíte 04");
    for (const empty of [undefined, null, ""]) expect(buildNfceXml(buildInput({ additionalInfo: empty })).xml).not.toContain("infAdic");
    for (const personal of ["Contato pessoa@exemplo.test", "CPF 111.444.777-35", "Fone 84 99999 0000 1", "   "]) {
      expect(() => buildNfceXml(buildInput({ additionalInfo: personal })), personal).toThrow("NFCE_ADDITIONAL_INFO_INVALID");
    }
  });

  it("escapa caracteres especiais e mantém os textos dentro do que a NF-e aceita", () => {
    const emitter = { ...syntheticEmitter, xFant: "Bar & Petiscos <Sintético> \"Mar\"", xLgr: "Rua  das\tGaivotas – trecho ‘A’" };
    const xml = buildNfceXml(buildInput({ environment: "production", emitter, items: [{ ...waterItem, description: `Água "premium" & gelo 😀 ${"x".repeat(200)}` }], payments: [{ tPag: "01", amountCents: 1000 }] })).xml;
    expect(xml).toContain("<xFant>Bar &amp; Petiscos &lt;Sintético&gt; &quot;Mar&quot;</xFant>");
    expect(xml).toContain("<xLgr>Rua das Gaivotas - trecho &#39;A&#39;</xLgr>");
    const info = path(parse(xml), "infNFe");
    expect(text(info, "emit/xFant")).toBe("Bar & Petiscos <Sintético> \"Mar\"");
    const description = text(child(info, "det"), "prod/xProd")!;
    expect(description.startsWith("Água \"premium\" & gelo x")).toBe(true);
    expect(description).toHaveLength(120);
    expect(fiscalText("  Açaí com   granola\r\n", 60)).toBe("Açaí com granola");
    expect(fiscalText("Dvořák café 😀", 60)).toBe("Dvorák café");
    // Nada fora do Latin-1 chega ao XML.
    expect(/^[\x20-\x7e\xa1-\xff]*$/.test(xml)).toBe(true);
  });

  it("valida o cadastro do emitente com mensagens claras e só emite pelo RN", () => {
    expect(nfceEmitterProblems(syntheticEmitter)).toEqual([]);
    expect(nfceEmitterProblems({ ...syntheticEmitter, fone: "8430000000" })).toEqual([]);
    expect(nfceEmitterProblems(null)).toHaveLength(1);
    const problems = nfceEmitterProblems({ cnpj: "123", xNome: "", xFant: "x".repeat(61), xLgr: "Rua", nro: "1", xBairro: "Centro", cMun: "3550308", xMun: "Cidade", UF: "SP", CEP: "59178-000", IE: "isento", CRT: "3", fone: "abc" });
    expect(problems).toHaveLength(9);
    expect(problems.join(" ")).toContain("CNPJ da empresa");
    expect(problems.join(" ")).toContain("Rio Grande do Norte");
    expect(problems.join(" ")).toContain("CEP");
    expect(problems.join(" ")).toContain("Simples Nacional");
    for (const changed of [{ UF: "SP" }, { cMun: "3550308" }, { cnpj: "11222333000180" }, { CEP: "5917800" }, { IE: "" }, { CRT: "3" }, { xNome: "" }]) {
      expect(() => buildNfceXml(buildInput({ emitter: { ...syntheticEmitter, ...changed } })), JSON.stringify(changed)).toThrow("NFCE_EMITTER_INVALID");
    }
    expect(buildNfceXml(buildInput({ emitter: { ...syntheticEmitter, fone: "8430000000" } })).xml).toContain("<xPais>BRASIL</xPais><fone>8430000000</fone></enderEmit>");
  });

  it("recusa série, número, cNF, ambiente e endereços fora do aceito, antes de montar qualquer coisa", () => {
    expect(() => buildNfceXml(buildInput({ environment: "sandbox" as never }))).toThrow("NFCE_ENVIRONMENT_INVALID");
    expect(() => buildNfceXml(buildInput({ series: 890 }))).toThrow("NFCE_SERIES_INVALID");
    expect(() => buildNfceXml(buildInput({ series: -1 }))).toThrow("NFCE_SERIES_INVALID");
    expect(() => buildNfceXml(buildInput({ number: 0 }))).toThrow("NFCE_NUMBER_INVALID");
    expect(() => buildNfceXml(buildInput({ number: 1_000_000_000 }))).toThrow("NFCE_NUMBER_INVALID");
    expect(() => buildNfceXml(buildInput({ cNF: "00000007" }))).toThrow("NFCE_CNF_INVALID");
    expect(() => buildNfceXml(buildInput({ cNF: "11111111" }))).toThrow("NFCE_CNF_INVALID");
    expect(() => buildNfceXml(buildInput({ issuedAt: new Date("x") }))).toThrow();
    expect(() => buildNfceXml(buildInput({ urlChave: "" }))).toThrow("NFCE_URL_CHAVE_INVALID");
    expect(() => buildNfceXml(buildInput({ urlChave: "www.set.rn.gov.br/nfce/consulta?x=<1>" }))).toThrow("NFCE_URL_CHAVE_INVALID");
    expect(() => buildNfceXml(buildInput({ qr: { version: "3", urlQr: "nfce.sefaz.rn.gov.br" } }))).toThrow("NFCE_QR_URL_INVALID");
    expect(() => buildNfceXml(buildInput({ qr: { version: "2", urlQr: URL_QR, cscId: "0", csc: "x" } }))).toThrow("NFCE_QR_V2_CSC_ID_INVALID");
    // Sem cNF informado, sorteia um válido e diferente a cada chamada.
    const keys = new Set(Array.from({ length: 5 }, () => buildNfceXml(buildInput({ cNF: undefined })).accessKey));
    expect(keys.size).toBe(5);
    for (const key of keys) expect(isValidNfceAccessKey(key)).toBe(true);
  });
});

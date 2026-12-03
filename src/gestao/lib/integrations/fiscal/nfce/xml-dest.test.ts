import { createHash } from "node:crypto";
import { DOMParser, type Element } from "@xmldom/xmldom";
import { describe, expect, it } from "vitest";
import { OTHER_SYNTHETIC_CNPJ, SYNTHETIC_CNPJ } from "../certificate.test-fixture";
import { NFE, SYNTHETIC_CPF, buildInput, waterItem } from "./nfce.test-fixture";
import type { NfceBuildInput } from "./types";
import { HOMOLOGATION_RECIPIENT_TEXT, buildNfceXml } from "./xml";
import { GOLDEN_PRODUCTION_WITHOUT_RECIPIENT, GOLDEN_SHA256 } from "./xml-dest.test-fixture";

/**
 * Cliente identificado na nota de consumo (<dest> com CPF ou CNPJ e nome) e a garantia de que NADA disso muda uma
 * nota sem documento. Tudo sintético: os documentos são os exemplos dos manuais do dígito verificador.
 */
const parse = (xml: string) => new DOMParser({ onError: () => { throw new Error("XML"); } }).parseFromString(xml, "text/xml").documentElement!;
const kids = (parent: Element) => Array.from(parent.childNodes).filter(node => node.nodeType === 1).map(node => node as Element);
const names = (parent: Element) => kids(parent).map(node => node.localName);
const child = (parent: Element, name: string) => {
  const found = kids(parent).filter(node => node.localName === name);
  if (found.length !== 1) throw new Error(`esperava um <${name}>, achei ${found.length}`);
  return found[0];
};
const info = (overrides: Partial<NfceBuildInput>) => child(parse(buildNfceXml(buildInput(overrides)).xml), "infNFe");
const dest = (overrides: Partial<NfceBuildInput>) => child(info(overrides), "dest");
const pairs = (parent: Element) => kids(parent).map(node => [node.localName, node.textContent]);
const sha256 = (text: string) => createHash("sha256").update(text).digest("hex");
/** A entrada do XML de referência: um item só, pago em dinheiro. */
const regressionInput = (overrides: Partial<NfceBuildInput> = {}): NfceBuildInput =>
  buildInput({ environment: "production", items: [waterItem], payments: [{ tPag: "01", amountCents: 1000 }], ...overrides });
const production = { environment: "production" } as const;
const NAME = "Hóspede Sintético da Silva";
const COMPANY = "EMPRESA SINTETICA DE TESTES LTDA";

describe("<dest> com CPF", () => {
  it("só o CPF: <CPF> e <indIEDest>, nesta ordem, logo depois de <emit> e antes do primeiro <det>", () => {
    const root = info({ ...production, consumerDocument: SYNTHETIC_CPF });
    expect(names(root)).toEqual(["ide", "emit", "dest", "det", "det", "det", "total", "transp", "pag"]);
    expect(pairs(child(root, "dest"))).toEqual([["CPF", SYNTHETIC_CPF], ["indIEDest", "9"]]);
    expect(child(root, "dest").namespaceURI).toBe(NFE);
  });

  it("CPF com nome: <CPF>, <xNome>, <indIEDest>, nesta ordem (a do leiaute NF-e 4.00)", () => {
    const node = dest({ ...production, consumerDocument: "111.444.777-35", consumerName: NAME });
    expect(pairs(node)).toEqual([["CPF", SYNTHETIC_CPF], ["xNome", NAME], ["indIEDest", "9"]]);
    // no texto do XML, a ordem é a mesma (o que a SEFAZ confere é o texto)
    const xml = buildNfceXml(buildInput({ ...production, consumerDocument: SYNTHETIC_CPF, consumerName: NAME })).xml;
    expect(xml).toContain(`</emit><dest><CPF>${SYNTHETIC_CPF}</CPF><xNome>${NAME}</xNome><indIEDest>9</indIEDest></dest><det nItem="1">`);
    expect(xml).not.toContain("<CNPJ>" + SYNTHETIC_CPF);
  });

  it("o campo antigo (consumerCpf) e o novo (consumerDocument) montam exatamente o mesmo XML", () => {
    const old = buildNfceXml(buildInput({ ...production, consumerCpf: SYNTHETIC_CPF })).xml;
    expect(buildNfceXml(buildInput({ ...production, consumerDocument: SYNTHETIC_CPF })).xml).toBe(old);
    expect(buildNfceXml(buildInput({ ...production, consumerDocument: "111.444.777-35" })).xml).toBe(old);
    // os dois juntos, com o mesmo documento, também
    expect(buildNfceXml(buildInput({ ...production, consumerCpf: SYNTHETIC_CPF, consumerDocument: SYNTHETIC_CPF })).xml).toBe(old);
    // consumerCpf continua aceitando nome
    expect(pairs(dest({ ...production, consumerCpf: SYNTHETIC_CPF, consumerName: NAME }))).toEqual([["CPF", SYNTHETIC_CPF], ["xNome", NAME], ["indIEDest", "9"]]);
  });
});

describe("<dest> com CNPJ", () => {
  it("CNPJ: <CNPJ>, <xNome> e <indIEDest>=9 (a nota de consumo não aceita outro), sem <CPF> e sem inscrição estadual", () => {
    const root = info({ ...production, consumerDocument: OTHER_SYNTHETIC_CNPJ, consumerName: COMPANY });
    expect(names(root)).toEqual(["ide", "emit", "dest", "det", "det", "det", "total", "transp", "pag"]);
    expect(pairs(child(root, "dest"))).toEqual([["CNPJ", OTHER_SYNTHETIC_CNPJ], ["xNome", COMPANY], ["indIEDest", "9"]]);
    expect(kids(child(root, "dest")).map(node => node.localName)).not.toContain("IE");
  });

  it("CNPJ sem o nome da empresa: nada é montado (com CNPJ, xNome é obrigatório)", () => {
    for (const empty of [undefined, null, ""]) {
      expect(() => buildNfceXml(buildInput({ ...production, consumerDocument: OTHER_SYNTHETIC_CNPJ, consumerName: empty })), String(empty)).toThrow("NFCE_CONSUMER_NAME_REQUIRED");
    }
  });

  it("CNPJ com razão social: <CNPJ>, <xNome>, <indIEDest>, nesta ordem", () => {
    expect(pairs(dest({ ...production, consumerDocument: "11.444.777/0001-61", consumerName: COMPANY })))
      .toEqual([["CNPJ", OTHER_SYNTHETIC_CNPJ], ["xNome", COMPANY], ["indIEDest", "9"]]);
    const xml = buildNfceXml(buildInput({ ...production, consumerDocument: OTHER_SYNTHETIC_CNPJ, consumerName: COMPANY })).xml;
    expect(xml).toContain(`</emit><dest><CNPJ>${OTHER_SYNTHETIC_CNPJ}</CNPJ><xNome>${COMPANY}</xNome><indIEDest>9</indIEDest></dest><det nItem="1">`);
    // o CNPJ do cliente não se confunde com o do emitente, que continua no lugar dele
    expect(child(child(info({ ...production, consumerDocument: OTHER_SYNTHETIC_CNPJ, consumerName: COMPANY }), "emit"), "CNPJ").textContent).toBe(SYNTHETIC_CNPJ);
    expect(xml.match(/<CNPJ>/g)).toHaveLength(2);
    expect(xml).not.toContain("<CPF>");
  });

  it("o resto da nota é idêntico com CPF, com CNPJ ou sem cliente: só o bloco <dest> muda", () => {
    const without = buildNfceXml(buildInput(production));
    for (const overrides of [{ consumerDocument: SYNTHETIC_CPF }, { consumerDocument: SYNTHETIC_CPF, consumerName: NAME }, { consumerDocument: OTHER_SYNTHETIC_CNPJ, consumerName: COMPANY }]) {
      const built = buildNfceXml(buildInput({ ...production, ...overrides }));
      expect(built.accessKey).toBe(without.accessKey);
      expect(built.xml.replace(/<dest>.*<\/dest>/, "")).toBe(without.xml);
    }
  });
});

describe("nome do cliente", () => {
  it("em homologação o nome é sempre o texto oficial do ambiente de teste, com CPF ou com CNPJ", () => {
    expect(pairs(dest({ consumerDocument: SYNTHETIC_CPF, consumerName: NAME }))).toEqual([["CPF", SYNTHETIC_CPF], ["xNome", HOMOLOGATION_RECIPIENT_TEXT], ["indIEDest", "9"]]);
    expect(pairs(dest({ consumerDocument: OTHER_SYNTHETIC_CNPJ, consumerName: COMPANY }))).toEqual([["CNPJ", OTHER_SYNTHETIC_CNPJ], ["xNome", HOMOLOGATION_RECIPIENT_TEXT], ["indIEDest", "9"]]);
    expect(pairs(dest({ consumerDocument: OTHER_SYNTHETIC_CNPJ }))).toEqual([["CNPJ", OTHER_SYNTHETIC_CNPJ], ["xNome", HOMOLOGATION_RECIPIENT_TEXT], ["indIEDest", "9"]]);
    expect(buildNfceXml(buildInput({ consumerDocument: SYNTHETIC_CPF, consumerName: NAME })).xml).not.toContain(NAME);
  });

  it("sai limpo para a nota: sem espaço sobrando, sem quebra de linha e com os sinais do XML escapados", () => {
    expect(child(dest({ ...production, consumerDocument: SYNTHETIC_CPF, consumerName: "  Hóspede \n Sintético\t& Filhos <b>  " }), "xNome").textContent).toBe("Hóspede Sintético & Filhos <b>");
    const xml = buildNfceXml(buildInput({ ...production, consumerDocument: SYNTHETIC_CPF, consumerName: "Silva & Souza <Ltda>" })).xml;
    expect(xml).toContain("<xNome>Silva &amp; Souza &lt;Ltda&gt;</xNome>");
    // 60 letras cabem; 2 é o mínimo
    expect(child(dest({ ...production, consumerDocument: SYNTHETIC_CPF, consumerName: "A".repeat(60) }), "xNome").textContent).toBe("A".repeat(60));
    expect(child(dest({ ...production, consumerDocument: SYNTHETIC_CPF, consumerName: "Jo" }), "xNome").textContent).toBe("Jo");
    // nome vazio é o mesmo que não informar
    for (const empty of [undefined, null, ""]) expect(pairs(dest({ ...production, consumerDocument: SYNTHETIC_CPF, consumerName: empty }))).toEqual([["CPF", SYNTHETIC_CPF], ["indIEDest", "9"]]);
  });

  it("nome que não cabe no leiaute é recusado, nunca cortado em silêncio; nome sem documento não existe", () => {
    const withCpf = (consumerName: unknown) => () => buildNfceXml(buildInput({ ...production, consumerDocument: SYNTHETIC_CPF, consumerName: consumerName as string }));
    for (const name of ["A".repeat(61), "J", "   ", "\n", "日本", 7, { nome: "x" }]) expect(withCpf(name), String(name)).toThrow("NFCE_CONSUMER_NAME_INVALID");
    expect(() => buildNfceXml(buildInput({ ...production, consumerName: NAME }))).toThrow("NFCE_CONSUMER_NAME_INVALID");
    expect(() => buildNfceXml(buildInput({ consumerName: NAME }))).toThrow("NFCE_CONSUMER_NAME_INVALID");
  });
});

describe("documento que não serve nunca vira nota", () => {
  it("recusa dígito verificador errado, sequência repetida, tamanho errado e texto", () => {
    for (const value of ["11144477734", "11111111111", "11444777000160", "00000000000000", "1114447773", "114447770001611", "abc", "   "]) {
      expect(() => buildNfceXml(buildInput({ ...production, consumerDocument: value })), value).toThrow("NFCE_CONSUMER_DOCUMENT_INVALID");
    }
    // o campo antigo continua só de CPF, com o erro de sempre
    expect(() => buildNfceXml(buildInput({ ...production, consumerCpf: OTHER_SYNTHETIC_CNPJ }))).toThrow("NFCE_CONSUMER_CPF_INVALID");
    expect(() => buildNfceXml(buildInput({ ...production, consumerCpf: "11144477734" }))).toThrow("NFCE_CONSUMER_CPF_INVALID");
  });

  it("dois documentos diferentes para o mesmo cliente: nada é montado", () => {
    expect(() => buildNfceXml(buildInput({ ...production, consumerCpf: SYNTHETIC_CPF, consumerDocument: "52998224725" }))).toThrow("NFCE_CONSUMER_DOCUMENT_INVALID");
    expect(() => buildNfceXml(buildInput({ ...production, consumerCpf: SYNTHETIC_CPF, consumerDocument: OTHER_SYNTHETIC_CNPJ }))).toThrow("NFCE_CONSUMER_DOCUMENT_INVALID");
  });
});

describe("regressão: a nota SEM documento continua idêntica à de antes", () => {
  it("o XML sem <dest> é, letra por letra, o que o sistema montava antes desta mudança", () => {
    const xml = buildNfceXml(regressionInput()).xml;
    expect(xml).toBe(GOLDEN_PRODUCTION_WITHOUT_RECIPIENT);
    expect(xml).not.toContain("<dest>");
    expect(xml).toContain("</emit><det nItem=\"1\">");
    // os campos novos ausentes, nulos ou vazios não mudam uma vírgula
    for (const overrides of [{ consumerDocument: undefined }, { consumerDocument: null }, { consumerDocument: "" }, { consumerName: null }, { consumerName: "" },
      { consumerCpf: null, consumerDocument: null, consumerName: null }, { consumerCpf: "", consumerDocument: "", consumerName: "" }] satisfies Partial<NfceBuildInput>[]) {
      expect(buildNfceXml(regressionInput(overrides)).xml, JSON.stringify(overrides)).toBe(GOLDEN_PRODUCTION_WITHOUT_RECIPIENT);
    }
  });

  it("em homologação o XML sem <dest> também é o de antes (só mudam o ambiente e o texto oficial do primeiro item)", () => {
    const expected = GOLDEN_PRODUCTION_WITHOUT_RECIPIENT.replace("<tpAmb>1</tpAmb>", "<tpAmb>2</tpAmb>")
      .replace("<xProd>Água mineral sem gás 500 ml</xProd>", "<xProd>NOTA FISCAL EMITIDA EM AMBIENTE DE HOMOLOGACAO - SEM VALOR FISCAL</xProd>");
    expect(expected).not.toBe(GOLDEN_PRODUCTION_WITHOUT_RECIPIENT);
    expect(buildNfceXml(regressionInput({ environment: "homologation" })).xml).toBe(expected);
  });

  it("a nota completa (três itens, PIX) sem documento tem a mesma impressão digital de antes, em produção e em teste", () => {
    expect(sha256(buildNfceXml(buildInput(production)).xml)).toBe(GOLDEN_SHA256.productionWithoutRecipient);
    expect(sha256(buildNfceXml(buildInput()).xml)).toBe(GOLDEN_SHA256.homologationWithoutRecipient);
    expect(sha256(buildNfceXml(buildInput({ ...production, additionalInfo: "Reserva AB12C - suíte 04" })).xml)).toBe(GOLDEN_SHA256.productionWithoutRecipientWithInfo);
    expect(sha256(buildNfceXml(buildInput({ ...production, consumerDocument: null, consumerName: null })).xml)).toBe(GOLDEN_SHA256.productionWithoutRecipient);
  });

  it("a nota só com CPF (o que já existia) também não mudou: mesmo XML de antes, pelo campo antigo e pelo novo", () => {
    const expected = GOLDEN_PRODUCTION_WITHOUT_RECIPIENT.replace("</emit><det", `</emit><dest><CPF>${SYNTHETIC_CPF}</CPF><indIEDest>9</indIEDest></dest><det`);
    expect(buildNfceXml(regressionInput({ consumerCpf: SYNTHETIC_CPF })).xml).toBe(expected);
    expect(buildNfceXml(regressionInput({ consumerDocument: SYNTHETIC_CPF })).xml).toBe(expected);
    expect(sha256(buildNfceXml(buildInput({ ...production, consumerCpf: SYNTHETIC_CPF })).xml)).toBe(GOLDEN_SHA256.productionCpfOnly);
    expect(sha256(buildNfceXml(buildInput({ consumerCpf: SYNTHETIC_CPF })).xml)).toBe(GOLDEN_SHA256.homologationCpfOnly);
    expect(sha256(buildNfceXml(buildInput({ consumerDocument: SYNTHETIC_CPF })).xml)).toBe(GOLDEN_SHA256.homologationCpfOnly);
  });

  it("o XML de referência é mesmo uma nota sem cliente (confere a estrutura, para a referência não mentir)", () => {
    const root = child(parse(GOLDEN_PRODUCTION_WITHOUT_RECIPIENT), "infNFe");
    expect(names(root)).toEqual(["ide", "emit", "det", "total", "transp", "pag"]);
    expect(sha256(GOLDEN_PRODUCTION_WITHOUT_RECIPIENT)).toBe("aad07666124797315a733864eb445c54656fc47bed66d005c2eb294c5197c6f4");
  });
});

describe("<dest> com e-mail (03/12/2026)", () => {
  it("o e-mail é o último filho de <dest>, depois de <indIEDest>; sem documento não existe", () => {
    expect(pairs(dest({ ...production, consumerDocument: SYNTHETIC_CPF, consumerName: NAME, consumerEmail: "h@exemplo.test" })))
      .toEqual([["CPF", SYNTHETIC_CPF], ["xNome", NAME], ["indIEDest", "9"], ["email", "h@exemplo.test"]]);
    expect(() => buildNfceXml(buildInput({ ...production, consumerEmail: "h@exemplo.test" }))).toThrow("NFCE_CONSUMER_EMAIL_INVALID");
    expect(() => buildNfceXml(buildInput({ ...production, consumerDocument: SYNTHETIC_CPF, consumerEmail: "sem-arroba" }))).toThrow("NFCE_CONSUMER_EMAIL_INVALID");
  });
});

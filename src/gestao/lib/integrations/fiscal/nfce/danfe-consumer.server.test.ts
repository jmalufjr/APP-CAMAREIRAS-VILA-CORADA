import { PDFArray, PDFDocument, PDFRawStream, decodePDFRawStream } from "pdf-lib";
import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import { OTHER_SYNTHETIC_CNPJ } from "../certificate.test-fixture";
import { parseDanfeNfce } from "./danfe-data";
import { renderDanfeNfcePdf } from "./danfe.server";
import { NFE, SYNTHETIC_CPF, buildInput, protNFe, syntheticNfceCertificate } from "./nfce.test-fixture";
import { buildNfeProc } from "./responses";
import { buildSignedNfce } from "./service.server";
import { signatureDigestValue, verifyNfceSignature } from "./signature.server";
import type { NfceBuildInput } from "./types";
import { HOMOLOGATION_RECIPIENT_TEXT } from "./xml";

/**
 * Cliente (CPF ou CNPJ e nome) na nota de consumo, de ponta a ponta pelo núcleo de verdade: montar, assinar, juntar o
 * protocolo, ler de volta e desenhar o DANFE. Tudo sintético.
 */
const certificate = syntheticNfceCertificate();
const NAME = "Hóspede Sintético da Silva";
const COMPANY = "EMPRESA SINTETICA DE TESTES LTDA";

function authorizedProc(overrides: Partial<NfceBuildInput> = {}) {
  const input = buildInput(overrides);
  const { signedXml, accessKey } = buildSignedNfce(input, certificate);
  const prot = protNFe({ accessKey, tpAmb: input.environment === "production" ? "1" : "2", digVal: signatureDigestValue(signedXml) }).replace("<protNFe ", `<protNFe xmlns="${NFE}" `);
  return { signedXml, accessKey, nfeProc: buildNfeProc(signedXml, prot) };
}
async function pdfLines(bytes: Uint8Array): Promise<string[]> {
  const pdf = await PDFDocument.load(bytes);
  const contents = pdf.getPage(0).node.Contents();
  const streams = contents instanceof PDFArray ? contents.asArray().map(reference => pdf.context.lookup(reference)) : [contents];
  const source = streams.map(stream => Buffer.from(decodePDFRawStream(stream as PDFRawStream).decode()).toString("latin1")).join("\n");
  return Array.from(source.matchAll(/<([0-9A-Fa-f]+)> Tj/g)).map(match => Buffer.from(match[1], "hex").toString("latin1"));
}
const production = { environment: "production" } as const;

describe("dados do DANFE: quem é o cliente da nota", () => {
  it("nota com CNPJ e razão social: o CNPJ e o nome vêm do XML assinado; não há CPF", () => {
    const { nfeProc, signedXml } = authorizedProc({ ...production, consumerDocument: OTHER_SYNTHETIC_CNPJ, consumerName: COMPANY });
    // o <dest> faz parte do que foi assinado
    expect(signedXml).toContain(`<dest><CNPJ>${OTHER_SYNTHETIC_CNPJ}</CNPJ><xNome>${COMPANY}</xNome><indIEDest>9</indIEDest></dest>`);
    expect(verifyNfceSignature(signedXml)).toBe(true);
    expect(parseDanfeNfce(nfeProc)).toMatchObject({ consumerCpf: null, consumerCnpj: OTHER_SYNTHETIC_CNPJ, consumerName: COMPANY, protocol: "324260000000123" });
  });

  it("nota com CPF e nome, e nota só com CPF", () => {
    expect(parseDanfeNfce(authorizedProc({ ...production, consumerDocument: SYNTHETIC_CPF, consumerName: NAME }).nfeProc))
      .toMatchObject({ consumerCpf: SYNTHETIC_CPF, consumerCnpj: null, consumerName: NAME });
    expect(parseDanfeNfce(authorizedProc({ ...production, consumerCpf: SYNTHETIC_CPF }).nfeProc)).toMatchObject({ consumerCpf: SYNTHETIC_CPF, consumerCnpj: null, consumerName: null });
  });

  it("nota sem cliente: nada de documento nem de nome", () => {
    expect(parseDanfeNfce(authorizedProc(production).nfeProc)).toMatchObject({ consumerCpf: null, consumerCnpj: null, consumerName: null });
  });

  it("em nota de teste o texto oficial do ambiente não é tratado como nome de ninguém", () => {
    const { nfeProc } = authorizedProc({ consumerDocument: OTHER_SYNTHETIC_CNPJ, consumerName: COMPANY });
    expect(nfeProc).toContain(`<xNome>${HOMOLOGATION_RECIPIENT_TEXT}</xNome>`);
    expect(parseDanfeNfce(nfeProc)).toMatchObject({ environment: "homologation", consumerCnpj: OTHER_SYNTHETIC_CNPJ, consumerName: null });
  });
});

describe("PDF do DANFE: bloco do consumidor", () => {
  it("empresa: 'CONSUMIDOR - CNPJ' com a máscara e a razão social logo abaixo", async () => {
    const lines = await pdfLines(await renderDanfeNfcePdf(authorizedProc({ ...production, consumerDocument: OTHER_SYNTHETIC_CNPJ, consumerName: COMPANY }).nfeProc));
    const at = lines.indexOf("CONSUMIDOR - CNPJ 11.444.777/0001-61");
    expect(at).toBeGreaterThan(-1);
    expect(lines[at + 1]).toBe(COMPANY);
    expect(lines.join("\n")).not.toMatch(/CONSUMIDOR - CPF|CONSUMIDOR NÃO IDENTIFICADO/);
    // o CNPJ do emitente continua no cabeçalho, sem se misturar com o do cliente
    expect(lines).toContain("CNPJ 11.222.333/0001-81 · IE 200000001");
  });

  it("pessoa: 'CONSUMIDOR - CPF' com a máscara e o nome logo abaixo; sem nome, só o documento", async () => {
    const named = await pdfLines(await renderDanfeNfcePdf(authorizedProc({ ...production, consumerDocument: SYNTHETIC_CPF, consumerName: NAME }).nfeProc));
    const at = named.indexOf("CONSUMIDOR - CPF 111.444.777-35");
    expect(at).toBeGreaterThan(-1);
    expect(named[at + 1]).toBe(NAME);
    const onlyCpf = await pdfLines(await renderDanfeNfcePdf(authorizedProc({ ...production, consumerCpf: SYNTHETIC_CPF }).nfeProc));
    const cpfAt = onlyCpf.indexOf("CONSUMIDOR - CPF 111.444.777-35");
    expect(cpfAt).toBeGreaterThan(-1);
    // logo depois vem a identificação da nota, não um nome
    expect(onlyCpf[cpfAt + 1]).toBe("NFC-e nº 000000007 · Série 001");
    // com CNPJ o nome da empresa é obrigatório: ele vem logo abaixo do documento
    const company = await pdfLines(await renderDanfeNfcePdf(authorizedProc({ ...production, consumerDocument: OTHER_SYNTHETIC_CNPJ, consumerName: COMPANY }).nfeProc));
    expect(company[company.indexOf("CONSUMIDOR - CNPJ 11.444.777/0001-61") + 1]).toBe(COMPANY);
  });

  it("nota sem cliente continua com o bloco de sempre, e o PDF com e sem o cliente só difere nesse bloco", async () => {
    const without = await pdfLines(await renderDanfeNfcePdf(authorizedProc(production).nfeProc));
    expect(without).toContain("CONSUMIDOR NÃO IDENTIFICADO");
    expect(without[without.indexOf("CONSUMIDOR NÃO IDENTIFICADO") + 1]).toBe("NFC-e nº 000000007 · Série 001");
    const withCompany = await pdfLines(await renderDanfeNfcePdf(authorizedProc({ ...production, consumerDocument: OTHER_SYNTHETIC_CNPJ, consumerName: COMPANY }).nfeProc));
    expect(withCompany.filter(line => line !== "CONSUMIDOR - CNPJ 11.444.777/0001-61" && line !== COMPANY))
      .toEqual(without.filter(line => line !== "CONSUMIDOR NÃO IDENTIFICADO"));
  });

  it("em nota de teste o DANFE mostra o documento, sem imprimir o texto oficial como se fosse nome", async () => {
    const lines = await pdfLines(await renderDanfeNfcePdf(authorizedProc({ consumerDocument: SYNTHETIC_CPF, consumerName: NAME }).nfeProc));
    expect(lines).toContain("CONSUMIDOR - CPF 111.444.777-35");
    expect(lines.join("\n")).not.toContain("NF-E EMITIDA EM AMBIENTE");
    expect(lines).not.toContain(NAME);
  });

  it("dados já extraídos sem os campos novos (formato antigo) continuam desenhando", async () => {
    const data = parseDanfeNfce(authorizedProc({ ...production, consumerCpf: SYNTHETIC_CPF }).nfeProc);
    const legacy = { ...data };
    delete legacy.consumerCnpj; delete legacy.consumerName;
    expect(await pdfLines(await renderDanfeNfcePdf(legacy))).toContain("CONSUMIDOR - CPF 111.444.777-35");
    // nome sem documento nunca é impresso
    const orphan = await pdfLines(await renderDanfeNfcePdf({ ...data, consumerCpf: null, consumerCnpj: null, consumerName: NAME }));
    expect(orphan).toContain("CONSUMIDOR NÃO IDENTIFICADO");
    expect(orphan).not.toContain(NAME);
  });
});

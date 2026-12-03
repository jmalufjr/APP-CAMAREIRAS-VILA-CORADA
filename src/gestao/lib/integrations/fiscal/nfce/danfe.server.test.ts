import { PDFArray, PDFDocument, PDFRawStream, decodePDFRawStream } from "pdf-lib";
import QRCode from "qrcode";
import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import { formatAccessKey } from "./access-key";
import { parseDanfeNfce } from "./danfe-data";
import { renderDanfeNfcePdf } from "./danfe.server";
import { buildNfeProc } from "./responses";
import { buildSignedNfce } from "./service.server";
import { signatureDigestValue } from "./signature.server";
import { HOMOLOGATION_ITEM_TEXT } from "./xml";
import { NFE, SYNTHETIC_CPF, URL_CHAVE, URL_QR, buildInput, drinkItem, protNFe, snackItem, syntheticEmitter, syntheticNfceCertificate, waterItem } from "./nfce.test-fixture";
import type { NfceBuildInput } from "./types";

const certificate = syntheticNfceCertificate();
const MM = 72 / 25.4;

function authorizedProc(overrides: Partial<NfceBuildInput> = {}) {
  const input = buildInput(overrides);
  const { signedXml, accessKey, qrCodeUrl } = buildSignedNfce(input, certificate);
  const prot = protNFe({ accessKey, tpAmb: input.environment === "production" ? "1" : "2", digVal: signatureDigestValue(signedXml) }).replace("<protNFe ", `<protNFe xmlns="${NFE}" `);
  return { signedXml, accessKey, qrCodeUrl, nfeProc: buildNfeProc(signedXml, prot) };
}

/** Texto desenhado na página: as fontes padrão do pdf-lib gravam cada linha como <hexadecimal> Tj, em Latin-1. */
async function pdfSource(bytes: Uint8Array): Promise<string> {
  const pdf = await PDFDocument.load(bytes);
  const contents = pdf.getPage(0).node.Contents();
  const streams = contents instanceof PDFArray ? contents.asArray().map(reference => pdf.context.lookup(reference)) : [contents];
  return streams.map(stream => Buffer.from(decodePDFRawStream(stream as PDFRawStream).decode()).toString("latin1")).join("\n");
}
async function pdfLines(bytes: Uint8Array): Promise<string[]> {
  return Array.from((await pdfSource(bytes)).matchAll(/<([0-9A-Fa-f]+)> Tj/g)).map(match => Buffer.from(match[1], "hex").toString("latin1"));
}

describe("dados do DANFE NFC-e", () => {
  it("vêm só do nfeProc guardado", () => {
    const items = [waterItem, { ...drinkItem, otherCents: 867 }, { ...snackItem, otherCents: 650 }];
    const { nfeProc, accessKey, qrCodeUrl } = authorizedProc({ environment: "production", items, payments: [{ tPag: "03", amountCents: 17687 }], consumerCpf: SYNTHETIC_CPF, additionalInfo: "Reserva AB12C - suíte 04" });
    const data = parseDanfeNfce(nfeProc);
    expect(data).toMatchObject({
      environment: "production", series: 1, number: 7, accessKey, issuedAt: "2026-11-29T12:00:00-03:00", productsCents: 16170, otherCents: 1517, discountCents: 0, totalCents: 17687,
      changeCents: 0, consumerCpf: SYNTHETIC_CPF, protocol: "324260000000123", authorizedAt: "2026-11-29T12:00:04-03:00", qrCodeUrl, urlChave: URL_CHAVE, cancelled: false,
      additionalInfo: "Reserva AB12C - suíte 04",
    });
    expect(data.emitter).toEqual(syntheticEmitter);
    expect(data.items).toEqual([
      { lineNumber: 1, code: "MB-AGUA", description: "Água mineral sem gás 500 ml", quantity: 2, unit: "UN", unitPriceCents: 500, totalCents: 1000 },
      { lineNumber: 2, code: "PB-CAIPIRINHA", description: "Caipirinha de limão", quantity: 3, unit: "COPO", unitPriceCents: 2890, totalCents: 8670 },
      { lineNumber: 3, code: "PB-ISCA", description: "Isca de peixe", quantity: 1, unit: "PORC", unitPriceCents: 6500, totalCents: 6500 },
    ]);
    expect(data.payments).toEqual([{ tPag: "03", label: "Cartão de crédito", amountCents: 17687 }]);
    expect(parseDanfeNfce(nfeProc, { cancelled: true }).cancelled).toBe(true);
  });

  it("sem protocolo de autorização desta chave, não há protocolo no DANFE", () => {
    const { signedXml, nfeProc, accessKey } = authorizedProc();
    expect(parseDanfeNfce(signedXml)).toMatchObject({ environment: "homologation", accessKey, protocol: null, authorizedAt: null, consumerCpf: null, additionalInfo: null });
    expect(parseDanfeNfce(nfeProc.replace("<cStat>100</cStat>", "<cStat>878</cStat>")).protocol).toBeNull();
    expect(parseDanfeNfce(nfeProc).items[0].description).toBe(HOMOLOGATION_ITEM_TEXT);
  });

  it("recusa XML que não é uma NFC-e completa", () => {
    const { nfeProc, signedXml } = authorizedProc();
    for (const xml of ["", "<html/>", `<!DOCTYPE x>${nfeProc}`, nfeProc.replace("<mod>65</mod>", "<mod>55</mod>"), signedXml.replace(/<infNFeSupl>.*<\/infNFeSupl>/, ""),
      nfeProc.replace(/<det nItem.*<\/det>/, ""), nfeProc.replace(/<pag>.*<\/pag>/, "<pag></pag>"), nfeProc.replace(/Id="NFe\d{43}/, match => `${match.slice(0, -1)}${(Number(match.slice(-1)) + 1) % 10}`.padEnd(match.length, "0")),
      nfeProc.replace("<vNF>161.70</vNF>", "<vNF>abc</vNF>")]) {
      expect(() => parseDanfeNfce(xml), xml.slice(0, 80)).toThrow("NFCE_DANFE_INVALID");
    }
  });
});

describe("PDF do DANFE NFC-e", () => {
  it("abre, tem uma página de 80 mm do tamanho do conteúdo e traz a chave de acesso", async () => {
    const { nfeProc, accessKey } = authorizedProc({ environment: "production", consumerCpf: SYNTHETIC_CPF });
    const bytes = await renderDanfeNfcePdf(nfeProc);
    expect(Buffer.from(bytes.subarray(0, 5)).toString()).toBe("%PDF-");
    const pdf = await PDFDocument.load(bytes);
    expect(pdf.getPageCount()).toBe(1);
    const page = pdf.getPage(0);
    expect(page.getWidth()).toBeCloseTo(80 * MM, 3);
    expect(page.getHeight()).toBeGreaterThan(120 * MM);
    expect(page.getHeight()).toBeLessThan(260 * MM);
    expect(pdf.getTitle()).toBe("NFC-e 000000007 - série 001");
    expect(pdf.getSubject()).toBe(`Chave de acesso ${accessKey}`);
    expect(pdf.getKeywords()).toBe(accessKey);

    const lines = await pdfLines(bytes);
    const groups = formatAccessKey(accessKey).split(" ");
    expect(lines).toContain(groups.slice(0, 6).join(" "));
    expect(lines).toContain(groups.slice(6).join(" "));
    expect(lines.join("").replace(/\s/g, "")).toContain(accessKey);
    for (const expected of ["Pousada Sintética", "EMPRESA SINTETICA DE HOSPEDAGEM LTDA", "CNPJ 11.222.333/0001-81 · IE 200000001", "DANFE NFC-e", "Documento Auxiliar da Nota Fiscal de Consumidor Eletrônica",
      "001 Água mineral sem gás 500 ml", "2 UN x 5,00", "Cód. MB-AGUA", "10,00", "3 COPO x 28,90", "Cód. PB-CAIPIRINHA", "86,70", "QTDE · UN x VL. UNIT. R$", "Qtde. total de itens", "3", "Valor total R$", "VALOR A PAGAR R$", "161,70",
      "PIX", "Consulte pela Chave de Acesso em", URL_CHAVE, "CONSUMIDOR - CPF 111.444.777-35", "NFC-e nº 000000007 · Série 001", "Emissão 29/11/2026 12:00:00",
      "Protocolo de autorização 324260000000123", "Data de autorização 29/11/2026 12:00:04"]) {
      expect(lines, expected).toContain(expected);
    }
    // Nota de produção autorizada não leva nenhum aviso de "sem valor fiscal".
    expect(lines.join("\n")).not.toMatch(/SEM VALOR FISCAL|HOMOLOGA|CANCELADA|Acréscimos|Troco|Desconto|Taxa de serviço/);
  });

  it("mostra a faixa 'SEM VALOR FISCAL' só em homologação", async () => {
    const homologation = await pdfLines(await renderDanfeNfcePdf(authorizedProc().nfeProc));
    expect(homologation).toContain("EMITIDA EM AMBIENTE DE HOMOLOGAÇÃO");
    expect(homologation.filter(line => line === "SEM VALOR FISCAL")).toHaveLength(2);
    expect(homologation).toContain("CONSUMIDOR NÃO IDENTIFICADO");
    expect(homologation).toContain("001 NOTA FISCAL EMITIDA EM AMBIENTE DE");
    const production = await pdfLines(await renderDanfeNfcePdf(authorizedProc({ environment: "production" }).nfeProc));
    expect(production.join("\n")).not.toContain("SEM VALOR FISCAL");
    expect(production).toContain("CONSUMIDOR NÃO IDENTIFICADO");
  });

  it("avisa quando a nota está cancelada ou ainda não foi autorizada", async () => {
    const { nfeProc, signedXml } = authorizedProc({ environment: "production" });
    const cancelled = await pdfLines(await renderDanfeNfcePdf(nfeProc, { cancelled: true }));
    expect(cancelled).toContain("NFC-e CANCELADA");
    expect(cancelled).toContain("CANCELADA");
    expect(cancelled).toContain("SEM VALOR FISCAL");
    // Dados já extraídos + opção: a opção manda.
    expect(await pdfLines(await renderDanfeNfcePdf(parseDanfeNfce(nfeProc), { cancelled: true }))).toContain("NFC-e CANCELADA");
    expect(await pdfLines(await renderDanfeNfcePdf(parseDanfeNfce(nfeProc, { cancelled: true })))).toContain("NFC-e CANCELADA");
    const pending = await pdfLines(await renderDanfeNfcePdf(signedXml));
    expect(pending).toContain("NOTA AINDA NÃO AUTORIZADA");
    expect(pending.join("\n")).not.toContain("Protocolo de autorização");
  });

  it("imprime acréscimos (taxa de serviço em vOutro), vários pagamentos e a referência da reserva", async () => {
    const items = [waterItem, { ...drinkItem, otherCents: 867 }, { ...snackItem, otherCents: 650 }];
    const { nfeProc } = authorizedProc({ environment: "production", items, payments: [{ tPag: "01", amountCents: 7687 }, { tPag: "04", amountCents: 10000 }], additionalInfo: "Reserva AB12C - suíte 04" });
    const lines = await pdfLines(await renderDanfeNfcePdf(nfeProc));
    for (const expected of ["Taxa de serviço 10% (bar) R$", "15,17", "176,87", "Dinheiro", "76,87", "Cartão de débito", "100,00", "Reserva AB12C - suíte 04"]) expect(lines, expected).toContain(expected);
  });

  it("código longo do produto não quebra a linha de quantidade, unidade e preço unitário", async () => {
    const items = [{ ...waterItem, code: "FRG-0FDC7217080746B6B316FBB5892F0347" }, { ...drinkItem, code: "BAR-9A1B2C3D4E5F60718293A4B5C6D7E8F9" }];
    const lines = await pdfLines(await renderDanfeNfcePdf(authorizedProc({ environment: "production", items, payments: [{ tPag: "17", amountCents: 9670 }] }).nfeProc));
    for (const expected of ["2 UN x 5,00", "3 COPO x 28,90", "Cód. FRG-0FDC7217080746B6B316FBB5892F0347", "Cód. BAR-9A1B2C3D4E5F60718293A4B5C6D7E8F9"]) expect(lines, expected).toContain(expected);
  });

  it("cresce com a quantidade de itens e continua em uma página", async () => {
    const short = await PDFDocument.load(await renderDanfeNfcePdf(authorizedProc({ environment: "production", items: [waterItem], payments: [{ tPag: "01", amountCents: 1000 }] }).nfeProc));
    const many = Array.from({ length: 60 }, (_, index) => ({ ...snackItem, code: `PB-${index + 1}`, description: `Petisco sintético número ${index + 1} com descrição comprida para quebrar a linha na bobina` }));
    const bytes = await renderDanfeNfcePdf(authorizedProc({ environment: "production", items: many, payments: [{ tPag: "17", amountCents: 60 * 6500 }] }).nfeProc);
    const long = await PDFDocument.load(bytes);
    expect(long.getPageCount()).toBe(1);
    expect(long.getPage(0).getWidth()).toBeCloseTo(80 * MM, 3);
    expect(long.getPage(0).getHeight()).toBeGreaterThan(short.getPage(0).getHeight() + 59 * 20);
    const lines = await pdfLines(bytes);
    expect(lines).toContain("060 Petisco sintético número 60 com descrição");
    expect(lines).toContain("3.900,00");
    expect(lines).toContain("60");
  });

  it("desenha o QR Code com o mesmo conteúdo de <qrCode>, em vetor", async () => {
    const { nfeProc, accessKey, qrCodeUrl } = authorizedProc({ environment: "production", qr: { version: "2", urlQr: URL_QR, cscId: "1", csc: "12345678-1234-1234-1234-123456789abc" } });
    expect(parseDanfeNfce(nfeProc).qrCodeUrl).toBe(qrCodeUrl);
    expect(qrCodeUrl).toMatch(new RegExp(`\\?p=${accessKey}\\|2\\|1\\|1\\|[0-9A-F]{40}$`));
    const stream = await pdfSource(await renderDanfeNfcePdf(nfeProc));
    // Cada sequência horizontal de módulos escuros vira um retângulo preenchido; a única imagem do cupom é a logomarca.
    const modules = QRCode.create(qrCodeUrl, { errorCorrectionLevel: "M" }).modules;
    let runs = 0;
    for (let row = 0; row < modules.size; row += 1) for (let column = 0; column < modules.size; column += 1) {
      if (modules.data[row * modules.size + column] && (column === 0 || !modules.data[row * modules.size + column - 1])) runs += 1;
    }
    expect(modules.size).toBeGreaterThanOrEqual(33);
    expect((stream.match(/\bre\b|\bh\b/g) ?? []).length).toBeGreaterThanOrEqual(runs);
    expect(stream.match(/\bDo\b/g) ?? []).toHaveLength(1);
  });

  it("não quebra com caractere que a fonte não desenha e recusa dados incompletos", async () => {
    const data = parseDanfeNfce(authorizedProc({ environment: "production" }).nfeProc);
    const lines = await pdfLines(await renderDanfeNfcePdf({ ...data, items: [{ ...data.items[0], description: "Suco 果汁 natural" }, ...data.items.slice(1)] }));
    expect(lines).toContain("001 Suco ?? natural");
    await expect(renderDanfeNfcePdf({ ...data, items: [] })).rejects.toThrow("NFCE_DANFE_INVALID");
    await expect(renderDanfeNfcePdf({ ...data, accessKey: "123" })).rejects.toThrow("NFCE_DANFE_INVALID");
    await expect(renderDanfeNfcePdf({ ...data, qrCodeUrl: "" })).rejects.toThrow("NFCE_DANFE_INVALID");
    await expect(renderDanfeNfcePdf("<html/>")).rejects.toThrow("NFCE_DANFE_INVALID");
  });
});

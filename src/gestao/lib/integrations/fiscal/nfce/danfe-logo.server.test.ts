import { PDFDocument } from "pdf-lib";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
/** "ok" usa a logomarca de verdade; "none" simula imagem que não carregou; "throw" simula erro inesperado ao carregar. */
const brand = vi.hoisted(() => ({ mode: "ok" as "ok" | "none" | "throw", variants: [] as string[] }));
vi.mock("../brand-logo.server", async importOriginal => {
  const actual = await importOriginal<typeof import("../brand-logo.server")>();
  const embedBrandLogo: typeof actual.embedBrandLogo = async (pdf, variant) => {
    brand.variants.push(variant);
    if (brand.mode === "throw") throw new Error("synthetic logo failure");
    return brand.mode === "none" ? null : actual.embedBrandLogo(pdf, variant);
  };
  return { ...actual, embedBrandLogo };
});

import { renderDanfeNfcePdf } from "./danfe.server";
import { buildNfeProc } from "./responses";
import { buildSignedNfce } from "./service.server";
import { signatureDigestValue } from "./signature.server";
import { NFE, SYNTHETIC_CPF, buildInput, protNFe, syntheticNfceCertificate } from "./nfce.test-fixture";
import type { NfceBuildInput } from "./types";
import { pdfImageCount, pdfImages, pdfTexts } from "../pdf-inspect.test-fixture";

const certificate = syntheticNfceCertificate();
const MM = 72 / 25.4;
const PAGE_WIDTH = 80 * MM;

function authorizedProc(overrides: Partial<NfceBuildInput> = {}) {
  const input = buildInput(overrides);
  const { signedXml, accessKey } = buildSignedNfce(input, certificate);
  const prot = protNFe({ accessKey, tpAmb: input.environment === "production" ? "1" : "2", digVal: signatureDigestValue(signedXml) }).replace("<protNFe ", `<protNFe xmlns="${NFE}" `);
  return buildNfeProc(signedXml, prot);
}
const pageHeight = async (bytes: Uint8Array) => (await PDFDocument.load(bytes)).getPage(0).getHeight();
const EMITTER_LINES = ["Pousada Sintética", "EMPRESA SINTETICA DE HOSPEDAGEM LTDA", "CNPJ 11.222.333/0001-81 · IE 200000001", "Rua das Gaivotas, 100 - Centro", "TIBAU DO SUL - RN · CEP 59178-000"];

beforeEach(() => { brand.mode = "ok"; brand.variants = []; });

describe("logomarca no DANFE NFC-e", () => {
  it("embute uma imagem só, em preto, e mantém todos os dados do emitente", async () => {
    const bytes = await renderDanfeNfcePdf(authorizedProc({ environment: "production", consumerCpf: SYNTHETIC_CPF }));
    expect(Buffer.from(bytes.subarray(0, 5)).toString()).toBe("%PDF-");
    const pdf = await PDFDocument.load(bytes);
    expect(pdf.getPageCount()).toBe(1);
    expect(pdf.getPage(0).getWidth()).toBeCloseTo(PAGE_WIDTH, 3);
    expect(await pdfImageCount(bytes)).toBe(1);
    expect(brand.variants).toEqual(["mono"]);
    const lines = (await pdfTexts(bytes)).map(line => line.text);
    for (const expected of [...EMITTER_LINES, "DANFE NFC-e", "VALOR A PAGAR R$", "161,70", "CONSUMIDOR - CPF 111.444.777-35", "NFC-e nº 000000007 · Série 001", "Protocolo de autorização 324260000000123"]) {
      expect(lines, expected).toContain(expected);
    }
  });

  it("fica centralizada no topo, acima do nome fantasia, com 14 a 18 mm de altura", async () => {
    const bytes = await renderDanfeNfcePdf(authorizedProc({ environment: "production" }));
    const height = await pageHeight(bytes);
    const [logo, ...others] = await pdfImages(bytes);
    expect(others).toHaveLength(0);
    expect(logo.height).toBeGreaterThanOrEqual(14 * MM);
    expect(logo.height).toBeLessThanOrEqual(18 * MM);
    expect(logo.width / logo.height).toBeCloseTo(235 / 360, 2);
    expect(logo.x + logo.width / 2).toBeCloseTo(PAGE_WIDTH / 2, 3);
    expect(logo.x).toBeGreaterThan(4.5 * MM);
    // Encosta na margem de cima da bobina e termina antes da primeira linha de texto.
    expect(height - (logo.y + logo.height)).toBeCloseTo(4.5 * MM, 3);
    const texts = await pdfTexts(bytes);
    expect(texts[0].text).toBe("Pousada Sintética");
    expect(logo.y).toBeGreaterThan(texts[0].y + 10.5 * 0.82);
    for (const text of texts) expect(text.y, text.text).toBeLessThan(logo.y);
  });

  it("a página cresce só o tamanho da logomarca e tudo o que vem abaixo desce junto", async () => {
    const proc = authorizedProc({ consumerCpf: SYNTHETIC_CPF, additionalInfo: "Reserva AB12C - suíte 04" });
    const withLogo = await renderDanfeNfcePdf(proc);
    brand.mode = "none";
    const without = await renderDanfeNfcePdf(proc);
    const [logo] = await pdfImages(withLogo);
    const grew = await pageHeight(withLogo) - await pageHeight(without);
    expect(grew).toBeCloseTo(logo.height + 2 * MM, 3);
    // Medido a partir do rodapé da página, nada muda: mesmos textos, nas mesmas posições.
    const before = await pdfTexts(without);
    const after = await pdfTexts(withLogo);
    expect(after.map(line => line.text)).toEqual(before.map(line => line.text));
    after.forEach((line, index) => {
      expect(line.x, line.text).toBeCloseTo(before[index].x, 3);
      expect(line.y, line.text).toBeCloseTo(before[index].y, 3);
    });
  });

  it("continua com as faixas 'SEM VALOR FISCAL' em homologação", async () => {
    const bytes = await renderDanfeNfcePdf(authorizedProc());
    expect(await pdfImageCount(bytes)).toBe(1);
    const lines = (await pdfTexts(bytes)).map(line => line.text);
    expect(lines).toContain("EMITIDA EM AMBIENTE DE HOMOLOGAÇÃO");
    expect(lines.filter(line => line === "SEM VALOR FISCAL")).toHaveLength(2);
    const production = (await pdfTexts(await renderDanfeNfcePdf(authorizedProc({ environment: "production" })))).map(line => line.text);
    expect(production.join("\n")).not.toContain("SEM VALOR FISCAL");
  });

  it.each(["none", "throw"] as const)("se a logomarca falha (%s), o DANFE sai completo, sem imagem", async mode => {
    const proc = authorizedProc({ environment: "production", consumerCpf: SYNTHETIC_CPF });
    const complete = (await pdfTexts(await renderDanfeNfcePdf(proc))).map(line => line.text);
    brand.mode = mode;
    const bytes = await renderDanfeNfcePdf(proc);
    expect(Buffer.from(bytes.subarray(0, 5)).toString()).toBe("%PDF-");
    expect((await PDFDocument.load(bytes)).getPageCount()).toBe(1);
    expect(await pdfImageCount(bytes)).toBe(0);
    expect(await pdfImages(bytes)).toHaveLength(0);
    const lines = (await pdfTexts(bytes)).map(line => line.text);
    expect(lines).toEqual(complete);
    for (const expected of EMITTER_LINES) expect(lines, expected).toContain(expected);
  });
});

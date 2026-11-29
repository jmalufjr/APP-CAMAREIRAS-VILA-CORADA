import { PDFDocument } from "pdf-lib";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
/** "ok" usa a logomarca de verdade; "none" simula imagem que não carregou; "throw" simula erro inesperado ao carregar. */
const brand = vi.hoisted(() => ({ mode: "ok" as "ok" | "none" | "throw", variants: [] as string[] }));
vi.mock("./brand-logo.server", async importOriginal => {
  const actual = await importOriginal<typeof import("./brand-logo.server")>();
  const embedBrandLogo: typeof actual.embedBrandLogo = async (pdf, variant) => {
    brand.variants.push(variant);
    if (brand.mode === "throw") throw new Error("synthetic logo failure");
    return brand.mode === "none" ? null : actual.embedBrandLogo(pdf, variant);
  };
  return { ...actual, embedBrandLogo };
});

import { parseDanfse, renderDanfse } from "./danfse.server";
import { syntheticInvoiceKey, syntheticInvoiceXml } from "./danfse.test-fixture";
import { pdfImageCount, pdfImages, pdfPageSource, pdfTexts, type DrawnText } from "./pdf-inspect.test-fixture";

const MM = 72 / 25.4;
const PAGE_HEIGHT = 841.89;
const expected = { key: syntheticInvoiceKey, number: "999", cancelled: false };
const parsed = (options: Parameters<typeof syntheticInvoiceXml>[0] = {}) => parseDanfse(syntheticInvoiceXml(options), expected);
const textOf = (lines: DrawnText[]) => lines.map(line => line.text);
const find = (lines: DrawnText[], text: string) => {
  const line = lines.find(candidate => candidate.text === text);
  if (!line) throw new Error(`texto ausente: ${text}`);
  return line;
};
/** Textos que o modelo nacional sempre traz; servem para conferir que a faixa não tirou nada do quadro. */
const REQUIRED = ["DANFSe v2.0", "Documento Auxiliar da NFS-e", "CHAVE DE ACESSO DA NFS-E", syntheticInvoiceKey, "NÚMERO DA NFS-E", "999", "PRESTADOR / FORNECEDOR",
  "11.222.333/0001-81", "Pousada Sintética Ltda", "SERVIÇO PRESTADO", "Descrição do serviço", "TRIBUTAÇÃO MUNICIPAL (ISSQN)", "TRIBUTAÇÃO FEDERAL (EXCETO CBS)",
  "TRIBUTAÇÃO IBS / CBS", "VALOR TOTAL DA NFS-E", "R$ 1.234,56", "Valor líquido da NFS-e", "Informações complementares"];

beforeEach(() => { brand.mode = "ok"; brand.variants = []; });

describe("faixa com a logomarca acima do DANFSe", () => {
  it("nota de terceiro (sem a opção) sai no modelo de sempre, sem a nossa logomarca", async () => {
    const data = await parsed();
    for (const bytes of [await renderDanfse(data), await renderDanfse(data, {}), await renderDanfse(data, { brandStrip: false })]) {
      // Só as duas imagens do modelo nacional: logomarca da NFS-e e QR Code.
      expect(await pdfImageCount(bytes)).toBe(2);
      const images = await pdfImages(bytes);
      expect(images).toHaveLength(2);
      // O quadro começa a 5 pt da borda: tudo o que é desenhado fica dentro dele.
      for (const image of images) expect(image.y + image.height).toBeLessThanOrEqual(PAGE_HEIGHT - 5);
      expect(find(await pdfTexts(bytes), "DANFSe v2.0").y).toBeCloseTo(PAGE_HEIGHT - 5 - 4 - 9, 3);
    }
    expect(brand.variants).toEqual([]);
  });

  it("nota emitida pela pousada ganha a logomarca em uma faixa de 14 mm acima do quadro, à esquerda", async () => {
    const bytes = await renderDanfse(await parsed(), { brandStrip: true });
    expect(bytes.subarray(0, 5).toString()).toBe("%PDF-");
    const pdf = await PDFDocument.load(bytes);
    expect(pdf.getPageCount()).toBe(1);
    expect(pdf.getPage(0).getWidth()).toBeCloseTo(595.28);
    expect(pdf.getPage(0).getHeight()).toBeCloseTo(PAGE_HEIGHT);
    expect(await pdfImageCount(bytes)).toBe(3);
    expect(brand.variants).toEqual(["colour"]);
    const [logo, ...official] = await pdfImages(bytes);
    expect(official).toHaveLength(2);
    expect(logo.x).toBeCloseTo(5, 3);
    expect(logo.height).toBeCloseTo(14 * MM - 3, 3);
    expect(logo.width / logo.height).toBeCloseTo(237 / 360, 2);
    // A logomarca fica inteira acima do quadro, que agora começa 14 mm mais abaixo.
    const frameTop = PAGE_HEIGHT - 5 - 14 * MM;
    expect(logo.y + logo.height).toBeCloseTo(PAGE_HEIGHT - 5, 3);
    expect(logo.y).toBeGreaterThan(frameTop);
    for (const image of official) expect(image.y + image.height).toBeLessThan(frameTop);
    const texts = await pdfTexts(bytes);
    for (const text of texts) expect(text.y, text.text).toBeLessThan(frameTop);
    for (const required of REQUIRED) expect(textOf(texts), required).toContain(required);
  });

  it("o quadro desce inteiro: mesmos textos, mesmas colunas e mesmas medidas das linhas fixas", async () => {
    const data = await parsed({ recipient: true });
    const plain = await pdfTexts(await renderDanfse(data));
    const branded = await pdfTexts(await renderDanfse(data, { brandStrip: true }));
    expect(textOf(branded)).toEqual(textOf(plain));
    branded.forEach((line, index) => expect(line.x, line.text).toBeCloseTo(plain[index].x, 3));
    // Do cabeçalho até o rótulo da descrição, cada linha desce exatamente os 14 mm da faixa (inclusive o aviso de homologação).
    const descriptionIndex = plain.findIndex(line => line.text === "Descrição do serviço");
    const taxIndex = plain.findIndex(line => line.text === "TRIBUTAÇÃO MUNICIPAL (ISSQN)");
    expect(descriptionIndex).toBeGreaterThan(20);
    expect(taxIndex).toBeGreaterThan(descriptionIndex);
    const shift = (index: number) => plain[index].y - branded[index].y;
    for (let index = 0; index <= descriptionIndex; index += 1) expect(shift(index), plain[index].text).toBeCloseTo(14 * MM, 3);
    expect(shift(plain.findIndex(line => line.text === "NFS-e SEM VALIDADE JURÍDICA"))).toBeCloseTo(14 * MM, 3);
    // Os blocos de tributos e totais descem juntos, sem mudar a distância entre as suas linhas;
    // quem cede a altura da faixa são só as duas áreas de texto livre (descrição e informações complementares).
    const lastFixed = plain.findIndex(line => line.text === "Informações complementares");
    const taxShift = shift(taxIndex);
    expect(taxShift).toBeGreaterThan(0);
    expect(taxShift).toBeLessThan(14 * MM);
    for (let index = taxIndex; index <= lastFixed; index += 1) expect(shift(index), plain[index].text).toBeCloseTo(taxShift, 3);
  });

  it("nota cancelada emitida pela pousada continua com a marca de cancelamento", async () => {
    const data = await parseDanfse(syntheticInvoiceXml(), { ...expected, cancelled: true });
    const bytes = await renderDanfse(data, { brandStrip: true });
    expect(await pdfImageCount(bytes)).toBe(3);
    // Uma vez no campo "situação" e outra na marca d'água inclinada.
    const marks = (await pdfPageSource(bytes)).match(new RegExp(`<${Buffer.from("CANCELADA", "latin1").toString("hex")}> Tj`, "gi")) ?? [];
    expect(marks).toHaveLength(2);
  });

  it("se a faixa faria algum texto deixar de caber, ela diminui ou some: o quadro nunca perde conteúdo", async () => {
    const data = await parsed();
    const heights = new Set<string>();
    // Descrições cada vez mais longas: cabe folgado, cabe por pouco, só cabe sem faixa, não cabe nem sem faixa.
    for (const words of [0, 50, 60, 70, 80, 300]) {
      const note = { ...data, xDescServ: `${data.xDescServ} ${"palavra sintetica ".repeat(words)}`.trim() };
      const plain = await renderDanfse(note);
      const branded = await renderDanfse(note, { brandStrip: true });
      expect(textOf(await pdfTexts(branded)), `${words} palavras`).toEqual(textOf(await pdfTexts(plain)));
      expect((await PDFDocument.load(branded)).getPageCount()).toBe(1);
      const images = await pdfImages(branded);
      expect(await pdfImageCount(branded)).toBe(images.length);
      if (images.length === 2) { heights.add("sem faixa"); continue; }
      expect(images).toHaveLength(3);
      const strip = (images[0].height + 3) / MM;
      expect(strip).toBeGreaterThanOrEqual(8 - 0.001);
      expect(strip).toBeLessThanOrEqual(14 + 0.001);
      // A logomarca nunca invade o quadro.
      expect(images[0].y).toBeGreaterThan(PAGE_HEIGHT - 5 - strip * MM);
      heights.add(strip > 13.9 ? "14 mm" : "reduzida");
    }
    expect([...heights].sort()).toEqual(["14 mm", "reduzida", "sem faixa"]);
    // A descrição longa do próprio arquivo de teste também não perde nenhuma linha.
    const long = await parsed({ long: true, recipient: true });
    expect(textOf(await pdfTexts(await renderDanfse(long, { brandStrip: true })))).toEqual(textOf(await pdfTexts(await renderDanfse(long))));
  }, 30_000);

  it.each(["none", "throw"] as const)("se a logomarca falha (%s), o PDF sai igual ao modelo sem faixa", async mode => {
    const data = await parsed();
    const plain = await pdfTexts(await renderDanfse(data));
    brand.mode = mode;
    const bytes = await renderDanfse(data, { brandStrip: true });
    expect(bytes.subarray(0, 5).toString()).toBe("%PDF-");
    expect((await PDFDocument.load(bytes)).getPageCount()).toBe(1);
    expect(await pdfImageCount(bytes)).toBe(2);
    expect(await pdfTexts(bytes)).toEqual(plain);
    expect(brand.variants.length).toBeGreaterThan(0);
  });

  it("erro do próprio quadro continua aparecendo como erro, com ou sem faixa", async () => {
    const data = await parsed();
    // Caractere fora da fonte padrão: o modelo recusa em vez de trocar o nome em silêncio.
    const invalid = { ...data, xDescServ: "Hospedagem 果汁" };
    await expect(renderDanfse(invalid)).rejects.toThrow();
    await expect(renderDanfse(invalid, { brandStrip: true })).rejects.toThrow();
  });
});

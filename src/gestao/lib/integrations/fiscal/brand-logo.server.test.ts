import { PDFDocument, PDFName, PDFNumber, PDFRawStream, decodePDFRawStream } from "pdf-lib";
import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import { BRAND_LOGO_COLOUR_PNG_BASE64, BRAND_LOGO_MONO_PNG_BASE64 } from "./brand-logo-data";
import { embedBrandLogo, type BrandLogoVariant } from "./brand-logo.server";

/** Cabeçalho do PNG: assinatura, depois o bloco IHDR com largura, altura, profundidade e tipo de cor. */
function pngHeader(base64: string) {
  const bytes = Buffer.from(base64, "base64");
  return { bytes, signature: bytes.subarray(0, 8).toString("latin1"), chunk: bytes.subarray(12, 16).toString("latin1"),
    width: bytes.readUInt32BE(16), height: bytes.readUInt32BE(20), colourType: bytes[25] };
}

/**
 * Os pontos da imagem como o pdf-lib os grava no PDF (é o que o leitor e a impressora recebem): luminância de 0
 * (preto) a 255 (branco) e diferença entre os canais de cor de cada ponto, linha a linha a partir do canto de cima.
 */
async function embeddedPixels(variant: BrandLogoVariant) {
  const pdf = await PDFDocument.create();
  const image = await embedBrandLogo(pdf, variant);
  pdf.addPage([200, 200]).drawImage(image!, { x: 10, y: 10, width: 60, height: 90 });
  const saved = await PDFDocument.load(await pdf.save());
  const stream = saved.context.enumerateIndirectObjects().map(([, object]) => object).find((object): object is PDFRawStream =>
    object instanceof PDFRawStream && object.dict.get(PDFName.of("Subtype")) === PDFName.of("Image"))!;
  const width = stream.dict.lookup(PDFName.of("Width"), PDFNumber).asNumber();
  const height = stream.dict.lookup(PDFName.of("Height"), PDFNumber).asNumber();
  const samples = decodePDFRawStream(stream).decode();
  const channels = samples.length / (width * height);
  const luminance: number[] = [], chroma: number[] = [];
  for (let at = 0; at < samples.length; at += channels) {
    const [red, green, blue] = channels === 1 ? [samples[at], samples[at], samples[at]] : [samples[at], samples[at + 1], samples[at + 2]];
    luminance.push(0.299 * red + 0.587 * green + 0.114 * blue);
    chroma.push(Math.max(red, green, blue) - Math.min(red, green, blue));
  }
  return { width, height, channels, bits: stream.dict.lookup(PDFName.of("BitsPerComponent"), PDFNumber).asNumber(), luminance, chroma };
}

describe("logomarca pronta para os PDFs das notas", () => {
  it.each([["mono", BRAND_LOGO_MONO_PNG_BASE64], ["colour", BRAND_LOGO_COLOUR_PNG_BASE64]] as const)("%s é um PNG pequeno, sem transparência, que vai dentro do código", (_name, base64) => {
    expect(base64).toMatch(/^[A-Za-z0-9+/]+=*$/);
    const png = pngHeader(base64);
    expect(png.signature).toBe("\u0089PNG\r\n\u001a\n");
    expect(png.chunk).toBe("IHDR");
    expect(png.bytes.length).toBeLessThan(40_000);
    expect(png.width).toBeGreaterThanOrEqual(200);
    expect(png.width).toBeLessThanOrEqual(600);
    expect(png.height).toBeGreaterThanOrEqual(300);
    expect(png.height).toBeLessThanOrEqual(600);
    // 4 e 6 são os tipos com canal de transparência; e paleta com transparência traria o bloco tRNS.
    expect([4, 6]).not.toContain(png.colourType);
    expect(png.bytes.includes(Buffer.from("tRNS", "latin1"))).toBe(false);
  });

  it("embute as duas versões com a mesma proporção, e o PDF abre com uma imagem só", async () => {
    for (const variant of ["mono", "colour"] as const) {
      const pdf = await PDFDocument.create();
      const image = await embedBrandLogo(pdf, variant);
      expect(image, variant).not.toBeNull();
      expect(image!.width / image!.height).toBeCloseTo(0.655, 2);
      pdf.addPage([200, 200]).drawImage(image!, { x: 10, y: 10, width: 60, height: 90 });
      const saved = await PDFDocument.load(await pdf.save());
      const images = saved.context.enumerateIndirectObjects().filter(([, object]) =>
        object instanceof PDFRawStream && object.dict.get(PDFName.of("Subtype")) === PDFName.of("Image"));
      // Sem transparência não existe máscara: é um único objeto de imagem no arquivo.
      expect(images, variant).toHaveLength(1);
    }
  });

  // Cabeçalho, tamanho e proporção não dizem se há desenho: um PNG todo branco, ou a versão clara da marca (feita
  // para fundo escuro) achatada sobre branco, passaria em tudo acima e a nota sairia sem logomarca visível.
  it.each(["mono", "colour"] as const)("%s tem traço escuro visível sobre fundo branco", async variant => {
    const { width, height, channels, bits, luminance } = await embeddedPixels(variant);
    expect(bits).toBe(8);
    expect([1, 3]).toContain(channels);
    expect(luminance).toHaveLength(width * height);
    const share = (test: (value: number) => boolean) => luminance.filter(test).length / luminance.length;
    // O desenho é traço escuro: hoje 15,6% (preto) e 10,7% (cor da marca) dos pontos. Fundo escuro passaria de 40%.
    expect(share(value => value < 128)).toBeGreaterThan(0.05);
    expect(share(value => value < 128)).toBeLessThan(0.4);
    // O resto é papel em branco, a começar pelos quatro cantos.
    expect(share(value => value >= 250)).toBeGreaterThan(0.6);
    for (const corner of [0, width - 1, (height - 1) * width, height * width - 1]) expect(luminance[corner]).toBeGreaterThanOrEqual(250);
  });

  it("mono é preto de verdade, sem cor nenhuma, e colour leva a cor da marca", async () => {
    const mono = await embeddedPixels("mono");
    // Cupom térmico só imprime preto: o traço precisa chegar a preto e nenhum ponto pode ter cor.
    expect(mono.luminance.reduce((least, value) => Math.min(least, value), 255)).toBeLessThan(16);
    expect(mono.chroma.reduce((most, value) => Math.max(most, value), 0)).toBe(0);
    const colour = await embeddedPixels("colour");
    expect(colour.chroma.filter(value => value > 30).length / colour.chroma.length).toBeGreaterThan(0.05);
  });

  it("devolve null, sem lançar erro, quando a imagem não pode ser embutida", async () => {
    const pdf = await PDFDocument.create();
    vi.spyOn(pdf, "embedPng").mockRejectedValue(new Error("synthetic png failure"));
    expect(await embedBrandLogo(pdf, "mono")).toBeNull();
    expect(await embedBrandLogo(pdf, "colour")).toBeNull();
  });
});

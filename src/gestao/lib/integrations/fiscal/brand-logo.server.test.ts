import { PDFDocument, PDFName, PDFRawStream } from "pdf-lib";
import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import { BRAND_LOGO_COLOUR_PNG_BASE64, BRAND_LOGO_MONO_PNG_BASE64 } from "./brand-logo-data";
import { embedBrandLogo } from "./brand-logo.server";

/** Cabeçalho do PNG: assinatura, depois o bloco IHDR com largura, altura, profundidade e tipo de cor. */
function pngHeader(base64: string) {
  const bytes = Buffer.from(base64, "base64");
  return { bytes, signature: bytes.subarray(0, 8).toString("latin1"), chunk: bytes.subarray(12, 16).toString("latin1"),
    width: bytes.readUInt32BE(16), height: bytes.readUInt32BE(20), colourType: bytes[25] };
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

  it("devolve null, sem lançar erro, quando a imagem não pode ser embutida", async () => {
    const pdf = await PDFDocument.create();
    vi.spyOn(pdf, "embedPng").mockRejectedValue(new Error("synthetic png failure"));
    expect(await embedBrandLogo(pdf, "mono")).toBeNull();
    expect(await embedBrandLogo(pdf, "colour")).toBeNull();
  });
});

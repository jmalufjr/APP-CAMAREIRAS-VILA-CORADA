/** Só para testes: lê de volta o que o pdf-lib desenhou na primeira página (textos e imagens, com posição). */
import { PDFArray, PDFDict, PDFDocument, PDFName, PDFRawStream, decodePDFRawStream } from "pdf-lib";

export type DrawnText = { text: string; x: number; y: number };
export type DrawnImage = { name: string; x: number; y: number; width: number; height: number };

/** Instruções de desenho da primeira página, em texto. */
export async function pdfPageSource(bytes: Uint8Array): Promise<string> {
  const pdf = await PDFDocument.load(bytes);
  const contents = pdf.getPage(0).node.Contents();
  const streams = contents instanceof PDFArray ? contents.asArray().map(reference => pdf.context.lookup(reference)) : [contents];
  return streams.map(stream => Buffer.from(decodePDFRawStream(stream as PDFRawStream).decode()).toString("latin1")).join("\n");
}

/** Cada linha de texto com a posição da linha de base (as fontes padrão gravam <hexadecimal> Tj em Latin-1). */
export async function pdfTexts(bytes: Uint8Array): Promise<DrawnText[]> {
  return Array.from((await pdfPageSource(bytes)).matchAll(/1 0 0 1 (-?[\d.]+) (-?[\d.]+) Tm\n<([0-9A-Fa-f]*)> Tj/g))
    .map(match => ({ text: Buffer.from(match[3], "hex").toString("latin1"), x: Number(match[1]), y: Number(match[2]) }));
}

/** Cada imagem desenhada: canto inferior esquerdo e tamanho, em pontos. */
export async function pdfImages(bytes: Uint8Array): Promise<DrawnImage[]> {
  return Array.from((await pdfPageSource(bytes)).matchAll(/1 0 0 1 (-?[\d.]+) (-?[\d.]+) cm\n1 0 0 1 0 0 cm\n([\d.]+) 0 0 ([\d.]+) 0 0 cm\n1 0 0 1 0 0 cm\n\/(\S+) Do/g))
    .map(match => ({ name: match[5], x: Number(match[1]), y: Number(match[2]), width: Number(match[3]), height: Number(match[4]) }));
}

/** Quantas imagens (XObjects de imagem) a primeira página referencia. */
export async function pdfImageCount(bytes: Uint8Array): Promise<number> {
  const pdf = await PDFDocument.load(bytes);
  const xObjects = pdf.getPage(0).node.Resources()?.lookupMaybe(PDFName.of("XObject"), PDFDict);
  if (!xObjects) return 0;
  return xObjects.keys().filter(key => {
    const object = xObjects.lookup(key);
    return object instanceof PDFRawStream && object.dict.get(PDFName.of("Subtype")) === PDFName.of("Image");
  }).length;
}

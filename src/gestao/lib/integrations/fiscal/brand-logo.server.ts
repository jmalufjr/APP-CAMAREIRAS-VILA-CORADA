import "server-only";
import type { PDFDocument, PDFImage } from "pdf-lib";
import { BRAND_LOGO_COLOUR_PNG_BASE64, BRAND_LOGO_MONO_PNG_BASE64 } from "./brand-logo-data";

/** "mono": traço preto, para o cupom térmico da NFC-e. "colour": cor da marca, para a faixa acima da NFS-e. */
export type BrandLogoVariant = "mono" | "colour";

/**
 * Embute a logomarca da pousada no PDF. Devolve null em qualquer falha: a logomarca é enfeite, nunca pode
 * impedir a nota de abrir. Quem chama desenha a nota sem ela.
 */
export async function embedBrandLogo(pdf: PDFDocument, variant: BrandLogoVariant): Promise<PDFImage | null> {
  try {
    const base64 = variant === "mono" ? BRAND_LOGO_MONO_PNG_BASE64 : BRAND_LOGO_COLOUR_PNG_BASE64;
    // O pdf-lib lê o PNG inteiro já aqui: imagem estragada falha neste ponto, e não lá no fim, ao salvar o PDF.
    const image = await pdf.embedPng(Buffer.from(base64, "base64"));
    return image.width > 0 && image.height > 0 ? image : null;
  } catch {
    return null;
  }
}

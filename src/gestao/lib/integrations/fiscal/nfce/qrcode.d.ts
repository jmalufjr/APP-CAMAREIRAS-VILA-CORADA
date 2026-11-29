/**
 * Declaração local do pacote "qrcode" (1.5.x), que não traz tipos e não tem @types instalado.
 * Só o que o DANFE NFC-e usa: a matriz de módulos, desenhada em vetor no PDF.
 */
declare module "qrcode" {
  export type QRCodeErrorCorrectionLevel = "L" | "M" | "Q" | "H" | "low" | "medium" | "quartile" | "high";
  export interface QRCodeCreateOptions {
    errorCorrectionLevel?: QRCodeErrorCorrectionLevel;
    version?: number;
    maskPattern?: number;
  }
  export interface QRCodeBitMatrix {
    /** Lado da matriz, em módulos. */
    size: number;
    /** size x size valores, linha a linha; diferente de zero = módulo escuro. */
    data: Uint8Array;
    get(row: number, column: number): number;
  }
  export interface QRCodeSymbol {
    modules: QRCodeBitMatrix;
    version: number;
  }
  export function create(text: string, options?: QRCodeCreateOptions): QRCodeSymbol;
  const qrcode: { create: typeof create };
  export default qrcode;
}

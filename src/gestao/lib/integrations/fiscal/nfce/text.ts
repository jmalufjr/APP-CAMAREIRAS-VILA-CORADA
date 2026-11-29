/**
 * Formatação comum da NFC-e: tudo puro, sem rede, banco ou variável de ambiente.
 * Os campos de texto da NF-e 4.00 só aceitam Latin-1 imprimível, sem espaço nas pontas e sem quebra de linha.
 */

import { isValidCnpj, isValidCpf, onlyDigits } from "../tax-id";

export const NFE_NS = "http://www.portalfiscal.inf.br/nfe";
export const DSIG_NS = "http://www.w3.org/2000/09/xmldsig#";

const REPLACEMENTS: Record<string, string> = {
  "–": "-", "—": "-", "−": "-", "‘": "'", "’": "'", "“": '"', "”": '"',
  "…": "...", " ": " ", "•": "-", "€": "EUR",
};

/** Texto aceito pelos campos da NF-e: Latin-1, espaços simples, sem pontas em branco, cortado em `max`. */
export function fiscalText(value: string, max: number): string {
  const replaced = value.normalize("NFC").replace(/[–—−‘’“”… •€]/g, char => REPLACEMENTS[char] ?? " ");
  let out = "";
  for (const char of replaced) {
    const code = char.codePointAt(0)!;
    if ((code >= 0x20 && code <= 0x7e) || (code >= 0xa1 && code <= 0xff)) out += char;
    else if (code <= 0x20 || code === 0x7f || code === 0xa0) out += " ";
    else {
      // Letra acentuada fora do Latin-1 vira a letra base; o resto some.
      const base = char.normalize("NFD").replace(/[̀-ͯ]/g, "");
      if (/^[\x20-\x7e]+$/.test(base)) out += base;
    }
  }
  return out.replace(/\s+/g, " ").trim().slice(0, max).trim();
}

export function escapeXml(value: string): string {
  return value.replace(/[<>&"']/g, char => ({ "<": "&lt;", ">": "&gt;", "&": "&amp;", '"': "&quot;", "'": "&#39;" })[char]!);
}

/** Centavos inteiros não negativos em "0.00". */
export function centsToDecimal(cents: number): string {
  if (!Number.isSafeInteger(cents) || cents < 0 || cents > 99_999_999_999_99) throw new Error("NFCE_AMOUNT_INVALID");
  return `${Math.floor(cents / 100)}.${String(cents % 100).padStart(2, "0")}`;
}

/** "12.34" (até 2 casas, como a SEFAZ devolve) em centavos inteiros; null quando o texto não é um valor. */
export function decimalToCents(value: string | null | undefined): number | null {
  const text = (value ?? "").trim();
  if (!/^\d{1,13}(\.\d{1,10})?$/.test(text)) return null;
  const [whole, fraction = ""] = text.split(".");
  if (/[1-9]/.test(fraction.slice(2))) return null;
  return Number(whole) * 100 + Number(fraction.slice(0, 2).padEnd(2, "0"));
}

/** Quantidade em décimos de milésimo (4 casas), inteira e positiva. */
export function quantityUnits(quantity: number): number {
  const units = Math.round(quantity * 10_000);
  if (!Number.isFinite(quantity) || units < 1 || units > 99_999_999_9999 || Math.abs(quantity * 10_000 - units) > 1e-6) throw new Error("NFCE_ITEM_QUANTITY_INVALID");
  return units;
}

export function quantityToDecimal(quantity: number): string {
  const units = quantityUnits(quantity);
  return `${Math.floor(units / 10_000)}.${String(units % 10_000).padStart(4, "0")}`;
}

/** vProd = arredondamento (meio para cima) de quantidade x valor unitário, em centavos, só com inteiros. */
export function lineTotalCents(quantity: number, unitPriceCents: number): number {
  if (!Number.isSafeInteger(unitPriceCents) || unitPriceCents < 0 || unitPriceCents > 99_999_999_99) throw new Error("NFCE_ITEM_PRICE_INVALID");
  const product = BigInt(quantityUnits(quantity)) * BigInt(unitPriceCents);
  return Number((product + BigInt(5000)) / BigInt(10_000));
}

/** Instante em horário de Brasília (-03:00 fixo, sem horário de verão): "aaaa-mm-ddThh:mm:ss-03:00". */
export function brasiliaIso(instant: Date): string {
  if (!(instant instanceof Date) || Number.isNaN(instant.getTime())) throw new Error("NFCE_DATE_INVALID");
  return `${new Date(instant.getTime() - 3 * 3_600_000).toISOString().slice(0, 19)}-03:00`;
}

/** As contas de CPF e CNPJ ficam em ../tax-id (puro, sem servidor): aqui só os nomes que o núcleo já usava. */
export { isValidCpf, onlyDigits };
export const isValidCnpjDigits = isValidCnpj;

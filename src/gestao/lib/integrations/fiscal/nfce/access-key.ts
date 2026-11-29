import { randomInt } from "node:crypto";
import type { BuildAccessKey } from "./types";
import { isValidCnpjDigits } from "./text";

/**
 * Dígito verificador da chave de acesso: módulo 11 com pesos 2 a 9 cíclicos, da direita para a esquerda,
 * sobre os 43 primeiros dígitos. Resultado 10 ou 11 vira 0.
 */
export function accessKeyCheckDigit(base43: string): number {
  if (!/^\d{43}$/.test(base43)) throw new Error("NFCE_ACCESS_KEY_INVALID");
  let weighted = 0;
  for (let index = 42; index >= 0; index -= 1) weighted += Number(base43[index]) * (2 + ((42 - index) % 8));
  const result = 11 - (weighted % 11);
  return result >= 10 ? 0 : result;
}

/** 44 dígitos com o dígito verificador correto. Não confere UF nem modelo. */
export function isValidAccessKey(key: string): boolean {
  return /^\d{44}$/.test(key) && accessKeyCheckDigit(key.slice(0, 43)) === Number(key[43]);
}

/** Chave de NFC-e deste emissor: RN (24), modelo 65, emissão normal (tpEmis 1) e dígito verificador correto. */
export function isValidNfceAccessKey(key: string): boolean {
  return isValidAccessKey(key) && key.startsWith("24") && key.slice(20, 22) === "65" && key[34] === "1";
}

/** Chave em 11 grupos de 4 dígitos, como o DANFE imprime. */
export function formatAccessKey(key: string): string {
  return key.replace(/(\d{4})(?=\d)/g, "$1 ");
}

const SEQUENCES = new Set(["01234567", "12345678", "23456789", "34567890", "45678901", "56789012", "67890123", "78901234", "89012345", "90123456"]);

/** cNF aceito pela SEFAZ: 8 dígitos, diferente do número da nota, sem dígitos todos iguais nem sequência (NT 2019.001). */
export function isAcceptableCNF(cNF: string, number: number): boolean {
  return /^\d{8}$/.test(cNF) && !/^(\d)\1{7}$/.test(cNF) && !SEQUENCES.has(cNF) && Number(cNF) !== number;
}

/** Código numérico sorteado com gerador criptográfico, sempre de 8 dígitos (10000000 a 99999999). */
export function randomCNF(number: number): string {
  for (let attempt = 0; attempt < 50; attempt += 1) {
    const candidate = String(randomInt(10_000_000, 100_000_000));
    if (isAcceptableCNF(candidate, number)) return candidate;
  }
  throw new Error("NFCE_CNF_UNAVAILABLE");
}

/**
 * cUF(2) + AAMM(4, do horário de Brasília) + CNPJ(14) + modelo(2) + série(3) + número(9) + tpEmis(1) + cNF(8) + DV(1).
 */
export const buildAccessKey: BuildAccessKey = input => {
  const { cUF, issuedAt, cnpj, model, series, number, tpEmis, cNF } = input;
  if (!/^\d{2}$/.test(cUF) || !isValidCnpjDigits(cnpj) || model !== "65" || tpEmis !== "1" || !/^\d{8}$/.test(cNF)
    || !Number.isSafeInteger(series) || series < 0 || series > 999
    || !Number.isSafeInteger(number) || number < 1 || number > 999_999_999
    || !(issuedAt instanceof Date) || Number.isNaN(issuedAt.getTime())) throw new Error("NFCE_ACCESS_KEY_INPUT_INVALID");
  const local = new Date(issuedAt.getTime() - 3 * 3_600_000).toISOString();
  const base = `${cUF}${local.slice(2, 4)}${local.slice(5, 7)}${cnpj}${model}${String(series).padStart(3, "0")}${String(number).padStart(9, "0")}${tpEmis}${cNF}`;
  return `${base}${accessKeyCheckDigit(base)}`;
};
